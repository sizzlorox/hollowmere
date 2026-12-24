/**
 * Construction system: advances each `Building` through its state machine.
 *
 * - planned -> cleared: a builder clears the site (labour, weather-gated).
 * - cleared -> materials delivered: every required material is present on the
 *   site pile (delivered there by `HaulSystem` haul jobs).
 * - materials delivered -> under construction: a builder at the site starts.
 * - under construction -> active: the builder works; progress depends on
 *   builder skill and weather (no building in deep winter, slower in rain),
 *   and materials are consumed from the site pile as work proceeds.
 * - active -> damaged: condition decays (tuned per game day) and storms hit it.
 * - damaged -> active: once the council orders a repair (`Building.orderRepair`)
 *   and its materials are hauled to the site pile, a builder there repairs it.
 * - abandoned / ruin: condition decays to zero.
 *
 * Weather is supplied by the caller (the climate snapshot), so this system is
 * pure and deterministic. Nothing teleports: materials reach the site through
 * haul jobs executed by `HaulSystem`.
 *
 * Deterministic: no Math.random, no Date.now, no iteration-order dependence.
 */
export type { BuildingState } from './building.js';
import { Entity, World } from './ecs.js';
import { Position, tileKey } from './position.js';
import { Villager } from './villager.js';
import { ItemPile, HaulJob } from './haul.js';
import {
  Building,
  BUILDING_TYPES,
  buildingType,
  DAMAGE_THRESHOLD,
} from './building.js';
import { skillSpeedFactor, EducationComponent } from './skills-social.js';
import { StandingQuery } from './standing-query.js';
import { TICKS_PER_DAY } from './config.js';
import simData from '../../data/sim.json';

/** Extra work rate of a schooled builder (BRIEF: educated adults work faster). */
const EDUCATION_SPEED_BONUS: number = simData.skills.educationSpeedBonus;

/** Weather snapshot supplied to the construction system each tick. */
export interface Weather {
  season: number; // 0..3 (spring, summer, autumn, winter)
  temperature: number; // celsius
  precipitation: number; // mm today, 0 when dry
}

const CLEARING_RATE_PER_TICK = 0.025; // clearing progress at skill 1, clear weather
const REPAIR_RATE_PER_TICK = 0.004; // condition per tick at skill 1, clear weather

/** Fraction of full build speed for the given weather. */
function weatherMultiplier(weather: Weather): number {
  if (weather.season === 3 && weather.temperature <= 0) return 0; // deep winter: no building
  if (weather.precipitation > 0) return 0.5; // rain: half speed
  return 1;
}

/** True while the weather stops all building: a builder on a site gets nowhere,
 *  so the job market posts none (jobs.ts assignJobs). */
export function buildingFrozen(weather: Weather): boolean {
  return weatherMultiplier(weather) === 0;
}

/** True when every required material is present on the site pile. */
function materialsPresent(building: Building, pile: ItemPile | undefined): boolean {
  const type = buildingType(building.typeId);
  for (const [typeId, requiredQty] of type.materials) {
    if ((pile?.quantityOf(typeId) ?? 0) < requiredQty) return false;
  }
  return true;
}

/** The best available builder at `pos`, or null. A builder is available when
 *  it is not already serving an active haul job. */
/** A builder's work rate relative to a master (skill 1 = 1), from the shared skill
 *  speed model. An unskilled villager still builds, at 1/(1 + speedFactorPerLevel)
 *  of a master's rate; raw skill made their labour worth nothing. A schooled
 *  builder (src/sim/civic.ts, school) works EDUCATION_SPEED_BONUS faster. */
function builderEffort(buildingSkill: number, educated: boolean): number {
  const schooling = educated ? 1 + EDUCATION_SPEED_BONUS : 1;
  return (skillSpeedFactor(buildingSkill) * schooling) / skillSpeedFactor(1);
}

