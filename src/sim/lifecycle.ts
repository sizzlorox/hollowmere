/**
 * Lifecycle system: aging, families, courtship, birth, death, burial, grief.
 *
 * Runs once per tick over every villager. Handles:
 *  - aging and life-stage transitions (infant → child → adult → elder)
 *  - courtship and marriage (age, availability, no close relatives)
 *  - conception (a married couple, a free house, no living infant to nurse,
 *    no famine; then a daily chance)
 *  - birth (after gestation, creates a child with family links)
 *  - death (old age, infant mortality) with grave creation and grief memories
 *
 * Deterministic: one seeded PRNG stream, entity-id order iteration, no
 * Math.random, no Date.now.
 *
 * Age is tracked in whole days (source of truth) to avoid floating-point
 * drift at age boundaries; ageYears is derived as ageDays / daysPerYear.
 */

import { Entity, World } from './ecs.js';
import { remember } from './remember.js';
import { Villager, type Sex } from './villager.js';
import { type DeathCause } from './needs.js';
import { Building, buildingType } from './building.js';
import {
  TICKS_PER_DAY,
  DAYS_PER_MONTH,
  MONTHS_PER_YEAR,
} from './config.js';
import { Xoshiro128StarStar } from './rng.js';
import simData from '../../data/sim.json';
import type { SimLifecycle } from '../../data/sim.d.js';

const tuning = (simData as unknown as { lifecycle: SimLifecycle }).lifecycle;
const houseCapacity: number = (simData as unknown as {
  settlement: { houseCapacity: number };
}).settlement.houseCapacity;
const daysPerYear: number = DAYS_PER_MONTH * MONTHS_PER_YEAR;

export class LifeStageComponent {
  stage: 'infant' | 'child' | 'adult' | 'elder' = 'adult';
  /** Age in whole days (source of truth; ageYears is derived). */
  ageDays?: number;
  /** Last day on which ageDays was incremented. */
  lastAgeDay?: number;
  constructor(...args: unknown[]) {
    const [source] = args as [{ stage?: string } | undefined];
    if (source?.stage) {
      this.stage = source.stage as LifeStageComponent['stage'];
    }
  }
}

export class PregnancyComponent {
  mother: Entity = 0;
  father: Entity | null = null;
  dueTick: number = 0;
  constructor(...args: unknown[]) {
    const [source] = args as [
      { mother?: Entity; father?: Entity | null; dueTick?: number } | undefined,
    ];
    this.mother = source?.mother ?? 0;
    this.father = source?.father ?? null;
    this.dueTick = source?.dueTick ?? 0;
  }
}

export class GraveComponent {
  deceasedName: string = '';
  deceasedEntity: Entity = 0;
  buried: boolean = false;
  constructor(...args: unknown[]) {
    const [source] = args as [
      { deceasedName?: string; deceasedEntity?: Entity; buried?: boolean } | undefined,
    ];
    this.deceasedName = source?.deceasedName ?? '';
    this.deceasedEntity = source?.deceasedEntity ?? 0;
    this.buried = source?.buried ?? false;
  }
}

export class GriefMemoryComponent {
  memories: Array<{
    relationship: string;
    deceasedName: string;
    intensity: number;
    acquiredAt: number;
  }> = [];
  constructor(...args: unknown[]) {
    const [source] = args as [
      {
        memories?: Array<{
          relationship: string;
          deceasedName: string;
          intensity: number;
          acquiredAt: number;
        }>;
      } | undefined,
    ];
    this.memories = source?.memories ?? [];
  }
}

/** What the settlement tells the lifecycle about the town each tick. */
export interface LifecycleTown {
  totalHouses: number;
  houseCapacity: number;
  population: number;
  /** In famine nobody conceives. */
  famine?: boolean;
  /** Days the food store feeds the whole town. Omitted: fertility is not food-limited. */
  foodReserveDays?: number;
}

/**
 * Share of the full daily conception chance a town with `foodReserveDays` of
 * food in store has: full at `lifecycle.fullFertilityFoodDays` or more, falling
 * linearly to none at an empty store. Births fell in dear years long before
 * famine (the preventive check), so a town grows while it holds a buffer,
 * not until its store is weeks from empty.
 */
