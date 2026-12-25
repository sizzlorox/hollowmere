/**
 * Villager needs engine.
 *
 * Each need is a 0..1 value that decays toward 0 at a data-driven rate and is
 * restored when the corresponding input is met. Unmet needs (at or below their
 * critical threshold) deal damage to health. A villager dies when hunger,
 * warmth, thirst or health reaches 0, or at old age.
 *
 * Everything is deterministic for a given input sequence: no Math.random, no
 * Date.now, no iteration-order dependence. Values are clamped after each tick
 * so floating-point noise cannot create a false "alive at 0" or "dead at 0".
 */

import simData from '../../data/sim.json';
import { TICKS_PER_DAY } from './config.js';
import type { SimNeeds } from '../../data/sim.d.js';

const tuning = simData.needs as unknown as SimNeeds;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

export type DeathCause =
  | 'starvation'
  | 'cold'
  | 'thirst'
  | 'health'
  | 'oldAge'
  | 'infant'
  | 'fire'
  | 'disease'
  | 'famine'
  | 'storm'
  | 'flood'
  | 'wolf'
  | 'blight'
  | 'livestock'
  | 'accident'
  | 'other';

export interface Needs {
  hunger: number;
  thirst: number;
  warmth: number;
  rest: number;
  health: number;
  social: number;
  safety: number;
  purpose: number;
  mood: number;
}

/** Needs that have per-stat tuning (decay + critical). Excludes `health`. */
type NeedStat = Extract<
  keyof Needs,
  keyof SimNeeds['critical'] & keyof SimNeeds['decayPerDay']
>;

export interface NeedsInputs {
  temperature: number; // outdoor temperature, degrees C
  sheltered: boolean; // currently under a roof
  homeFirewood: boolean; // home hearth has firewood
  clothingCondition: number; // 0..1, worn clothing quality
  ate: boolean;
  drank: boolean;
  slept: boolean;
  socialized: boolean;
  feltSafe: boolean;
  feltPurposeful: boolean;
  ageYears: number;
}

export interface NeedsTuning extends SimNeeds {}

export function getNeedsTuning(): NeedsTuning {
  return tuning;
}

/** True during the hour that starts at one of `hours` (0..23), for the
 *  minute of the day `timeOfDay` (0..1439). */
export function inHour(timeOfDay: number, hours: readonly number[]): boolean {
  return hours.includes(Math.floor(timeOfDay / 60));
}

/** A villager eats at meals (data/sim.json needs.mealHours), not every minute:
 *  hunger falls between meals and most of all overnight. */
export const isMealtime = (timeOfDay: number): boolean => inHour(timeOfDay, tuning.mealHours);

/** Water is brought at meals and work breaks (needs.drinkHours) to whoever
 *  cannot walk to it; the rest drink at a well or a bank (systems/well.ts). */
export const isDrinkTime = (timeOfDay: number): boolean => inHour(timeOfDay, tuning.drinkHours);

/**
 * Starvation deaths on a day the food pool could not feed everyone.
 * `unfedPersonDays` people went without food today; an unfed villager survives
 * `survivalDays` on average (they forage, eat the seed corn, the weakest go
 * first), so `unfed / survivalDays` die today. The fractional part becomes one
 * more death when `roll` (uniform in [0, 1)) falls below it. A month of hunger
 * thins a town; only a long one empties it.
 */
export function starvationDeathsToday(unfedPersonDays: number, survivalDays: number, roll: number): number {
  if (!(unfedPersonDays > 0) || !(survivalDays > 0)) return 0;
  const expected = unfedPersonDays / survivalDays;
  const whole = Math.floor(expected);
  return Math.min(Math.ceil(unfedPersonDays), whole + (roll < expected - whole ? 1 : 0));
}

/**
 * Share of a full day's food the town eats today: all of it while the store
 * covers full meals until the harvest, otherwise the store spread evenly over
 * the `daysToHarvest` days left. A town that saw a lean year coming rationed
 * its grain; it did not eat full meals until the granary was bare.
 */
export function rationShare(foodKg: number, needKgPerDay: number, daysToHarvest: number): number {
  if (!(needKgPerDay > 0)) return 1;
  if (!(foodKg > 0)) return 0;
  return Math.min(1, foodKg / (needKgPerDay * Math.max(1, daysToHarvest)));
}

/** What the town eats today, and from which store. */
export interface DayOfEating {
  /** Share of full meals eaten (rationShare over both stores). */
  ration: number;
  /** Kilograms taken from the settlement food pool. */
  fromPoolKg: number;
  /** Kilograms taken from the granary (the economy's grain, flour, bread...). */
  fromGranaryKg: number;
}

