/**
 * Water in town life: a thirsty villager walks to the nearest well or river
 * bank and drinks there (water.ts), and a fire in reach of a well has a line
 * of grown-ups passing buckets to it (bucket-line.ts).
 *
 * Thirst falls all day and is met only standing at water. Those too young to
 * fetch their own, and anyone no water can be walked to from, are brought it
 * at the drinking hours (needs.drinkHours); so is a town with no map, where
 * nobody travels. Who goes where is a pure function of the town and the
 * clock, so there is nothing to save. Tuning: data/tuning.ts `water`.
 */
import simData from '../../../data/tuning.js';
import type { SimWater } from '../../../data/sim.d.js';
import { formLine, linePlaces, nearestFire, type Hand } from '../bucket-line.js';
import { Building, isStanding } from '../building.js';
import { builtTiles } from '../built-tiles.js';
import { World, type Entity, type Rows } from '../ecs.js';
import { interrupt, MindComponent, nextAction } from '../mind.js';
import { flagKey, NEED_SATISFIED, registerMindPieces, WARMED_THROUGH } from '../mind-tables.js';
import type { NeedsInputs } from '../needs.js';
import type { CostGrid, Pt } from '../pathfind.js';
import { Position, tileKey } from '../position.js';
import { remember } from '../remember.js';
import { dayPart, sleepScore, SURVIVAL_BOOST } from '../scorer.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { MotiveCall, SimContext, SimSystem } from '../town-types.js';
import type { Town } from '../town.js';
import { Movement, NeedsComponent, Villager } from '../villager.js';
import { shoreTiles, WaterMap, type WellSite } from '../water.js';
import type { World as GameWorld } from '../worldgen.js';

const NAME = 'well';
const tuning: SimWater = (simData as unknown as { water: SimWater }).water;
const REACH: number = simData.disasters.fire.bucketRangeTiles;
const GROWN_UP: number = simData.lifecycle.childMaxYears;

/** The plan action of any drink (mind-tables.ts). */
const DRINK_ACTION = 'drink water';
const DRINK_GOALS: ReadonlySet<string> = new Set(['drink', 'fetch water']);
const DRINK_GOAL = 'fetch water';
export const BUCKET_ACTION = 'pass buckets';
const BUCKET_GOAL = 'fight fire';

/** Above the most diligent work (1.4), below an evening at the tavern (1.5). */
const DRINK_PRIORITY = 1.45;
/** For whoever is out of purpose or safety altogether: above those two gone
 *  critical (0.3 + the boost), below hunger, cold and exhaustion gone critical
 *  (0.5 + the boost). A villager with no job looks for work all day and would
 *  never set out for a drink. */
const DRINK_BEFORE_COMFORT = 0.4 + SURVIVAL_BOOST;
const { purpose: NO_PURPOSE, safety: NO_SAFETY, rest: NO_REST } = simData.needs.critical;
const COLDEST = Math.min(...simData.climate.seasonTemperatureMin, simData.disasters.cold.snapTemperatureC);
/** Above every other need gone critical, of which bed by the fire on the
 *  coldest stormy night weighs most: thirst kills soonest. */
export const URGENT_PRIORITY = sleepScore('warmth', 0, COLDEST, 'storm') + 0.5;
/** Above work, the tavern and sleep, long overdue sleep too; below sleep gone critical. */
export const FIRE_PRIORITY = (sleepScore('rest', NO_REST + Number.EPSILON) + sleepScore('rest', NO_REST)) / 2;
/** Rest below which a villager leaves the line for its bed at night, and the
 *  rest at which one asleep gets up for a fire. */
const WORN_OUT = 0.3;
const RESTED_FOR_LINE = 0.5;
/** A chilled sleeper stays in bed until warmer than this, and one still tired
 *  until warmed through: above the levels that send a villager to bed, for
 *  hysteresis. */
const STILL_CHILLED = NEED_SATISFIED + 0.1;
const STILL_TIRED = NEED_SATISFIED + 0.1;
/** Minutes between shouts for more hands (and the all-clear). */
const CALL_EVERY = 10;