export function fertilityFoodFactor(foodReserveDays: number | undefined): number {
  if (foodReserveDays === undefined) return 1;
  if (!(foodReserveDays > 0)) return 0;
  return Math.min(1, foodReserveDays / tuning.fullFertilityFoodDays);
}

function stageForAge(age: number): 'infant' | 'child' | 'adult' | 'elder' {
  if (age < tuning.infantMaxYears) return 'infant';
  if (age < tuning.childMaxYears) return 'child';
  if (age >= tuning.elderMinYears) return 'elder';
  return 'adult';
}

/** The band `age` falls in, or undefined below the first: `bands` rise by `fromYears`. */
export function bandForAge<B extends { readonly fromYears: number }>(bands: readonly B[], age: number): B | undefined {
  let found: B | undefined;
  for (const band of bands) if (age >= band.fromYears) found = band;
  return found;
}

/** Whether `a` and `b` are parent and child or share a parent. */
function isRelative(a: Entity, va: Villager, b: Entity, vb: Villager): boolean {
  if (va.mother === b || va.father === b) return true;
  if (vb.mother === a || vb.father === a) return true;
  if (va.mother !== null && va.mother === vb.mother) return true;
  return va.father !== null && va.father === vb.father;
}

const everyone = World.standing(Villager);
const expecting = World.standing(Villager, PregnancyComponent);

export class LifecycleSystem {
  private readonly rng: Xoshiro128StarStar;
  /** Last game day an infant-death roll was made (once per day, not per tick). */
  private infantDeathRollDay = -1;
  /** Exposed so the settlement can serialise and restore this roll-day, keeping
   *  save/load deterministic once infants exist. */
  get lastInfantDeathDay(): number {
    return this.infantDeathRollDay;
  }
  set lastInfantDeathDay(day: number) {
    this.infantDeathRollDay = day;
  }
  /** World, day and ECS structure version of the last full age/death pass.
   *  Ages only change on a new day, so until the day or the set of villagers
   *  changes a second pass would find the same stages and no one past max age. */
  private agedWorld: World | null = null;
  private agedDay = -1;
  private agedVersion = -1;
  constructor(seed: number) {
    this.rng = new Xoshiro128StarStar(seed);
  }

  /** The courtship/birth/infant-death stream, saved so a loaded town draws the
   *  same marriages and children as a continuous run. */
  getRngState(): [number, number, number, number] {
    return this.rng.getState();
  }
  setRngState(state: [number, number, number, number]): void {
    this.rng.setState(state);
  }

  /**
   * One tick of lifecycle processing. Returns the entities born and died this
   * tick so the settlement can reconcile them with population and genealogy
   * without re-scanning the world.
   *
   * `housing` is the settlement-level free-house check: when supplied, no
   * conception occurs while population is at or above total housing capacity.
   * When omitted (e.g. direct unit tests), the per-world `hasFreeHouse` check
   * is used instead.
   */
  tick(
    world: World,
    tick: number,
    /** Optional settlement-level housing for the free-house conception check,
     *  and the town's food (see {@link LifecycleTown}). */
    housing?: LifecycleTown,
  ): { births: Entity[]; deaths: Array<{ entity: Entity; cause: DeathCause }> } {
    const day = Math.floor(tick / TICKS_PER_DAY);
    const births: Entity[] = [];
    const deaths: Array<{ entity: Entity; cause: DeathCause }> = [];
    // ageYears and stage are written only by ageAndStage, and only change on
    // a new day; old-age deaths follow ageYears and infant deaths roll once a
    // day. So within a day, with the same villagers, both passes are no-ops.
    // The version is taken right after the age pass, so a child born (or a
    // grave dug) later this tick makes the next tick pass again, as it would
    // for a newcomer: its age starts then, not at the next day.
    const aging = day !== this.agedDay || world !== this.agedWorld || world.structureVersion !== this.agedVersion;
    if (aging) this.ageAndStage(world, day);
    const agedVersion = world.structureVersion;
    this.marriages(world, day);
    this.conceptions(world, tick, housing);
    for (const child of this.births(world, tick, housing)) {
      births.push(child);
    }
    if (aging || world.structureVersion !== agedVersion) this.deaths(world, tick, deaths);
    this.agedWorld = world;
    this.agedDay = day;
    this.agedVersion = agedVersion;
    return { births, deaths };
  }

