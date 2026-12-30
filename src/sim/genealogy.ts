/**
 * Genealogy: individual villagers behind the aggregate settlement counts.
 *
 * The Settlement owns the population count, food stock and yearly records.
 * This layer gives every individual a life: name, sex, age, parents, spouse,
 * children and cause of death. Each aggregate birth and death is attributed to
 * a specific villager, so the aggregate counts are unchanged while family
 * trees, age pyramids and life expectancy become observable.
 *
 * Deterministic: one seeded PRNG stream, independent of the settlement's own
 * stream (it only chooses *who* bears a child or dies, never *whether*), so
 * the aggregate birth/death counts are unaffected by this layer. No
 * Math.random, no Date.now, no iteration-order dependence.
 */

import { Xoshiro128StarStar } from './rng.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from './config.js';
import type { DeathCause, LifeEnd } from './needs.js';
import { bandForAge } from './lifecycle.js';
import simData from '../../data/tuning.js';
import type { SimLifecycle, SimVillager } from '../../data/sim.d.js';

const tuning = simData as unknown as {
  lifecycle: SimLifecycle;
  villager: SimVillager;
};
const daysPerYear: number = DAYS_PER_MONTH * MONTHS_PER_YEAR;

const founderNames: string[] = [
  'Alden',
  'Branwen',
  'Cedric',
  'Doireann',
  'Elric',
  'Freya',
  'Gareth',
  'Hilda',
  'Idris',
  'Jorah',
  'Kaelen',
  'Lira',
  'Maeve',
  'Niall',
  'Orla',
  'Perrin',
  'Quinn',
  'Rowan',
  'Soren',
  'Tove',
  'Ulfric',
  'Vanya',
  'Wren',
  'Ysabel',
];

export interface VillagerRecord {
  id: number;
  name: string;
  sex: 'male' | 'female';
  /** Whole days alive (source of truth; ageYears is derived). */
  ageDays: number;
  mother: number | null;
  father: number | null;
  spouse: number | null;
  children: number[];
  dead: boolean;
  causeOfDeath: LifeEnd | null;
  /** Age in years at death, null while alive. */
  ageAtDeath: number | null;
  /** Tick on which the villager was born. */
  bornTick: number;
  /** Tick on which the villager died, from the sim clock; null while alive
   *  (and for deaths loaded from a save made before this was recorded).
   *  The Genealogy always sets it; optional only for hand-built records. */
  deathTick?: number | null;
}

function isTick(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && Math.floor(x) === x && x >= 0;
}

function ageYears(days: number): number {
  return days / daysPerYear;
}

function stageForAge(age: number): 'infant' | 'child' | 'adult' | 'elder' {
  if (age < tuning.lifecycle.infantMaxYears) return 'infant';
  if (age < tuning.lifecycle.childMaxYears) return 'child';
  if (age >= tuning.lifecycle.elderMinYears) return 'elder';
  return 'adult';
}

/** Relative chance that a villager aged `age` years is the one an exposure death takes. */
export function exposureFrailty(age: number): number {
  return bandForAge(tuning.lifecycle.exposureFrailtyByAge, age)?.weight ?? 1;
}

/** Deaths from want of food or warmth: the frail die first (exposureFrailty). */
const EXPOSURE_CAUSES: ReadonlySet<DeathCause> = new Set<DeathCause>(['starvation', 'cold']);

function isRelative(a: VillagerRecord, b: VillagerRecord): boolean {
  if (a.id === b.id) return true;
  if (a.mother === b.id || a.father === b.id) return true;
  if (b.mother === a.id || b.father === a.id) return true;
  if (a.mother !== null) {
    if (a.mother === b.mother || a.mother === b.father) return true;
  }
  if (a.father !== null) {
    if (a.father === b.mother || a.father === b.father) return true;
  }
  return false;
}

/** Histogram bucket for the age pyramid. */
export interface AgeBucket {
  readonly age: string;
  readonly count: number;
}

/**
 * Observable analysis of a villager record set. Pure functions so tests and
 * devlog scripts can compute the same charts from the same data.
 */