/**
 * The day's meals from the food pool and, once it is bare, the granary. The
 * ration is set by both together: a town with an empty pool and a full
 * granary eats full meals, and a thin granary is stretched to the harvest
 * like a thin pool (manual:a7c2853c: towns starved beside a full granary).
 */
export function eatFromStores(
  poolKg: number,
  granaryKg: number,
  needKgPerDay: number,
  daysToHarvest: number,
): DayOfEating {
  const pool = Number.isFinite(poolKg) ? Math.max(0, poolKg) : 0;
  const granary = Number.isFinite(granaryKg) ? Math.max(0, granaryKg) : 0;
  const ration = rationShare(pool + granary, needKgPerDay, daysToHarvest);
  const eaten = needKgPerDay > 0 ? needKgPerDay * ration : 0;
  const fromPoolKg = Math.min(pool, eaten);
  return { ration, fromPoolKg, fromGranaryKg: Math.min(granary, eaten - fromPoolKg) };
}

/**
 * How short of full meals the town eats today (0 fed, 1 nothing): one minus
 * its rationShare. A rationing town is malnourished long before its store is
 * empty, and malnutrition is what makes disease worse in a famine.
 */
export function malnutritionShare(foodKg: number, needKgPerDay: number, daysToHarvest: number): number {
  return 1 - rationShare(foodKg, needKgPerDay, daysToHarvest);
}

/**
 * Person-days that count as unfed (for starvationDeathsToday) when `population`
 * eats `ration` of a full share. People live through months at half rations
 * (the 1944 Minnesota experiment: about 55 % for 6 months, no deaths), so at
 * `safeShare` or more nobody starves; below it the hazard rises linearly to an
 * empty store's, where everyone is unfed.
 */
export function starvingPersonDays(population: number, ration: number, safeShare: number): number {
  if (!(population > 0) || ration >= safeShare) return 0;
  return population * (1 - Math.max(0, ration) / safeShare);
}

/**
 * The town's body reserve, in days of full meals, after a day at `ration`.
 * Every day short of full meals spends the shortfall (a day at 60 % spends
 * 0.4); a day of full meals refills `capacityDays / refillDays`. The capacity
 * is starvationGraceDays, what an unfed villager lives on: the Minnesota men
 * spent about that at 55 % over 24 weeks and were at the end of it.
 */
export function nextBodyReserve(reserveDays: number, ration: number, capacityDays: number, refillDays: number): number {
  if (!(capacityDays > 0)) throw new RangeError(`body reserve: capacity must be positive, got ${capacityDays}`);
  const change = ration >= 1 ? capacityDays / Math.max(1, refillDays) : -(1 - Math.max(0, ration));
  return Math.min(capacityDays, Math.max(0, reserveDays + change));
}

/**
 * Share of full meals at or above which nobody starves today: `safeShare`
 * while the body has a reserve to burn, `spentShare` once it is spent (a
 * wasted body burns less, but still works the fields). Half rations carry a
 * town through a lean season, not through a spell of failed years: a famished
 * remnant whose own failed harvest gives it 60 % of its meals keeps dying
 * until a good year comes. A missing `spentShare` reads as full meals.
 */
export function famineSafeShare(safeShare: number, reserveDays: number, capacityDays: number, spentShare: number): number {
  if (!(capacityDays > 0)) throw new RangeError(`body reserve: capacity must be positive, got ${capacityDays}`);
  if (reserveDays > 0) return safeShare;
  return Number.isFinite(spentShare) ? Math.min(1, Math.max(safeShare, spentShare)) : 1;
}

/** How the harvest depends on who is left to bring it in (data/sim.json settlement.harvestLabour). */
export interface HarvestLabourTuning {
  /** Adult hands it takes to bring in one field. */
  workersPerField: number;
  /** A child's hands, as a share of an adult's. */
  childWorkShare: number;
  /** An elder's hands, as a share of an adult's. */
  elderWorkShare: number;
  /** A starving hand's work during a famine, as a share of a fed one's. */
  famineWorkShare: number;
  /** Adult hands the town's daily chores (water, firewood, cooking, the sick)
   *  take, whatever its size, before anyone goes to the fields. */
  choreHands: number;
}

export type LifeStageCounts = Record<'infant' | 'child' | 'adult' | 'elder', number>;