  private ageAndStage(world: World, day: number): void {
    for (const [e, v] of world.query(Villager)) {
      if (v.dead) continue;
      const ls = world.hasComponent(e, LifeStageComponent)
        ? world.getComponent(e, LifeStageComponent)!
        : world.addComponent(e, LifeStageComponent, {});
      if (ls.ageDays === undefined) {
        ls.ageDays = Math.floor(v.ageYears * daysPerYear);
        ls.lastAgeDay = -1;
      }
      if (ls.lastAgeDay !== day) {
        ls.lastAgeDay = day;
        ls.ageDays += 1;
        v.ageYears = ls.ageDays / daysPerYear;
      }
      ls.stage = stageForAge(v.ageYears);
    }
  }

  /** Everyone free to marry and whom each could marry, both in entity-id order.
   *  Ages change with the day; nobody comes back from the dead, so the number
   *  living tells of every death. Whoever has married since is still listed. */
  private readonly courtships = remember(
    (world: World, _structureVersion: number, _day: number, _living: number) => {
      const free = everyone(world).filter(([, v]) => !v.dead && v.ageYears >= tuning.marriageMinAgeYears && this.isFree(world, v));
      return free
        .map(([entity, villager]) => ({
          entity,
          villager,
          matches: free.filter(
            ([other, v]) =>
              v.sex !== villager.sex &&
              Math.abs(villager.ageYears - v.ageYears) <= tuning.marriageMaxAgeDifferenceYears &&
              !isRelative(entity, villager, other, v),
          ),
        }))
        .filter(({ matches }) => matches.length > 0);
    },
  );

  private marriages(world: World, day: number): void {
    const villagers = everyone(world);
    let living = 0;
    for (let i = 0; i < villagers.length; i++) if (!villagers[i][1].dead) living++;
    for (const { entity: e, villager: v, matches } of this.courtships(world, world.structureVersion, day, living)) {
      if (!this.isFree(world, v)) continue;
      for (const [c, vc] of matches) {
        if (!this.isFree(world, vc)) continue;
        if (this.rng.nextFloat() < tuning.marriageChancePerTick) {
          v.spouse = c;
          vc.spouse = e;
          break;
        }
      }
    }
  }

  private conceptions(
    world: World,
    tick: number,
    /** Optional settlement-level housing for the free-house conception check. */
    housing?: LifecycleTown,
  ): void {
    // Fertility is rolled once a day, on the day's first tick (stateless, so a
    // loaded game rolls on the same ticks as a continuous run). A per-tick
    // certainty made every free bed a baby within a tick: 8 founders had 12
    // babies a year, outgrew their fields, and the famine after killed mostly
    // infants (docs/devlog/29).
    if (tick % TICKS_PER_DAY !== 0) return;
    // Hungry women do not conceive (famine amenorrhoea): a famine is not
    // followed by a wave of babies born into it.
    if (housing?.famine === true) return;
    if (housing !== undefined) {
      // Settlement-level free-house count: no new conceptions while the town's
      // housed population is at or above total housing capacity. Unhoused
      // settlers (home === null) occupy no house slot, so they do not count
      // against capacity; a housed mother's own conception is still gated by
      // homeHasSpace() below, which requires a free slot in her home.
      let housed = 0;
      for (const [, v] of world.query(Villager)) {
        if (!v.dead && v.home !== null) housed += 1;
      }
      if (housed >= housing.totalHouses * housing.houseCapacity) {
        return;
      }
    } else if (!this.hasFreeHouse(world)) {
      return;
    }

    const chance = tuning.conceptionChancePerDay * fertilityFoodFactor(housing?.foodReserveDays);
    for (const [e, v] of world.query(Villager)) {
      if (v.dead || v.sex !== 'female' || v.spouse === null) continue;
      if (world.hasComponent(e, PregnancyComponent)) continue;
      if (v.ageYears < tuning.pregnancyMinAgeYears) continue;
      if (v.ageYears > tuning.pregnancyMaxAgeYears) continue;
      // The child is raised in the mother's home, so it must have a free slot.
      // An unhoused mother (home === null) occupies no house slot and cannot
      // conceive; a housed mother needs a free slot in her own home.
      if (v.home === null || !this.homeHasSpace(world, v.home)) continue;

      const spouseId = v.spouse;
      const spouse = world.getComponent(spouseId, Villager);
      if (!spouse || spouse.dead) continue;
      // A mother nursing a living baby does not conceive (lactational
      // amenorrhoea): with a 9-month gestation, 1.5 years nursing and the
      // daily chance, births come 2-3 years apart (data/sim.json lifecycle).
      // At one a year, two-thirds of seed 4 was under 15 and too few hands
      // fed it (docs/devlog/29-acceptance-final, life expectancy 9.9 y).
      if (this.isNursing(world, v)) continue;
      if (this.rng.nextFloat() >= chance) continue;

      world.addComponent(e, PregnancyComponent, {
        mother: e,
        father: spouseId,
        dueTick: tick + tuning.gestationTicks,
      });
    }
  }

