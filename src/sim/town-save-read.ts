/**
 * Checking a saved town before anything in the running one is touched: every
 * reader here throws RangeError (TypeError for a state that is no object) on
 * bad data, also from a hostile accessor, and changes nothing.
 */
import { TICKS_PER_DAY } from './config.js';
import { readEconomySave } from './economy-save.js';
import { Xoshiro128StarStar } from './rng.js';
import { Genealogy } from './genealogy.js';
import type { DeathCause } from './needs.js';
import type { Needs } from './villager.js';
import { readSkillsSave } from './skills-save.js';
import { readHomesSave } from './homes-save.js';
import { readHomeStocks } from './home-stock.js';
import { readCoats } from './coats.js';
import { readLiveSave } from './live-save.js';
import { NO_CONSTRUCTION, readConstructionSave } from './construction-save.js';
import { emptyDeathsByCause, tuning, type SettlementRecord, type WorldState } from './town-types.js';

/** Far beyond any town that can be grown; the town keeps a slot per house, so
 *  an absurd count from a hand-edited save ran the game out of memory. */
const MAX_SAVED_HOUSES = 10_000;

/** Stringify a value for an error message. If the value's own `toString()`
 * throws, the validation failure is still reported as a RangeError instead of
 * escaping as a raw Error. */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return `<${typeof value}>`;
  }
}

/** Stringify a record for an error message without throwing, so a circular or
 * otherwise unserialisable record still surfaces as RangeError instead of a
 * raw Error/TypeError thrown while building the message itself. */
function safeRecord(record: unknown): string {
  try {
    return JSON.stringify(record);
  } catch {
    return `<unreadable record>`;
  }
}

/** Read one field of the restore state. A hostile state object whose accessor
 * throws must still surface as RangeError (the documented validation contract),
 * never a raw Error, and the world stays unmodified because every read happens
 * before any mutation. */
export function readStateField(state: object, key: string): unknown {
  try {
    return (state as unknown as Record<string, unknown>)[key];
  } catch {
    throw new RangeError(`settlement: state field ${safeString(key)} is unreadable`);
  }
}

/** This year's deaths by cause, adding up to `deaths`. Older saves lack the
 *  causes: those deaths count as 'other', or the year's record would hold more
 *  deaths than causes and every later save of the town would be rejected. */
function readDeathsThisYear(state: WorldState, deaths: number): Record<DeathCause, number> {
  const causes = emptyDeathsByCause();
  const value = readStateField(state, 'deathsByCause') ?? {};
  if (typeof value !== 'object') throw new RangeError('settlement.setState: deathsByCause must be an object');
  let known = 0;
  for (const cause of Object.keys(causes) as DeathCause[]) {
    const n = readRecordField(value, cause) ?? 0;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw new RangeError(`settlement.setState: deathsByCause.${cause} must be a non-negative integer, got ${safeString(n)}`);
    }
    causes[cause] = n;
    known += n;
  }
  if (known > deaths) throw new RangeError(`settlement.setState: deathsByCause holds ${known} deaths but the year has ${deaths}`);
  causes.other += deaths - known;
  return causes;
}

/** The saved per-villager blocked-wait ticks: absent (older saves) means nobody
 *  waits; otherwise one non-negative integer per genealogy villager. */
function readBlockedWaits(value: unknown, villagers: number): number[] {
  if (value === undefined) return new Array<number>(villagers).fill(0);
  if (!Array.isArray(value) || value.length !== villagers) {
    throw new RangeError(`settlement.setState: blockedWaits must be an array of ${villagers} entries, got ${safeString(value)}`);
  }
  return value.map((ticks: unknown, i) => {
    if (typeof ticks !== 'number' || !Number.isInteger(ticks) || ticks < 0) {
      throw new RangeError(`settlement.setState: blockedWaits entry ${i} must be a non-negative integer, got ${safeString(ticks)}`);
    }
    return ticks;
  });
}

/** Read one field of the restore record. A hostile record whose accessor throws
 * is rejected as RangeError, never a raw Error. */
function readRecordField(record: unknown, key: string): unknown {
  try {
    return (record as Record<string, unknown>)[key];
  } catch {
    throw new RangeError(`settlement: record field ${safeString(key)} is unreadable`);
  }
}