registerMindPieces({
  actions: [{ id: BUCKET_ACTION, cost: 1, isApplicable: (s) => !s.doused, apply: (s) => ({ ...s, doused: true }) }],
  goals: [
    { id: DRINK_GOAL, facts: { drunk: true }, isSatisfied: (s) => s.drunk === true },
    { id: BUCKET_GOAL, facts: { doused: true }, isSatisfied: (s) => s.doused === true },
  ],
  facts: { doused: { start: false, key: flagKey } },
});

const placed = World.standing(Building, Position);
const placeOf = World.reader(Position);

/** Where the buildings are, in one line, and those of them that open and
 *  close: wells (standing or not) and bridges (their tile). */
const layoutOf = remember((buildings: Rows<[Building, Position]>) => ({
  places: buildings.map(([entity, b, pos]) => `${b.typeId} ${entity}@${pos.x},${pos.y}`).join(' '),
  changing: buildings.filter(([, b]) => b.typeId === 'well' || b.typeId === 'bridge'),
}));

const shoreOf = remember((grid: CostGrid, map: GameWorld) =>
  shoreTiles(grid, (x, y) => map.getTile(x, y)?.terrain === 'water'),
);

/** The wells that give water, and the way to them and the banks: no map, no way. */
interface Supply {
  readonly wells: readonly WellSite[];
  readonly water: WaterMap | null;
}

/** The town's supply with its buildings at `_places`, and the wells and bridges
 *  among them open or not as `_open` says. */
const supplyOf = remember((town: Town, grid: CostGrid | null, _places: string, _open: string): Supply => {
  const wells = placed(town.world)
    .filter(([, b]) => b.typeId === 'well' && isStanding(b.state))
    .map(([entity, b, pos]): WellSite => ({ entity, origin: [pos.x, pos.y], footprint: b.footprint }));
  if (grid === null || town.map === null) return { wells, water: null };
  return { wells, water: new WaterMap(grid, shoreOf(grid, town.map), wells, builtTiles(town.world)) };
});

interface Line {
  readonly well: WellSite;
  readonly places: ReadonlyMap<Entity, Pt>;
}

class Water implements SimSystem {
  readonly name = NAME;
  /** Derived from the buildings, never saved; see refresh(). */
  private supply: Supply = { wells: [], water: null };
  /** Whoever stands at water this minute. */
  private drinking: Entity[] = [];
  private line: Line | null = null;

  constructor(private readonly town: Town) {}

  private get water(): WaterMap | null {
    return this.supply.water;
  }

  /** Just before needs are met: is the water where it was? */
  onTick(): void {
    this.drinking = [];
    this.refresh();
  }

  needsInput(entity: Entity, villager: Villager, input: NeedsInputs): void {
    const { water } = this;
    const pos = water && placeOf(this.town.world, entity);
    if (!pos) return;
    // 0 steps from water is at it: one lookup answers both, for every villager
    // every game minute.
    const steps = water.distance(pos.x, pos.y);
    if (steps === 0) {
      input.drank = true;
      this.drinking.push(entity);
    } else if (steps !== null && villager.ageYears >= tuning.minAgeYears) {
      input.drank = false;
    }
  }

  rouse(ctx: SimContext): void {
    const { world } = this.town;
    // Whoever has drunk their fill goes back to what they were doing.
    for (const entity of this.drinking) {
      const mind = world.getComponent(entity, MindComponent);
      if (!mind || !DRINK_GOALS.has(mind.currentGoalId ?? '')) continue;
      if (world.getComponent(entity, NeedsComponent)!.thirst >= tuning.fullAt) interrupt(mind);
    }
    this.callLine();
    if (ctx.tick % CALL_EVERY !== 0) return;
    for (const [entity, villager, mind] of world.query(Villager, MindComponent)) {
      if (villager.dead) continue;
      const wanted = this.line?.places.has(entity) ?? false;
      const fighting = mind.currentGoalId === BUCKET_GOAL;
      // Someone whose place has moved (the fire spread) walks to the new one.
      if (wanted !== fighting || (wanted && !this.inPlace(entity) && nextAction(mind) === null)) interrupt(mind);
    }
  }