export const genealogyAnalysis = {
  maxGenerationDepth(records: Iterable<VillagerRecord>): number {
    const byId = new Map<number, VillagerRecord>();
    for (const r of records) byId.set(r.id, r);
    const memo = new Map<number, number>();
    const depth = (id: number, visiting: Set<number>): number => {
      const cached = memo.get(id);
      if (cached !== undefined) return cached;
      const v = byId.get(id);
      if (!v) return 0;
      if (visiting.has(id)) return 0; // ancestor cycle: cap the depth, never recurse forever
      visiting.add(id);
      let d = 0;
      if (v.mother !== null) d = Math.max(d, 1 + depth(v.mother, visiting));
      if (v.father !== null) d = Math.max(d, 1 + depth(v.father, visiting));
      visiting.delete(id);
      memo.set(id, d);
      return d;
    };
    let best = 0;
    for (const v of byId.values()) {
      if (!v.dead) best = Math.max(best, depth(v.id, new Set()));
    }
    return best;
  },

  lifeExpectancy(records: Iterable<VillagerRecord>): number | null {
    const dead: number[] = [];
    for (const r of records) {
      if (r.dead && r.ageAtDeath !== null) dead.push(r.ageAtDeath);
    }
    if (dead.length === 0) return null;
    let sum = 0;
    for (const value of dead) sum += value;
    return sum / dead.length;
  },

  agePyramid(records: Iterable<VillagerRecord>): AgeBucket[] {
    const buckets = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80];
    const counts = new Array(buckets.length).fill(0);
    for (const r of records) {
      if (r.dead) continue;
      const age = ageYears(r.ageDays);
      // The bucket whose lower bound is the last one at or below the age
      // (ages 0-4 in bucket 0); everyone 80 and over shares the last bucket.
      let i = buckets.length - 1;
      for (let b = 1; b < buckets.length; b++) {
        if (age < buckets[b]) {
          i = b - 1;
          break;
        }
      }
      counts[i] += 1;
    }
    return buckets.map((low, i) => ({
      age: `${low}-${low + 4}`,
      count: counts[i],
    }));
  },
};

function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return `<${typeof value}>`;
  }
}
/** Every end `Genealogy` may write must also be accepted by
 *  `parseVillagerRecord()`, or a saved game containing it cannot be
 *  loaded. Kept in lockstep with `LifeEnd` in needs.js. */
const VALID_LIFE_ENDS: ReadonlySet<LifeEnd> = new Set<LifeEnd>([
  'starvation',
  'cold',
  'thirst',
  'health',
  'oldAge',
  'infant',
  'fire',
  'disease',
  'famine',
  'storm',
  'flood',
  'wolf',
  'blight',
  'livestock',
  'accident',
  'other',
  'left',
]);

/** Parse one villager record from a restore payload. Every field is validated;
 * anything that could not have been produced by getState() is rejected with
 * RangeError instead of being stored and crashing a later tick or analysis.
 */