/** Read one numeric field of the restore state. A hostile state object whose
 * accessor throws, or whose field is not a number, is rejected as RangeError
 * (the documented validation contract), never a raw Error, and the world stays
 * unmodified because every read happens before any mutation. */
export function readNumberField(state: object, key: string): number {
  const value = readStateField(state, key);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(
      `settlement: ${safeString(key)} must be a finite number, got ${safeString(value)}`,
    );
  }
  return value;
}
/** Read whether the town went hungry since the last harvest (HarvestSystem's
 *  starving-hands flag). Absent (an older save) defaults to false; a present
 *  value must be a boolean. Every read happens before any mutation. */
function readStarvedSinceHarvest(state: WorldState): boolean {
  const value = readStateField(state, 'starvedSinceHarvest');
  if (value === undefined) return false;
  if (typeof value !== 'boolean') {
    throw new RangeError(`settlement: starvedSinceHarvest must be a boolean, got ${safeString(value)}`);
  }
  return value;
}
/** Read the townsfolk's body reserve (FoodSystem). Absent (an older save)
 *  defaults to full; a present value must be a finite number >= 0. */
function readBodyReserveDays(state: WorldState): number {
  const value = readStateField(state, 'bodyReserveDays');
  if (value === undefined) return tuning.starvationGraceDays;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`settlement: bodyReserveDays must be a finite number >= 0, got ${safeString(value)}`);
  }
  return Math.min(tuning.starvationGraceDays, value);
}
/** Read the infant-death roll day from the restore state. Absent (an older
 *  save written before the field existed) defaults to -1, which makes the
 *  next tick roll as a fresh world would; a present value must be a finite
  *  integer in -1..currentDay so the restored town rolls infant deaths on the
  *  same day a continuous run would. Every read happens before any mutation. */
function readInfantDeathRollDay(state: WorldState, currentDay: number): number {
  const value = readStateField(state, 'lastInfantDeathDay');
  if (value === undefined) {
    return -1;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.floor(value) !== value
  ) {
    throw new RangeError(
      `settlement: lastInfantDeathDay must be a finite integer, got ${safeString(value)}`,
    );
  }
  if (value < -1 || value > currentDay) {
    throw new RangeError(
      `settlement: lastInfantDeathDay must be -1..${currentDay}, got ${safeString(value)}`,
    );
  }
  return value;
}

/** Read the cached construction weather from the restore state. Absent (an older
 *  save) means no day is cached yet, as in a fresh world. A present value must
 *  hold a finite temperature and precipitation and a day in -1..currentDay. Every
 *  read happens before any mutation. */
function readConstructionWeather(
  state: WorldState,
  currentDay: number,
): { day: number; temperature: number; precipitation: number } {
  const value = readStateField(state, 'constructionWeather');
  if (value === undefined) {
    return { day: -1, temperature: 6, precipitation: 0 };
  }
  if (typeof value !== 'object' || value === null) {
    throw new RangeError('settlement: constructionWeather must be an object');
  }
  let day: unknown;
  let temperature: unknown;
  let precipitation: unknown;
  try {
    ({ day, temperature, precipitation } = value as Record<string, unknown>);
  } catch {
    throw new RangeError('settlement: constructionWeather could not be read');
  }
  if (
    typeof day !== 'number' ||
    !Number.isInteger(day) ||
    day < -1 ||
    day > currentDay ||
    typeof temperature !== 'number' ||
    !Number.isFinite(temperature) ||
    typeof precipitation !== 'number' ||
    !Number.isFinite(precipitation)
  ) {
    throw new RangeError(
      `settlement: constructionWeather must hold a day in -1..${currentDay} and finite values`,
    );
  }
  return { day, temperature, precipitation };
}

/** Everything a save holds but its systems' own parts (SimSystem.saved),
 *  checked and ready to take over. `tents`: the running town's tents. */