/**
 * Hands the town can put in the fields at harvest: adults whole, children and
 * elders by their share, infants not at all. In a famine the hungry work at
 * `famineWorkShare`. This is the worker-shortage spiral: a famine that kills
 * people and weakens the rest brings in a smaller next harvest.
 *
 * The town's chores take `choreHands` first, however few are left. A town of
 * a hundred never notices; a famished remnant of two or three has almost
 * nothing left for the fields (an Allee effect), so a failed spell that
 * brings a town that low can finish it.
 */
export function harvestHands(stages: LifeStageCounts, famine: boolean, t: HarvestLabourTuning): number {
  const hands = stages.adult + stages.child * t.childWorkShare + stages.elder * t.elderWorkShare;
  return Math.max(0, (famine ? hands * t.famineWorkShare : hands) - Math.max(0, t.choreHands));
}

/** Fields brought in: every field when hands suffice, otherwise only what the hands can work. */
export function fieldsBroughtIn(fields: number, hands: number, workersPerField: number): number {
  if (!(workersPerField > 0)) {
    throw new RangeError(`harvest: workersPerField must be positive, got ${workersPerField}`);
  }
  return Math.min(Math.max(0, fields), Math.max(0, hands) / workersPerField);
}

/** A year's harvest for a town with fields to spare, against what the town eats. */
export interface HarvestShareInputs {
  stages: LifeStageCounts;
  famine: boolean;
  /** The season's harvest factor (Disasters.harvest): ~1 normal, 0.1-0.5 failed. */
  harvestFactor: number;
  /** Food one fully worked field brings in at a normal harvest (settlement.farmYieldPerYear). */
  yieldPerFieldKg: number;
  /** Food one villager eats in a year at full meals. */
  foodPerPersonPerYearKg: number;
}

/**
 * Share of a year's full meals the town's own hands bring in when fields are
 * not short (harvestHands at workersPerField, times the field yield and the
 * season). Past the few hands the chores take, it depends on the town's
 * make-up and whether it is starving, hardly on its size; a remnant of a
 * handful gets much less. This is what lets a town die out: when a famished
 * town's share in a failed year is below the ration safe share, hunger keeps
 * thinning it for as long as the spell of failed years lasts, and the fewer
 * left bring in proportionally less. A store or a good year saves it, or not.
 */
export function harvestShareOfNeed(i: HarvestShareInputs, labour: HarvestLabourTuning): number {
  const people = i.stages.infant + i.stages.child + i.stages.adult + i.stages.elder;
  if (!(people > 0) || !(i.foodPerPersonPerYearKg > 0)) return 0;
  const fields = fieldsBroughtIn(Infinity, harvestHands(i.stages, i.famine, labour), labour.workersPerField);
  return (fields * i.yieldPerFieldKg * Math.max(0, i.harvestFactor)) / (people * i.foodPerPersonPerYearKg);
}

export function createNeeds(): Needs {
  return {
    hunger: 1,
    thirst: 1,
    warmth: 1,
    rest: 1,
    health: 1,
    social: 1,
    safety: 1,
    purpose: 1,
    mood: 1,
  };
}

const critical = (need: NeedStat): number => tuning.critical[need];
const decay = (need: NeedStat): number => tuning.decayPerDay[need];

// Read once: applyNeeds runs for every villager every game minute.
const DAY = TICKS_PER_DAY;
const DECAY_HUNGER = decay('hunger');
const DECAY_THIRST = decay('thirst');
const DECAY_REST = decay('rest');
const DECAY_SOCIAL = decay('social');
const DECAY_SAFETY = decay('safety');
const DECAY_PURPOSE = decay('purpose');
const CRITICAL_HUNGER = critical('hunger');
const CRITICAL_THIRST = critical('thirst');
const CRITICAL_WARMTH = critical('warmth');
const CRITICAL_REST = critical('rest');

/** Result of one needs update. */
export interface NeedsUpdate {
  readonly dead: boolean;
  readonly cause: DeathCause | null;
}
/** One record for every villager who lives through the minute. */
const ALIVE: NeedsUpdate = Object.freeze({ dead: false, cause: null });

export class NeedsEngine {
  /** Advance one villager's needs by `dtTicks` game minutes. */
  update(needs: Needs, inputs: NeedsInputs, dtTicks: number): NeedsUpdate {
    if (
      typeof dtTicks !== 'number' ||
      !Number.isFinite(dtTicks) ||
      dtTicks < 0
    ) {
      throw new RangeError(
        `needs: dtTicks must be a finite non-negative number, got ${dtTicks}`,
      );
    }
    const fraction = dtTicks / DAY; // days elapsed in this call
    this.applyNeeds(needs, inputs, fraction);
    const cause = this.applyDeath(needs, inputs);
    return cause === null ? ALIVE : { dead: true, cause };
  }