/** Tile -> best builder on it; `skill` is that builder's effort (builderEffort). */
type BuilderIndex = Map<number, { entity: Entity; skill: number }>;

/** Best available builder per tile, built in one pass over villagers and haul
 *  jobs. Nothing in a construction tick moves villagers, changes skills or
 *  reassigns jobs, so one index per tick answers every site's lookup with the
 *  same result as scanning per site, in O(villagers + jobs) instead of
 *  O(sites x villagers x jobs). Ties keep the lowest entity id. */
function indexBuilders(world: World): BuilderIndex {
  const busy = new Set<Entity>();
  for (const [, job] of world.query(HaulJob)) {
    if (job.state !== 'delivered' && job.assignedVillager !== null) {
      busy.add(job.assignedVillager);
    }
  }
  const index: BuilderIndex = new Map();
  for (const [entity, villager] of world.query(Villager)) {
    if (villager.dead || busy.has(entity)) continue;
    const vpos = world.getComponent(entity, Position);
    if (!vpos) continue;
    const key = tileKey(vpos.x, vpos.y);
    const educated = world.getComponent(entity, EducationComponent)?.educated ?? false;
    const skill = builderEffort(villager.skills.building, educated);
    const best = index.get(key);
    if (best === undefined || skill > best.skill) {
      index.set(key, { entity, skill });
    }
  }
  return index;
}

function findBuilderAt(
  index: BuilderIndex,
  pos: Position,
): { entity: Entity; skill: number } | null {
  return index.get(tileKey(pos.x, pos.y)) ?? null;
}

const placed = new StandingQuery(Building, Position);

export class ConstructionSystem {
  /** The town's buildings as last listed, and each one's DECAY_PER_TICK. The
   *  world hands out the same list until an entity or component comes or goes,
   *  and every standing building is worn every tick. */
  private listed: ReadonlyArray<[Entity, Building, Position]> = [];
  private wearRates: readonly number[] = [];

  tick(world: World, weather: Weather): void {
    const multiplier = weatherMultiplier(weather);
    const canBuild = multiplier > 0;
    const wear = weatherWear(weather);
    // Built on first need, at most once per tick.
    let index: BuilderIndex | null = null;
    const builders = (): BuilderIndex => (index ??= indexBuilders(world));

    const listed = placed.rows(world);
    if (listed !== this.listed) {
      this.listed = listed;
      this.wearRates = listed.map(([, b]) => DECAY_PER_TICK.get(b.typeId)!);
    }
    const damagedAt = DAMAGE_THRESHOLD;
    for (let i = 0; i < listed.length; i++) {
      const building = listed[i][1];
      // Most of the town, most of the time.
      if (building.state === 'active') {
        decayCondition(building, this.wearRates[i], wear);
        if (building.condition <= damagedAt) building.state = 'damaged';
        continue;
      }
      const [entity, , pos] = listed[i];
      // The materials pile is looked up only by the states that use it, not
      // for every standing building every game minute.

      switch (building.state) {
        case 'planned':
          if (!canBuild) break;
          const clearer = findBuilderAt(builders(), pos);
          if (!clearer) break;
          building.progress += clearer.skill * CLEARING_RATE_PER_TICK;
          if (building.progress >= 1) {
            building.state = 'cleared';
            building.progress = 0;
            building.cleared = true;
          }
          break;

        case 'cleared':
          if (materialsPresent(building, world.getComponent(entity, ItemPile))) {
            building.state = 'materials delivered';
            building.materialsDelivered = true;
          }
          break;

        case 'materials delivered':
          if (findBuilderAt(builders(), pos)) {
            building.state = 'under construction';
            building.progress = 0;
          }
          break;

        case 'under construction':
          if (!canBuild) break;
          const builder = findBuilderAt(builders(), pos);
          if (!builder) break;
          buildTick(building, world.getComponent(entity, ItemPile), builder.skill, multiplier);
          if (building.progress >= 1) {
            building.state = 'active';
            building.progress = 0;
            building.condition = 1;
          }
          break;

        case 'damaged':
          repairTick(building, world.getComponent(entity, ItemPile), () => findBuilderAt(builders(), pos), multiplier);
          break;

        case 'abandoned':
        case 'ruin':
          decayCondition(building, this.wearRates[i], wear);
          if (building.condition <= 0) building.state = 'ruin';
          break;
      }
    }
  }
}