function parseVillagerRecord(raw: unknown): VillagerRecord {
  if (typeof raw !== 'object' || raw === null) {
    throw new RangeError(`genealogy: record is not an object, got ${safeString(raw)}`);
  }
  const record = raw as Record<string, unknown>;
  const id = record['id'];
  const name = record['name'];
  const sex = record['sex'];
  const ageDays = record['ageDays'];
  const mother = record['mother'];
  const father = record['father'];
  const spouse = record['spouse'];
  const children = record['children'];
  const dead = record['dead'];
  const causeOfDeath = record['causeOfDeath'];
  const ageAtDeath = record['ageAtDeath'];
  const bornTick = record['bornTick'];
  // Absent in saves from before death ticks were recorded: load as unknown.
  const deathTick = record['deathTick'] ?? null;
  if (
    typeof id !== 'number' ||
    !Number.isFinite(id) ||
    Math.floor(id) !== id ||
    id < 0 ||
    typeof name !== 'string' ||
    (sex !== 'male' && sex !== 'female') ||
    typeof ageDays !== 'number' ||
    !Number.isFinite(ageDays) ||
    Math.floor(ageDays) !== ageDays ||
    ageDays < 0 ||
    (mother !== null && (typeof mother !== 'number' || !Number.isFinite(mother) || Math.floor(mother) !== mother)) ||
    (father !== null && (typeof father !== 'number' || !Number.isFinite(father) || Math.floor(father) !== father)) ||
    (spouse !== null && (typeof spouse !== 'number' || !Number.isFinite(spouse) || Math.floor(spouse) !== spouse)) ||
    !Array.isArray(children) ||
    typeof dead !== 'boolean' ||
    (causeOfDeath !== null && !VALID_LIFE_ENDS.has(causeOfDeath as LifeEnd)) ||
    (ageAtDeath !== null && (typeof ageAtDeath !== 'number' || !Number.isFinite(ageAtDeath) || ageAtDeath < 0)) ||
    !isTick(bornTick) ||
    (deathTick !== null && !isTick(deathTick))
  ) {
    throw new RangeError(`genealogy: invalid villager record, got ${safeRecord(record)}`);
  }
  return {
    id,
    name,
    sex,
    ageDays,
    mother: mother === null ? null : mother,
    father: father === null ? null : father,
    spouse: spouse === null ? null : spouse,
    children: (() => {
      for (const c of children) {
        if (typeof c !== 'number' || !Number.isFinite(c) || Math.floor(c) !== c) {
          throw new RangeError(`genealogy: invalid villager record, got ${safeRecord(record)}`);
        }
      }
      return [...children];
    })(),
    dead,
    causeOfDeath: causeOfDeath === null ? null : (causeOfDeath as LifeEnd),
    ageAtDeath,
    bornTick,
    deathTick,
  };
}

/** Stringify a record for an error message without throwing, so a circular or
 * otherwise unserialisable record still surfaces as RangeError. */
function safeRecord(record: unknown): string {
  try {
    return JSON.stringify(record);
  } catch {
    return `<${typeof record}>`;
  }
}

/**
 * Runs in lockstep with the Settlement: one ageDay() call per game day,
 * recordBirth()/recordDeath() for each aggregate birth/death event.
 */
export class Genealogy {
  private readonly rng: Xoshiro128StarStar;
  private readonly villagers: VillagerRecord[] = [];
  private nextId = 0;

  /**
   * @param now the sim clock (current tick), read when a villager dies so the
   *   record carries its real death tick. Without one, deaths record
   *   deathTick null (unknown) rather than a guessed date.
   */
  constructor(
    seed: number,
    private readonly now: (() => number) | null = null,
  ) {
    // A separate stream from the settlement's: only "who" decisions (which
    // couple bears a child, which villager dies) are drawn here, so the
    // aggregate birth/death counts stay exactly as the settlement decides.
    this.rng = new Xoshiro128StarStar(seed + 1);
  }

  /** Create the founding settlers and pair them into couples. */
  init(startingPopulation: number): void {
    for (let i = 0; i < startingPopulation; i++) {
      const sex: 'male' | 'female' = i % 2 === 0 ? 'male' : 'female';
      const age =
        tuning.villager.startingAgeMinYears +
        this.rng.nextInt(0, tuning.villager.startingAgeMaxYears - tuning.villager.startingAgeMinYears);
      this.villagers.push({
        id: this.nextId++,
        name: founderNames[i % founderNames.length],
        sex,
        ageDays: Math.floor(age * daysPerYear),
        mother: null,
        father: null,
        spouse: null,
        children: [],
        dead: false,
        causeOfDeath: null,
        ageAtDeath: null,
        bornTick: 0,
        deathTick: null,
      });
    }
    this.pairUp();
  }

  /** Age every living villager by one day; returns ids dead of old age. */
  ageDay(): number[] {
    const deadOfOldAge: number[] = [];
    const maxAge = tuning.lifecycle.maxAgeYears;
    for (const v of this.villagers) {
      if (v.dead) continue;
      v.ageDays += 1;
      if (ageYears(v.ageDays) >= maxAge) {
        this.kill(v, 'oldAge');
        deadOfOldAge.push(v.id);
      }
    }
    this.pairUp();
    return deadOfOldAge;
  }

