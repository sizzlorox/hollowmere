/**
 * Utility AI motive scorer for villager decision-making.
 *
 * Each "think" tick, the scorer ranks candidate goals (motives) from needs,
 * job duties, time of day, weather, family obligations and personality. The
 * highest-scoring motive becomes the active goal handed to the planner.
 *
 * Personal survival needs (hunger, warmth, thirst, rest at/below their critical
 * threshold) override work: a critical need receives a large survival boost that
 * outranks even a high-priority duty. This implements "personal survival
 * overrides work" from the design brief.
 *
 * All numbers are read from data/tuning.ts where they exist; scoring is a pure
 * function of the context and motive list, so identical inputs always produce
 * identical rankings (ties broken by motive id). No Math.random, no Date.now.
 */

import simData from '../../data/tuning.js';
import type { SimNeeds } from '../../data/sim.d.js';
import { dayHours } from './climate.js';

const critical = (simData.needs as unknown as SimNeeds).critical;

/** Large boost applied when a need is at or below its critical threshold. */
export const SURVIVAL_BOOST = 2.0;
/** Urgency weight for a need above its critical threshold (0..1 range). */
const URGENCY_FACTOR = 1.0;
/** Night boost for the rest motive. */
const NIGHT_BOOST = 1.5;
/** Base score of the night 'sleep' motive (systems/mind.ts): work scores at
 *  most 0.4 + 0.5 diligence at night; a need motive (base 0.5) under the
 *  threshold scores 0.5 + (1 - value) > 0.9. */
export const SLEEP_PRIORITY = 1.0;
/** Day boost for duty motives. */
const DAY_DUTY_BOOST = 0.5;
/** Cold-weather boost for the warmth motive, scaled by degrees below comfort. */
const COLD_WARMTH_BOOST = 1.0;
/** Comfort temperature above which warmth is not pressured by weather. */
const COMFORT_TEMPERATURE = 10;
/** Diligence strengthens duty motives. */
const DILIGENCE_DUTY_FACTOR = 0.5;

/** What the hour is for: work by daylight, the evening at home, sleep. */
export type DayPart = 'work' | 'evening' | 'night';

/** The part of day `dayOfYear` that minute `timeOfDay` falls in, by that day's
 *  own daylight (climate.ts dayHours). By night rest gets its boost and
 *  villagers sleep; duty gets its boost only in working hours. */
export function dayPart(dayOfYear: number, timeOfDay: number): DayPart {
  const { dawn, dusk, bedtime } = dayHours(dayOfYear);
  if (timeOfDay < dawn || timeOfDay >= bedtime) return 'night';
  return timeOfDay < dusk ? 'work' : 'evening';
}

export type TraitSet = {
  diligence: number;
  sociability: number;
  bravery: number;
  frugality: number;
};

export type MotiveType = 'survival' | 'personal' | 'duty' | 'social';

export interface Motive {
  readonly id: string;
  readonly type: MotiveType;
  readonly basePriority: number;
  /** The need this motive serves, if any (e.g. 'hunger', 'warmth', 'rest'). */
  readonly need?: string;
  readonly facts: Record<string, unknown>;
  /** True when this motive no longer needs pursuit. */
  readonly isSatisfied: (ctx: ScoreContext) => boolean;
}

export interface ScoreContext {
  readonly needs: Record<string, number>; // 0..1 per need
  readonly traits: TraitSet;
  readonly timeOfDay: number; // minutes since midnight, 0..1439
  readonly dayOfYear: number; // 0..359, sets the hours of daylight
  readonly season: number; // 0=Spring..3=Winter
  readonly temperature: number; // degrees C
  readonly weather: string; // 'clear' | 'rain' | 'snow' | 'storm'
  readonly jobDuty: string | null;
  readonly familyObligations: readonly string[];
  readonly knownFacts: Record<string, unknown>;
}

export interface ScoredMotive {
  readonly motive: Motive;
  readonly score: number;
  readonly reasons: readonly string[];
}