  private births(world: World, tick: number, housing?: LifecycleTown): Entity[] {
    const due: Entity[] = [];
    for (const [e, , p] of expecting(world)) {
      if (tick >= p.dueTick) due.push(e);
    }
    if (due.length === 0) return [];
    // Free beds in the whole town. A settlement re-spreads homes right after
    // a birth (Settlement.rebalanceHomes), so there a birth needs a free bed
    // somewhere in town, not in the mother's own home: the camp packs its
    // tents, and newcomers move in, while she is pregnant. Without a town
    // (bare-ECS use) nothing re-spreads homes, so her own home must have room.
    let townBeds = 0;
    if (housing !== undefined) {
      let housed = 0;
      for (const [, v] of world.query(Villager)) {
        if (!v.dead && v.home !== null) housed += 1;
      }
      townBeds = housing.totalHouses * housing.houseCapacity - housed;
    }

    const born: Entity[] = [];
    for (const motherId of due) {
      const mother = world.getComponent(motherId, Villager)!;
      const pregnancy = world.getComponent(motherId, PregnancyComponent)!;

      // A mother who died during gestation cannot give birth; drop the orphaned
      // pregnancy component so it does not linger on a dead villager.
      if (mother.dead) {
        world.removeComponent(motherId, PregnancyComponent);
        continue;
      }

      const fatherId = pregnancy.father;

      // The child is raised in the mother's home, so it must still have a free
      // slot at birth time. Space was checked at conception, but the home may
      // have filled during gestation; delay the birth until a slot frees (in
      // a settlement: until a bed frees anywhere in town, see above).
      if (housing !== undefined) {
        if (mother.home !== null && townBeds <= 0) continue;
      } else if (mother.home !== null && !this.homeHasSpace(world, mother.home)) {
        continue;
      }
      if (mother.home !== null) townBeds -= 1;
      const childId = world.createEntity();
      const sex: Sex = this.rng.nextBoolean() ? 'male' : 'female';
      world.addComponent(childId, Villager, {
        name: `child-${childId}`,
        sex,
        ageYears: 0,
        mother: motherId,
        father: fatherId ?? null,
        spouse: null,
        children: [],
        traits: { ...mother.traits },
        skills: { ...mother.skills },
        weightLimitKg: 15,
        home: mother.home,
        // Raised in the mother's home, so it shares her home tile (its own copy).
        // A mother with no tile (bare-ECS fixtures) gives (0,0), the camp
        // origin the settlement uses when no world is bound.
        homeTile: mother.homeTile ? [mother.homeTile[0], mother.homeTile[1]] : [0, 0],
        workplace: null,
      });
      world.addComponent(childId, LifeStageComponent, { stage: 'infant' });
      born.push(childId);

      mother.children.push(childId);
      if (fatherId !== null) {
        const father = world.getComponent(fatherId, Villager);
        if (father) father.children.push(childId);
      }

      world.removeComponent(motherId, PregnancyComponent);
    }
    return born;
  }