  /** Everyone still here leaves the town for good; returns their ids. */
  leave(): number[] {
    const leaving = this.villagers.filter((v) => !v.dead);
    for (const v of leaving) this.kill(v, 'left');
    return leaving.map((v) => v.id);
  }

  private kill(v: VillagerRecord, cause: LifeEnd): void {
    v.dead = true;
    v.causeOfDeath = cause;
    v.ageAtDeath = ageYears(v.ageDays);
    v.deathTick = this.now === null ? null : this.now();
  }

  /** Pair unpaired adults into couples: opposite sex, not relatives, similar age. */
  pairUp(): void {
    const adults = this.villagers.filter(
      (v) => !v.dead && v.spouse === null && ageYears(v.ageDays) >= tuning.lifecycle.marriageMinAgeYears,
    );
    adults.sort((a, b) => a.ageDays - b.ageDays);
    const ageLimit = tuning.lifecycle.marriageMaxAgeDifferenceYears * daysPerYear;
    for (const a of adults) {
      if (a.spouse !== null) continue;
      let best: VillagerRecord | null = null;
      let bestDiff = Infinity;
      for (const b of adults) {
        if (b === a || b.spouse !== null || b.sex === a.sex) continue;
        if (isRelative(a, b)) continue;
        const diff = Math.abs(a.ageDays - b.ageDays);
        if (diff > ageLimit) continue;
        if (diff < bestDiff) {
          best = b;
          bestDiff = diff;
        }
      }
      if (best !== null) {
        a.spouse = best.id;
        best.spouse = a.id;
      }
    }
  }

  private youngestChildAge(v: VillagerRecord): number {
    let best = -1;
    for (const childId of v.children) {
      const child = this.villagers[childId];
      if (child && !child.dead) {
        best = Math.max(best, ageYears(child.ageDays));
      }
    }
    return best;
  }

  private addChild(mother: VillagerRecord, father: VillagerRecord, tick: number): number {
    const sex: 'male' | 'female' = this.rng.nextBoolean() ? 'male' : 'female';
    const id = this.nextId++;
    const child: VillagerRecord = {
      id,
      name: founderNames[id % founderNames.length],
      sex,
      ageDays: 0,
      mother: mother.id,
      father: father.id,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: tick,
      deathTick: null,
    };
    this.villagers.push(child);
    mother.children.push(id);
    father.children.push(id);
    return id;
  }

  private addFoundling(tick: number): number {
    const sex: 'male' | 'female' = this.rng.nextBoolean() ? 'male' : 'female';
    const id = this.nextId++;
    const child: VillagerRecord = {
      id,
      name: founderNames[id % founderNames.length],
      sex,
      ageDays: 0,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: tick,
      deathTick: null,
    };
    this.villagers.push(child);
    return id;
  }

  /**
   * Record a migrant who joins the town at `tick`, already `ageDays` old. Like
   * a founder it has no parents in the record; `bornTick` is its arrival (the
   * founders arrive at tick 0), so the inspector and life table date it from
   * when it came. Returns its id.
   */
  recordMigrant(sex: 'male' | 'female', ageDays: number, tick: number): number {
    const id = this.nextId++;
    this.villagers.push({
      id,
      name: founderNames[id % founderNames.length],
      sex,
      ageDays: Math.max(0, Math.floor(ageDays)),
      mother: null,
      father: null,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: tick,
      deathTick: null,
    });
    return id;
  }