/** Score a single motive. Pure function of (context, motive). */
function scoreOne(ctx: ScoreContext, motive: Motive): ScoredMotive {
  const reasons: string[] = [];
  let score = motive.basePriority;

  // --- Need-driven urgency (the core of utility AI) ---
  if (motive.need) {
    const value = ctx.needs[motive.need] ?? 1;
    const crit = critical[motive.need as keyof typeof critical];
    const threshold = typeof crit === 'number' ? crit : 0.1;

    if (value <= threshold) {
      // Survival override: a critical need outranks work regardless of base
      // priority, so personal survival always comes first.
      score += SURVIVAL_BOOST;
      reasons.push(`critical ${motive.need} (${value.toFixed(2)} <= ${threshold.toFixed(2)})`);
    } else {
      const urgency = (1 - value) * URGENCY_FACTOR;
      score += urgency;
      if (urgency > 0) {
        reasons.push(`${motive.need} urgency ${urgency.toFixed(2)}`);
      }
    }
  }

  // --- Time of day ---
  const part = dayPart(ctx.dayOfYear, ctx.timeOfDay);
  if (motive.need === 'rest' && part === 'night') {
    score += NIGHT_BOOST;
    reasons.push('night');
  }
  if (motive.type === 'duty' && part === 'work') {
    score += DAY_DUTY_BOOST;
    reasons.push('day duty');
  }

  // --- Weather / temperature ---
  if (motive.need === 'warmth' && ctx.temperature < COMFORT_TEMPERATURE) {
    score += COLD_WARMTH_BOOST * ((COMFORT_TEMPERATURE - ctx.temperature) / COMFORT_TEMPERATURE);
    reasons.push('cold');
  }
  if (ctx.weather === 'storm' && (motive.need === 'warmth' || motive.need === 'rest')) {
    score += 0.5;
    reasons.push('storm');
  }

  // --- Personality ---
  if (motive.type === 'duty') {
    score += ctx.traits.diligence * DILIGENCE_DUTY_FACTOR;
    reasons.push('diligence');
  }
  if (motive.type === 'social' && ctx.needs.social < 0.5) {
    score += (0.5 - ctx.needs.social) * URGENCY_FACTOR;
    reasons.push('social need');
  }

  // --- Job duty / family obligations (knowledge-limited; see mind.ts) ---
  if (motive.type === 'duty' && ctx.jobDuty !== null) {
    score += 0.25;
    reasons.push('job duty');
  }
  if (ctx.familyObligations.length > 0 && motive.type === 'social') {
    score += 0.25;
    reasons.push('family obligation');
  }

  return { motive, score, reasons };
}

/** What the night 'sleep' motive (systems/mind.ts) scores while it serves
 *  `need`, which stands at `level`; `temperature` and `weather` count too. */
export function sleepScore(
  need: 'rest' | 'warmth',
  level: number,
  temperature = COMFORT_TEMPERATURE,
  weather = 'clear',
): number {
  return scoreOne(
    {
      needs: { [need]: level },
      traits: { diligence: 0, sociability: 0, bravery: 0, frugality: 0 },
      timeOfDay: 0,
      dayOfYear: 0,
      season: 0,
      temperature,
      weather,
      jobDuty: null,
      familyObligations: [],
      knownFacts: {},
    },
    { id: 'sleep', type: 'personal', basePriority: SLEEP_PRIORITY, need, facts: {}, isSatisfied: () => false },
  ).score;
}

/**
 * Score every motive and return them ranked highest first. Ties are broken by
 * motive id (ascending) for determinism.
 */
export function scoreMotives(ctx: ScoreContext, motives: readonly Motive[]): ScoredMotive[] {
  const scored = motives.map((m) => scoreOne(ctx, m));
  return scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.motive.id < b.motive.id ? -1 : a.motive.id > b.motive.id ? 1 : 0;
  });
}

/**
 * Pick the single highest-scoring motive, or null when there are no motives.
 */
export function pickMotive(ctx: ScoreContext, motives: readonly Motive[]): Motive | null {
  const ranked = scoreMotives(ctx, motives);
  return ranked.length > 0 ? ranked[0].motive : null;
}