  /** True while `entity` stands on its place in the line. */
  private inPlace(entity: Entity): boolean {
    const place = this.line?.places.get(entity);
    if (!place) return false;
    const pos = this.town.world.getComponent(entity, Position);
    return pos === undefined || this.town.movement === null || (pos.x === place[0] && pos.y === place[1]);
  }

  motives({ entity, night, pressed, consider }: MotiveCall): void {
    if (this.line?.places.has(entity) && !pressed) consider(BUCKET_GOAL, 'personal', undefined, FIRE_PRIORITY);
    const { world } = this.town;
    const pos = this.water && world.getComponent(entity, Position);
    if (!pos || world.getComponent(entity, Villager)!.ageYears < tuning.minAgeYears) return;
    const walk = this.water!.distance(pos.x, pos.y);
    if (walk === null) return;
    const { thirst, purpose, safety } = world.getComponent(entity, NeedsComponent)!;
    if (thirst <= tuning.urgentBelow) consider(DRINK_GOAL, 'survival', undefined, URGENT_PRIORITY);
    else if (!night && thirst <= setsOutBelow(walk)) {
      const adrift = purpose <= NO_PURPOSE || safety <= NO_SAFETY;
      consider(DRINK_GOAL, 'personal', undefined, adrift ? DRINK_BEFORE_COMFORT : DRINK_PRIORITY);
    }
  }

  placeFor(entity: Entity, actionId: string): Pt | null | undefined {
    if (actionId === BUCKET_ACTION) return this.line?.places.get(entity) ?? null;
    if (actionId !== DRINK_ACTION || !this.water) return undefined;
    // Keep to the water it set out for: the nearest one, and its place there,
    // may change on the way.
    const going = this.town.world.getComponent(entity, Movement)?.destination;
    if (going && this.water.isDrinkable(going[0], going[1])) return going;
    const pos = this.town.world.getComponent(entity, Position)!;
    return this.water.placeFor(pos.x, pos.y, this.town.entityToGenealogy.get(entity) ?? entity);
  }

  /** The bucket line at well `entity` now, as a share of a full one (0..1). */
  lineShare(entity: Entity): number {
    return this.passingBuckets(entity) / tuning.bucketLineSize;
  }

  /** How many stand in their place in the line at well `entity`. Works the
   *  line out afresh, so a town just loaded answers as the one it was saved from. */
  private passingBuckets(entity: Entity): number {
    this.refresh();
    this.callLine();
    if (this.line?.well.entity !== entity) return 0;
    const { world } = this.town;
    return [...this.line.places.keys()].filter(
      (e) => world.getComponent(e, MindComponent)?.currentGoalId === BUCKET_GOAL && this.inPlace(e),
    ).length;
  }

  activity(entity: Entity): string | undefined {
    if (this.town.world.getComponent(entity, Building)?.typeId !== 'well') return undefined;
    const passing = this.passingBuckets(entity);
    if (passing > 0) return `bucket line to the fire: ${passing} ${passing === 1 ? 'person' : 'people'}`;
    const well = this.supply.wells.find((w) => w.entity === entity);
    if (!well) return 'dry';
    const { world } = this.town;
    let n = 0;
    for (const [, villager, mind, pos] of world.query(Villager, MindComponent, Position)) {
      if (villager.dead || !DRINK_GOALS.has(mind.currentGoalId ?? '')) continue;
      if (Math.max(Math.abs(pos.x - well.origin[0]), Math.abs(pos.y - well.origin[1])) === 1) n++;
    }
    return n > 0 ? `giving water to ${n} ${n === 1 ? 'villager' : 'villagers'}` : 'giving water';
  }

  /** Map the water again when a building has come, gone, been finished or
   *  ruined, or a bridge has opened or closed a tile. */
  private refresh(): void {
    const { world, moveGrid: grid } = this.town;
    const { places, changing } = layoutOf(placed(world));
    let open = '';
    for (const [, b, pos] of changing) {
      const isOpen = b.typeId === 'well' ? isStanding(b.state) : grid !== null && grid.cost(pos.x, pos.y).walkable;
      open += isOpen ? '1' : '0';
    }
    this.supply = supplyOf(this.town, grid, places, open);
  }