  /**
   * Attribute one aggregate birth to a specific villager couple. Always adds a
   * villager (a foundling when no eligible couple exists) and returns its id,
   * so the settlement's population count stays in sync.
   */
  recordBirth(tick: number): number {
    const mothers = this.villagers.filter(
      (v) =>
        !v.dead &&
        v.sex === 'female' &&
        ageYears(v.ageDays) >= tuning.lifecycle.pregnancyMinAgeYears &&
        ageYears(v.ageDays) <= tuning.lifecycle.pregnancyMaxAgeYears &&
        v.spouse !== null &&
        !this.villagers[v.spouse]!.dead,
    );
    let mother: VillagerRecord | null = null;
    if (mothers.length > 0) {
      // Prefer the mother whose youngest child is oldest, spacing out births.
      mothers.sort((a, b) => this.youngestChildAge(b) - this.youngestChildAge(a));
      mother = this.rng.nextBoolean(0.7) ? mothers[0] : mothers[this.rng.nextInt(0, mothers.length - 1)];
    }
    let father: VillagerRecord | null = null;
    if (mother !== null && mother.spouse !== null) {
      father = this.villagers[mother.spouse] ?? null;
    }
    if (mother === null || father === null) {
      return this.addFoundling(tick);
    }
    return this.addChild(mother, father, tick);
  }

  /**
   * Attribute one aggregate death to a specific villager. Returns the victim's
   * id, or null when nobody is alive. 'other' deaths (background frailty) pick
   * the older of two random draws; starvation and cold are weighted by
   * exposureFrailty (the old and the very young first); every other cause
   * picks uniformly.
   */
  recordDeath(cause: DeathCause): number | null {
    const living = this.villagers.filter((v) => !v.dead);
    if (living.length === 0) return null;
    let victim: VillagerRecord;
    if (cause === 'other' && living.length > 1) {
      const a = living[this.rng.nextInt(0, living.length - 1)];
      let b = living[this.rng.nextInt(0, living.length - 1)];
      while (b === a && living.length > 1) {
        b = living[this.rng.nextInt(0, living.length - 1)];
      }
      victim = a.ageDays > b.ageDays ? a : b;
    } else if (EXPOSURE_CAUSES.has(cause)) {
      victim = this.frailestDraw(living);
    } else {
      victim = living[this.rng.nextInt(0, living.length - 1)];
    }
    this.kill(victim, cause);
    return victim.id;
  }