export function readTownSave(state: WorldState, tents: number) {
  if (typeof state !== 'object' || state === null) {
    throw new TypeError('settlement.setState: state must be an object');
  }

  const ticks = readNumberField(state, 'tickCount');
  if (!Number.isFinite(ticks) || ticks < 0 || Math.floor(ticks) !== ticks) {
    throw new RangeError(
      `settlement.setState: tickCount must be a non-negative integer, got ${safeString(ticks)}`,
    );
  }
  const currentDay = Math.floor(ticks / TICKS_PER_DAY);
  const lastInfantDeathDay = readInfantDeathRollDay(state, currentDay);
  const constructionWeather = readConstructionWeather(state, currentDay);

  const population = readNumberField(state, 'population');
  if (
    !Number.isFinite(population) ||
    population < 0 ||
    Math.floor(population) !== population
  ) {
    throw new RangeError(
      `settlement.setState: population must be a non-negative integer, got ${safeString(population)}`,
    );
  }

  const wolfPop = readNumberField(state, 'wolfPop');
  if (
    !Number.isFinite(wolfPop) ||
    wolfPop < 0 ||
    Math.floor(wolfPop) !== wolfPop
  ) {
    throw new RangeError(
      `settlement.setState: wolfPop must be a non-negative integer, got ${safeString(wolfPop)}`,
    );
  }

  const food = readNumberField(state, 'food');
  if (!Number.isFinite(food) || food < 0) {
    throw new RangeError(
      `settlement.setState: food must be non-negative and finite, got ${safeString(food)}`,
    );
  }

  const farms = readNumberField(state, 'farms');
  if (!Number.isFinite(farms) || farms < 0 || Math.floor(farms) !== farms) {
    throw new RangeError(
      `settlement.setState: farms must be a non-negative integer, got ${safeString(farms)}`,
    );
  }

  const houses = readNumberField(state, 'houses');
  if (!Number.isFinite(houses) || houses < 0 || Math.floor(houses) !== houses || houses > MAX_SAVED_HOUSES) {
    throw new RangeError(
      `settlement.setState: houses must be an integer in 0..${MAX_SAVED_HOUSES}, got ${safeString(houses)}`,
    );
  }

  const birthsThisYear = readNumberField(state, 'birthsThisYear');
  if (
    !Number.isFinite(birthsThisYear) ||
    birthsThisYear < 0 ||
    Math.floor(birthsThisYear) !== birthsThisYear
  ) {
    throw new RangeError(
      `settlement.setState: birthsThisYear must be a non-negative integer, got ${safeString(birthsThisYear)}`,
    );
  }

  const deathsThisYear = readNumberField(state, 'deathsThisYear');
  if (
    !Number.isFinite(deathsThisYear) ||
    deathsThisYear < 0 ||
    Math.floor(deathsThisYear) !== deathsThisYear
  ) {
    throw new RangeError(
      `settlement.setState: deathsThisYear must be a non-negative integer, got ${safeString(deathsThisYear)}`,
    );
  }

  const completedYears = readNumberField(state, 'completedYears');
  if (
    !Number.isFinite(completedYears) ||
    completedYears < 0 ||
    Math.floor(completedYears) !== completedYears
  ) {
    throw new RangeError(
      `settlement.setState: completedYears must be a non-negative integer, got ${safeString(completedYears)}`,
    );
  }

  const lastHarvestYear = readNumberField(state, 'lastHarvestYear');
  if (
    !Number.isFinite(lastHarvestYear) ||
    Math.floor(lastHarvestYear) !== lastHarvestYear ||
    lastHarvestYear < -1
  ) {
    throw new RangeError(
      `settlement.setState: lastHarvestYear must be an integer >= -1, got ${safeString(lastHarvestYear)}`,
    );
  }
  const starvedSinceHarvest = readStarvedSinceHarvest(state);
  const bodyReserveDays = readBodyReserveDays(state);

  const recordsValue = readStateField(state, 'records');
  if (!Array.isArray(recordsValue)) {
    throw new TypeError('settlement.setState: records must be an array');
  }
  const records: SettlementRecord[] = [];
  let recordCount: number;
  try {
    recordCount = recordsValue.length;
  } catch {
    throw new RangeError('settlement.setState: records length is unreadable');
  }
  for (let i = 0; i < recordCount; i++) {
    let record: unknown;
    try {
      record = recordsValue[i];
    } catch {
      throw new RangeError(`settlement.setState: invalid record ${i} is unreadable`);
    }
    if (typeof record !== 'object' || record === null) {
      throw new RangeError(`settlement.setState: invalid record ${safeRecord(record)}`);
    }
    const year = readRecordField(record, 'year');
    const population = readRecordField(record, 'population');
    const births = readRecordField(record, 'births');
    const deaths = readRecordField(record, 'deaths');
    const food = readRecordField(record, 'food');
    if (
      typeof year !== 'number' ||
      !Number.isFinite(year) ||
      Math.floor(year) !== year ||
      year < 0 ||
      typeof population !== 'number' ||
      !Number.isFinite(population) ||
      Math.floor(population) !== population ||
      population < 0 ||
      typeof births !== 'number' ||
      !Number.isFinite(births) ||
      Math.floor(births) !== births ||
      births < 0 ||
      typeof deaths !== 'number' ||
      !Number.isFinite(deaths) ||
      Math.floor(deaths) !== deaths ||
      deaths < 0 ||
      typeof food !== 'number' ||
      !Number.isFinite(food) ||
      food < 0
    ) {
      throw new RangeError(
        `settlement.setState: invalid record ${safeRecord(record)}`,
      );
    }
    const deathsByCause = readRecordField(record, 'deathsByCause');
    if (
      typeof deathsByCause !== 'object' ||
      deathsByCause === null
    ) {
      throw new RangeError(
        `settlement.setState: invalid record ${safeRecord(record)}`,
      );
    }
    const causes: Record<DeathCause, number> = {} as Record<DeathCause, number>;
    for (const cause of [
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
    ] as const) {
      // Old saves only wrote the three legacy buckets (starvation, cold,
      // other); every newer bucket is absent and counts as 0. A present but
      // malformed bucket is still rejected as RangeError before any mutation.
      const raw = readRecordField(deathsByCause, cause);
      if (raw === undefined) {
        causes[cause] = 0;
        continue;
      }
      if (
        typeof raw !== 'number' ||
        !Number.isFinite(raw) ||
        Math.floor(raw) !== raw ||
        raw < 0
      ) {
        throw new RangeError(
          `settlement.setState: invalid record ${safeRecord(record)}`,
        );
      }
      causes[cause] = raw;
    }
    // A yearly record's total deaths must equal the sum of its cause buckets;
    // every death source increments exactly one cause bucket and the total,
    // so a well-formed record always satisfies town. Reject a hostile or
    // corrupted record that breaks the invariant before any mutation.
    const total = Object.values(causes).reduce((a, b) => a + b, 0);
    if (deaths !== total) {
      throw new RangeError(
        `settlement.setState: invalid record ${safeRecord(record)}`,
      );
    }
    records.push({
      year,
      population,
      births,
      deaths,
      food,
      deathsByCause: { ...causes },
    });
  }
  const genealogyValue = readStateField(state, 'genealogy');
  if (!Array.isArray(genealogyValue)) {
    throw new RangeError('settlement.setState: genealogy must be an array');
  }
  // The settlement's population and the genealogy's living villager count are
  // restored together: every settlement birth and death is attributed to the
  // genealogy, so the two counts must match. A mismatch would let the
  // starvation model kill (or fail to kill) villagers the genealogy has no
  // record of, and can make the daily starvation loop run for victims that do
  // not exist. Reject before any mutation: the probe parses the payload, and
  // the count check catches drift the settlement itself could never produce.
  const genealogy = new Genealogy(0);
  genealogy.setState(genealogyValue);
  if (genealogy.getLiving().length !== population) {
    throw new RangeError(
      `settlement.setState: genealogy has ${genealogy.getLiving().length} living villagers but population is ${population}`,
    );
  }
  // Restore per-villager needs, parallel to the genealogy villager array
  // (index == entity id). Validated before any mutation so a corrupt needs
  // payload leaves the world untouched. A needs length that does not match
  // the population would let the needs tick iterate over villagers the
  // genealogy has no record of.
  const needsValue = readStateField(state, 'needs');
  if (!Array.isArray(needsValue)) {
    throw new RangeError('settlement.setState: needs must be an array');
  }
  if (needsValue.length !== genealogy.getVillagers().length) {
    throw new RangeError(
      `settlement.setState: needs has ${needsValue.length} entries but the genealogy has ${genealogy.getVillagers().length} villagers`,
    );
  }
  const needs: Needs[] = [];
  for (let i = 0; i < needsValue.length; i++) {
    const entry = needsValue[i];
    if (typeof entry !== 'object' || entry === null) {
      throw new RangeError(`settlement.setState: invalid needs entry ${i}`);
    }
    const hunger = readNumberField(entry, 'hunger');
    const thirst = readNumberField(entry, 'thirst');
    const warmth = readNumberField(entry, 'warmth');
    const rest = readNumberField(entry, 'rest');
    const health = readNumberField(entry, 'health');
    const social = readNumberField(entry, 'social');
    const safety = readNumberField(entry, 'safety');
    const purpose = readNumberField(entry, 'purpose');
    const mood = readNumberField(entry, 'mood');
    for (const value of [
      hunger,
      thirst,
      warmth,
      rest,
      health,
      social,
      safety,
      purpose,
      mood,
    ]) {
      if (value < 0 || value > 1) {
        throw new RangeError(
          `settlement.setState: needs entry ${i} must be a number in 0..1, got ${safeString(value)}`,
        );
      }
    }
    needs.push({ hunger, thirst, warmth, rest, health, social, safety, purpose, mood });
  }
  const skills = readSkillsSave(readStateField(state, 'skills'), genealogy.getVillagers().length);
  const blockedWaits = readBlockedWaits(readStateField(state, 'blockedWaits'), genealogy.getVillagers().length);
  const homes = readHomesSave(readStateField(state, 'homes'), genealogy.getVillagers().length);
  const constructionValue = readStateField(state, 'construction');
  const construction =
    constructionValue === undefined
      ? NO_CONSTRUCTION
      : readConstructionSave(constructionValue, genealogy.getVillagers().length, tents);
  const homeStocks = readHomeStocks(readStateField(state, 'homeStocks'));
  const coats = readCoats(readStateField(state, 'clothing'), genealogy.getVillagers().length);
  const deathsByCause = readDeathsThisYear(state, deathsThisYear);
  const live = readLiveSave(readStateField(state, 'live'), genealogy.getVillagers().length);
  // Restore in-progress pregnancies so a conception made before the save
  // still produces its birth on the same tick a continuous run would.
  // Validated before any mutation so a corrupt pregnancies payload leaves
  // the world untouched.
  const pregnanciesValue = readStateField(state, 'pregnancies');
  if (!Array.isArray(pregnanciesValue)) {
    throw new RangeError('settlement.setState: pregnancies must be an array');
  }
  if (pregnanciesValue.length !== genealogy.getVillagers().length) {
    throw new RangeError(
      `settlement.setState: pregnancies has ${pregnanciesValue.length} entries but the genealogy has ${genealogy.getVillagers().length} villagers`,
    );
  }
  const pregnancies: Array<{ dueTick: number | null }> = [];
  for (let i = 0; i < pregnanciesValue.length; i++) {
    const entry = pregnanciesValue[i];
    if (typeof entry !== 'object' || entry === null) {
      throw new RangeError(`settlement.setState: invalid pregnancies entry ${i}`);
    }
    const dueTick = readRecordField(entry, 'dueTick');
    if (
      dueTick !== null &&
      (typeof dueTick !== 'number' || !Number.isFinite(dueTick) || Math.floor(dueTick) !== dueTick || dueTick < 0)
    ) {
      throw new RangeError(`settlement.setState: invalid pregnancies entry ${i}`);
    }
    pregnancies.push({ dueTick: dueTick === null ? null : dueTick });
  }

  // Validate the rng streams before touching any sub-system: a corrupt
  // weatherRng (or rng) must reject the whole restore without leaving
  // disasters/economy/rng half-mutated. Reads and validation happen before
  // any mutation. validateState reads the hostile vector defensively and
  // reports RangeError, never a raw Error, and returns a fresh validated
  // vector so the caller never re-reads the hostile input.
  const rngState = Xoshiro128StarStar.validateState(
    readStateField(state, 'rng') as [number, number, number, number],
  );
  const weatherRngState = Xoshiro128StarStar.validateState(
    readStateField(state, 'weatherRng') as [number, number, number, number],
  );
  const lifecycleRngRaw = readStateField(state, 'lifecycleRng');
  const lifecycleRngState =
    lifecycleRngRaw === undefined
      ? null
      : Xoshiro128StarStar.validateState(lifecycleRngRaw as [number, number, number, number]);

  const economy = readEconomySave(readStateField(state, 'economy'));

  return {
    economy, ticks, population, wolfPop, food, farms, houses, birthsThisYear, deathsThisYear, deathsByCause,
    completedYears, lastHarvestYear, starvedSinceHarvest, bodyReserveDays, records,
    lastInfantDeathDay, constructionWeather, genealogy: genealogyValue as unknown[], needs, skills, blockedWaits,
    homes, homeStocks, coats, construction, pregnancies, live, rngState, weatherRngState, lifecycleRngState,
  };
}