  private deaths(
    world: World,
    tick: number,
    deaths: Array<{ entity: Entity; cause: DeathCause }>,
  ): void {
    const day = Math.floor(tick / TICKS_PER_DAY);
    // Roll infant and old-age mortality once per day, not every tick: a per-tick
    // roll with infantDeathChancePerTick kills infants within days, so no child
    // ever reaches adulthood and family trees cannot span generations.
    const newDay = day !== this.infantDeathRollDay;
    if (newDay) {
      this.infantDeathRollDay = day;
    }
    for (const [e, v] of world.query(Villager)) {
      if (v.dead) continue;
      const ls = world.getComponent(e, LifeStageComponent);
      const stage = ls?.stage ?? stageForAge(v.ageYears);

      const oldAgePerYear = bandForAge(tuning.oldAgeDeathByAge, v.ageYears)?.perYear;
      if (
        v.ageYears >= tuning.maxAgeYears ||
        (newDay && oldAgePerYear !== undefined && this.rng.nextFloat() < oldAgePerYear / daysPerYear)
      ) {
        this.die(world, e, v, 'oldAge', tick);
        deaths.push({ entity: e, cause: v.causeOfDeath! });
        continue;
      }
      if (
        newDay &&
        stage === 'infant' &&
        this.rng.nextFloat() < tuning.infantDeathChancePerTick
      ) {
        this.die(world, e, v, 'infant', tick);
        deaths.push({ entity: e, cause: v.causeOfDeath! });
      }
    }
  }

  /** Kill a villager from an external cause (disaster, accident, wildlife).
   * Used by the disasters system. No-op when the villager is already dead. */
  killVillager(world: World, e: Entity, cause: DeathCause, tick: number): void {
    const v = world.getComponent(e, Villager);
    if (!v || v.dead) return;
    this.die(world, e, v, cause, tick);
  }

  private die(
    world: World,
    e: Entity,
    v: Villager,
    cause: DeathCause,
    tick: number,
  ): void {
    if (v.dead) return;
    v.dead = true;
    v.causeOfDeath = cause;

    // Grave.
    world.addComponent(world.createEntity(), GraveComponent, {
      deceasedName: v.name,
      deceasedEntity: e,
      buried: true,
    });

    // Grief for spouse.
    if (v.spouse !== null) {
      this.addGrief(world, v.spouse, 'spouse', v.name, tick);
    }
    // Grief for parents.
    if (v.mother !== null) this.addGrief(world, v.mother, 'parent', v.name, tick);
    if (v.father !== null) this.addGrief(world, v.father, 'parent', v.name, tick);
    // Grief for children.
    for (const childId of v.children) {
      this.addGrief(world, childId, 'child', v.name, tick);
    }
  }

  private addGrief(
    world: World,
    e: Entity,
    relationship: string,
    deceasedName: string,
    tick: number,
  ): void {
    const villager = world.getComponent(e, Villager);
    if (!villager || villager.dead) return;
    const grief = world.hasComponent(e, GriefMemoryComponent)
      ? world.getComponent(e, GriefMemoryComponent)!
      : world.addComponent(e, GriefMemoryComponent, {});
    grief.memories.push({
      relationship,
      deceasedName,
      intensity: tuning.griefInitialIntensity,
      acquiredAt: tick,
    });
  }

  private hasFreeHouse(world: World): boolean {
    const occupants = new Map<Entity, number>();
    for (const [, v] of world.query(Villager)) {
      if (v.dead || v.home === null) continue;
      occupants.set(v.home, (occupants.get(v.home) ?? 0) + 1);
    }

    for (const [e, b] of world.query(Building)) {
      if (b.state !== 'active') continue;
      const type = buildingType(b.typeId);
      if (type.category !== 'housing') continue;
      const occ = occupants.get(e) ?? 0;
      if (occ < houseCapacity) return true;
    }
    return false;
  }
  /** Never married, or widowed: a dead spouse's id stays in `spouse` (the
   *  inspector and family tree read it) until the villager marries again. */
  private isFree(world: World, v: Villager): boolean {
    if (v.spouse === null) return true;
    const spouse = world.getComponent(v.spouse, Villager);
    return !spouse || spouse.dead;
  }

  /** Whether any of `mother`'s children is alive and younger than `nursingYears`. */
  private isNursing(world: World, mother: Villager): boolean {
    for (const childId of mother.children) {
      const child = world.getComponent(childId, Villager);
      if (child && !child.dead && child.ageYears < tuning.nursingYears) return true;
    }
    return false;
  }

  private homeHasSpace(world: World, home: Entity): boolean {
    let occ = 0;
    for (const [, v] of world.query(Villager)) {
      if (v.dead || v.home !== home) continue;
      occ++;
    }
    return occ < houseCapacity;
  }
}