  /** One living villager, drawn with chance proportional to exposureFrailty(age). */
  private frailestDraw(living: readonly VillagerRecord[]): VillagerRecord {
    const weights = living.map((v) => exposureFrailty(ageYears(v.ageDays)));
    let pick = this.rng.nextFloat() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < living.length; i++) {
      pick -= weights[i];
      if (pick < 0) return living[i];
    }
    return living[living.length - 1];
  }

  /** Attribute one aggregate death to a specific villager by genealogy id, used when
   *  the caller already knows which villager died (e.g. a needs-driven death). Keeps
   *  the genealogy in lockstep with the ECS `dead` flag and the settlement's
   *  population count. Returns false when the villager is already dead or absent. */
  recordDeathById(id: number, cause: DeathCause): boolean {
    const v = this.villagers[id];
    if (!v || v.dead) {
      return false;
    }
    this.kill(v, cause);
    return true;
  }
  /**
   * Attribute one lifecycle birth to a specific couple, identified by their
   * genealogy ids. Creates a child record linked to both parents and returns
   * the child's genealogy id. Used by the settlement's lifecycle wiring so the
   * ECS-born child is mirrored into the genealogy with its real parents.
   *
   * `sex` is the sex the lifecycle gave the ECS child; the record must carry it,
   * because a save stores the genealogy and a load rebuilds villagers from it.
   * Without it the sex is drawn from this genealogy's own seeded stream. The
   * draw is made either way, so the stream advances the same in both cases.
   */
  recordChild(
    motherGenealogyId: number,
    fatherGenealogyId: number | null,
    tick: number,
    sex?: 'male' | 'female',
  ): number {
    const mother = this.villagers[motherGenealogyId];
    if (!mother || mother.dead) {
      throw new RangeError(`genealogy: mother ${motherGenealogyId} is missing or dead`);
    }
    // A father who died during gestation is still the child's father, so a
    // dead father is linked; only a missing one is rejected.
    let father: VillagerRecord | null = null;
    if (fatherGenealogyId !== null) {
      father = this.villagers[fatherGenealogyId];
      if (!father) {
        throw new RangeError(`genealogy: father ${fatherGenealogyId} is missing`);
      }
    }
    const drawnSex: 'male' | 'female' = this.rng.nextBoolean() ? 'male' : 'female';
    const id = this.nextId++;
    const child: VillagerRecord = {
      id,
      name: founderNames[id % founderNames.length],
      sex: sex ?? drawnSex,
      ageDays: 0,
      mother: mother.id,
      father: father?.id ?? null,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: tick,
      deathTick: null,
    };
    this.villagers.push(child);
    mother.children.push(id);
    if (father !== null) {
      father.children.push(id);
    }
    return id;
  }

  getVillagers(): ReadonlyArray<VillagerRecord> {
    return this.villagers;
  }

  getLiving(): VillagerRecord[] {
    return this.villagers.filter((v) => !v.dead);
  }

  getDead(): VillagerRecord[] {
    return this.villagers.filter((v) => v.dead);
  }

  /** Living villagers grouped by life stage. */
  byStage(): Record<'infant' | 'child' | 'adult' | 'elder', number> {
    const out: Record<'infant' | 'child' | 'adult' | 'elder', number> = {
      infant: 0,
      child: 0,
      adult: 0,
      elder: 0,
    };
    for (const v of this.getLiving()) {
      out[stageForAge(ageYears(v.ageDays))] += 1;
    }
    return out;
  }

  /** The stream that picks who dies and who bears a child. */
  getRngState(): [number, number, number, number] {
    return this.rng.getState();
  }
  setRngState(state: [number, number, number, number]): void {
    this.rng.setState(state);
  }

  /** Full serialisable state (plain data, lossless round-trip). */
  getState(): unknown[] {
    return this.villagers.map((v) => ({
      id: v.id,
      name: v.name,
      sex: v.sex,
      ageDays: v.ageDays,
      mother: v.mother,
      father: v.father,
      spouse: v.spouse,
      children: [...v.children],
      dead: v.dead,
      causeOfDeath: v.causeOfDeath,
      ageAtDeath: v.ageAtDeath,
      bornTick: v.bornTick,
      deathTick: v.deathTick ?? null,
    }));
  }

  /**
   * Restore state produced by getState(). A missing or empty array leaves the
   * genealogy empty (callers must keep population counts consistent).
   */
  setState(state: unknown): void {
    if (!Array.isArray(state)) return;
    // Parse and validate the complete payload before mutating anything, so a
    // rejected restore leaves the genealogy untouched. Dangling references
    // (mother/father/spouse/child pointing at a missing villager) and duplicate
    // ids are rejected here: stored dangling links would make recordBirth()
    // throw on a missing villager mid-tick, and duplicate ids break the
    // id-as-array-index lookups recordBirth() relies on.
    const records: VillagerRecord[] = [];
    for (const raw of state) {
      records.push(parseVillagerRecord(raw));
    }
    const ids = new Set<number>();
    for (const v of records) {
      if (ids.has(v.id)) {
        throw new RangeError(`genealogy: duplicate villager id ${v.id}`);
      }
      ids.add(v.id);
    }
    // Villager ids are assigned as nextId++ on push, so a valid save always has
    // dense ids 0..n-1 in array order. recordBirth() and youngestChildAge() look
    // villagers up by id as an array index (this.villagers[id]); out-of-order ids
    // would make those lookups return the wrong villager (or undefined) and
    // silently corrupt the genealogy. Reject before any mutation.
    for (let i = 0; i < records.length; i++) {
      if (records[i].id !== i) {
        throw new RangeError(
          `genealogy: villager ids must be dense 0..n-1 in array order; index ${i} has id ${records[i].id}`,
        );
      }
    }
    for (const v of records) {
      for (const ref of [v.mother, v.father, v.spouse]) {
        if (ref !== null && !ids.has(ref)) {
          throw new RangeError(`genealogy: villager ${v.id} references unknown villager ${ref}`);
        }
      }
      for (const childId of v.children) {
        if (!ids.has(childId)) {
          throw new RangeError(`genealogy: villager ${v.id} lists unknown child ${childId}`);
        }
      }
    }
    this.villagers.length = 0;
    this.nextId = 0;
    for (const v of records) {
      this.villagers.push(v);
      this.nextId = Math.max(this.nextId, v.id + 1);
    }
  }
}