  private applyNeeds(needs: Needs, inputs: NeedsInputs, fraction: number): void {
    // --- Hunger ---
    if (inputs.ate) {
      needs.hunger = clamp(needs.hunger + tuning.hungerRestorePerDay * fraction);
    } else {
      needs.hunger = clamp(needs.hunger - DECAY_HUNGER * fraction);
    }

    // --- Thirst ---
    if (inputs.drank) {
      needs.thirst = clamp(needs.thirst + tuning.thirstRestorePerDay * fraction);
    } else {
      needs.thirst = clamp(needs.thirst - DECAY_THIRST * fraction);
    }

    // --- Warmth (temperature, shelter, firewood, clothing) ---
    let effectiveTemperature = inputs.temperature;
    if (inputs.sheltered) {
      effectiveTemperature += tuning.warmth.shelterBonusTemperature;
    }
    if (inputs.homeFirewood) {
      effectiveTemperature += tuning.warmth.firewoodBonusTemperature;
    }
    // A coat half worn still does most of its work (square root): one fit to
    // wear lasts a winter workday, no coat at all does not.
    const clothingProtection =
      Math.sqrt(inputs.clothingCondition) * tuning.warmth.clothingProtection; // 0..clothingProtection
    if (effectiveTemperature >= tuning.warmth.comfortTemperature) {
      // A fire warms a chilled villager through in hours, mild air in days.
      const recovery = inputs.homeFirewood ? tuning.warmth.hearthRecoveryPerDay : tuning.warmth.recoveryPerDay;
      needs.warmth = clamp(needs.warmth + recovery * fraction);
    } else {
      const coldDegrees = tuning.warmth.comfortTemperature - effectiveTemperature;
      const coldDecay =
        tuning.warmth.coldDecayPerDegreePerDay *
        coldDegrees *
        (1 - clothingProtection) *
        fraction;
      needs.warmth = clamp(needs.warmth - coldDecay);
    }

    // --- Rest ---
    if (inputs.slept) {
      needs.rest = clamp(needs.rest + tuning.restRestorePerDay * fraction);
    } else {
      needs.rest = clamp(needs.rest - DECAY_REST * fraction);
    }

    // --- Social ---
    if (inputs.socialized) {
      needs.social = clamp(needs.social + tuning.socialRestorePerDay * fraction);
    } else {
      needs.social = clamp(needs.social - DECAY_SOCIAL * fraction);
    }

    // --- Safety ---
    if (inputs.feltSafe) {
      needs.safety = clamp(needs.safety + DECAY_SAFETY * fraction);
    } else {
      needs.safety = clamp(needs.safety - DECAY_SAFETY * fraction);
    }

    // --- Purpose ---
    if (inputs.feltPurposeful) {
      needs.purpose = clamp(needs.purpose + DECAY_PURPOSE * fraction);
    } else {
      needs.purpose = clamp(needs.purpose - DECAY_PURPOSE * fraction);
    }

    // --- Mood (aggregates the other needs, slowly) ---
    const averageNeed =
      (needs.hunger + needs.thirst + needs.warmth + needs.rest +
        needs.social + needs.safety + needs.purpose) /
      7;
    needs.mood = clamp(needs.mood + (averageNeed - needs.mood) * 0.5 * fraction);

    // --- Health: unmet bodily needs deal damage ---
    // Social, safety and purpose act through mood (work speed, fertility,
    // leaving; BRIEF "Purpose and mood"), not through the body: an idle,
    // lonely villager is unhappy, not wounded.
    const anyUnmet =
      needs.hunger < CRITICAL_HUNGER ||
      needs.thirst < CRITICAL_THIRST ||
      needs.warmth < CRITICAL_WARMTH ||
      needs.rest < CRITICAL_REST;
    if (anyUnmet) {
      needs.health = clamp(needs.health - tuning.healthDamagePerDay * fraction);
    } else {
      needs.health = clamp(needs.health + tuning.healthDamagePerDay * 0.25 * fraction);
    }
  }

  private applyDeath(needs: Needs, inputs: NeedsInputs): DeathCause | null {
    if (needs.hunger <= 0) return 'starvation';
    if (needs.warmth <= 0) return 'cold';
    if (needs.thirst <= 0) return 'thirst';
    if (needs.health <= 0) return 'health';
    if (inputs.ageYears >= tuning.death.maxAgeYears) return 'oldAge';
    return null;
  }
}