/** One tick of builder work: advance progress and consume materials from the pile. */
function buildTick(
  building: Building,
  pile: ItemPile | undefined,
  skill: number,
  multiplier: number,
): void {
  const type = buildingType(building.typeId);
  const rate = (skill * multiplier) / type.labourTicks;
  const before = building.progress;
  if (!pile || rate <= 0) return; // no materials pile, or no build speed: no progress

  // The furthest progress the materials still on the site pile can support.
  // A building cannot advance (and cannot become active) without consuming
  // its required materials, so progress is capped by what the pile holds.
  let maxProgress = 1;
  for (const [typeId, requiredQty] of type.materials) {
    if (requiredQty <= 0) continue;
    const already = building.consumed.get(typeId) ?? 0;
    const available = pile.quantityOf(typeId);
    let fraction = (already + available) / requiredQty;
    // Floating-point erosion can leave consumed+available a hair below the
    // requirement once everything is on site/consumed; treat that as complete
    // so a fully-supplied building can still reach progress 1.
    if (fraction >= 1 - 1e-9) fraction = 1;
    maxProgress = Math.min(maxProgress, fraction);
  }

  const target = Math.min(1, before + rate, maxProgress);
  if (target <= before) return;
  building.progress = target;

  for (const [typeId, requiredQty] of type.materials) {
    const targetQty = target * requiredQty;
    const already = building.consumed.get(typeId) ?? 0;
    const take = Math.max(0, targetQty - already);
    if (take <= 0) continue;
    const taken = pile.take(typeId, take);
    building.consumed.set(typeId, already + taken);
  }

}

/** One tick of a damaged building. Only a council repair order fixes it: once
 *  every ordered material is on the site pile they are taken into the repair,
 *  then a builder on site restores condition (weather-gated like building) and
 *  the building is active again at full condition. */
function repairTick(
  building: Building,
  pile: ItemPile | undefined,
  repairer: () => { skill: number } | null,
  multiplier: number,
): void {
  const order = building.repair;
  if (!order) return;
  if (!order.stocked) {
    for (const [typeId, qty] of order.materials) {
      if ((pile?.quantityOf(typeId) ?? 0) < qty) return; // still being hauled
    }
    for (const [typeId, qty] of order.materials) pile!.take(typeId, qty);
    order.stocked = true;
  }
  const builder = repairer();
  if (!builder) return;
  building.condition = Math.min(1, building.condition + REPAIR_RATE_PER_TICK * builder.skill * multiplier);
  if (building.condition >= 1) {
    building.state = 'active';
    building.condition = 1;
    building.repair = null;
  }
}

/** How much faster than in fair weather buildings wear today. */
function weatherWear(weather: Weather): number {
  let wear = 1;
  if (weather.precipitation > 0) wear *= 1.5; // rain accelerates decay
  if (weather.season === 3 && weather.temperature <= 0) wear *= 2; // deep winter is harsh
  return wear;
}

/** Condition a building of each type loses a tick in fair weather, by type id:
 *  every standing building is worn every tick. */
const DECAY_PER_TICK: ReadonlyMap<string, number> = new Map(
  [...BUILDING_TYPES].map(([id, type]) => [id, type.conditionDecayPerDay / TICKS_PER_DAY]),
);

/** Wear `building` one tick at `rate` (its DECAY_PER_TICK) times the weather's `wear`. */
function decayCondition(building: Building, rate: number, wear: number): void {
  building.condition = Math.max(0, building.condition - rate * wear);
}