  /** Form the line for the fire burning now, if a well is in reach of it. */
  private callLine(): void {
    const fires = this.fires();
    this.line =
      fires.length === 0
        ? null
        : this.lineAt(
            this.supply,
            fires.join(' '),
            this.hands()
              .map((h) => `${h.entity}${h.passing ? ` passing ${String(h.at)}` : ''}`)
              .join(' '),
          );
  }

  /** The line from the wells of `supply` to the fires at `_fires`, of `_hands`. */
  private readonly lineAt = remember((supply: Supply, _fires: string, _hands: string): Line | null => {
    const { moveGrid, world } = this.town;
    const fires = this.fires();
    const alarm = nearestFire(supply.wells, fires, REACH);
    if (!alarm) return null;
    const flames = new Set(fires.map((at) => tileKey(...at)));
    const built = builtTiles(world);
    const free = (x: number, y: number): boolean => {
      const tile = tileKey(x, y);
      return (
        !flames.has(tile) &&
        !built.has(tile) &&
        (moveGrid === null || (moveGrid.inBounds(x, y) && moveGrid.cost(x, y).walkable))
      );
    };
    return {
      well: alarm.well,
      places: formLine(this.hands(), linePlaces(alarm.well, alarm.fire, tuning.bucketLineSize, free)),
    };
  });

  private fires(): Pt[] {
    const { town } = this;
    return town.disasters.burningTiles().map((t): Pt => {
      const { x, y } = town.disasterToWorld(t.x, t.y);
      return [x, y];
    });
  }

  /** Whether `entity` belongs in bed tonight and not in the line: worn out or
   *  chilled, which sleeping by its own fire sees to (systems/mind.ts). */
  private bedBound(entity: Entity, { rest, warmth }: NeedsComponent): boolean {
    const { clock, world } = this.town;
    if (dayPart(clock.dayOfYear, clock.timeOfDay) !== 'night') return false;
    const turnedIn = this.town.hasTurnedIn(world.getComponent(entity, MindComponent));
    if (rest < (turnedIn ? RESTED_FOR_LINE : WORN_OUT)) return true;
    if (!turnedIn) return warmth <= NEED_SATISFIED;
    return warmth <= (rest <= STILL_TIRED ? WARMED_THROUGH : STILL_CHILLED);
  }

  /** The grown-ups fit to join the line: all but those bound for bed, and those
   *  born in town, who have no needs and so no goals (mind.ts motives). */
  private hands(): Hand[] {
    const { town } = this;
    return town.world.query(Villager, NeedsComponent).flatMap(([entity, v, needs]) => {
      if (v.dead || v.ageYears < GROWN_UP || this.bedBound(entity, needs)) return [];
      const passing = town.world.getComponent(entity, MindComponent)?.currentGoalId === BUCKET_GOAL;
      return [
        {
          entity,
          id: town.entityToGenealogy.get(entity) ?? entity,
          passing,
          at: passing ? this.headedFor(entity) : null,
        },
      ];
    });
  }

  /** The tile `entity` walks to, or stands on; null when it is not on the map. */
  private headedFor(entity: Entity): Pt | null {
    const { world } = this.town;
    const pos = world.getComponent(entity, Position);
    return world.getComponent(entity, Movement)?.destination ?? (pos ? [pos.x, pos.y] : null);
  }
}

/** Thirst at which a villager `walk` steps from water sets out for it: the
 *  further the water, the longer it waits, so a camp far from the river
 *  makes one long trip a day and not three. */
export function setsOutBelow(walk: number): number {
  return Math.max(tuning.drinkBelowFar, tuning.drinkBelow - Math.max(0, walk - tuning.nearTiles) * tuning.waitPerTile);
}

registerTownSystem({ name: NAME, order: TICK_ORDER.needs - 10, create: (town) => new Water(town) });

/** The water system of a running town, for the inspector. */
export function wellOf(town: Town): Water {
  return town.systems.get(Water);
}
