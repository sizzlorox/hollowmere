/**
 * Villager mood, 0..1: how well their felt needs are met, moved by what has
 * happened around them lately. BRIEF: mood comes from recent events (deaths,
 * births, ...); isolation lowers it; grief is personal and lasting.
 *
 * - needsMood: the mean of the seven felt needs (hunger, thirst, warmth,
 *   rest, social, safety, purpose).
 * - lifeEventMood: grief and joy read from the genealogy. Every death dims
 *   the whole town for a while and a relative (spouse, parent, child,
 *   sibling) far longer; every birth lifts the town a little and the
 *   parents and grandparents more. Each effect fades linearly over its window.
 * - situationMood: the villager's own lot (home and who shares it, spouse at
 *   home, children, kin, skill at their job, food variety). A housed town
 *   keeps one routine, so its felt needs are alike; this is what tells one
 *   villager's mood from another's (mood-situation.ts reads it from the world).
 * - villagerMood: needs + life events (+ situation, added by the caller) +
 *   any recorded mood events (festivals, gatherings; skills-social
 *   moodScore, 0.5 = none), clamped to 0..1.
 *
 * Pure functions of saved state (needs and genealogy birth/death ticks), so a
 * loaded game has exactly the mood a continuous run has. Tuning: data/sim.json
 * `mood`.
 */
import simData from '../../data/sim.json';
import type { SimMood } from '../../data/sim.d.js';
import { TICKS_PER_DAY } from './config.js';
import type { Needs } from './needs.js';
import type { VillagerRecord } from './genealogy.js';

const tuning: SimMood = simData.mood;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Mean of the seven felt needs, 0..1. */
export function needsMood(needs: Needs): number {
  return (needs.hunger + needs.thirst + needs.warmth + needs.rest + needs.social + needs.safety + needs.purpose) / 7;
}

/** Remaining weight (1 → 0) of an effect `ageDays` old with a `days` window. */
function fade(ageDays: number, days: number): number {
  return ageDays < 0 || ageDays >= days ? 0 : 1 - ageDays / days;
}

type Rec = Pick<VillagerRecord, 'id' | 'mother' | 'father' | 'spouse' | 'children' | 'dead' | 'bornTick' | 'deathTick'>;

/** Everyone a death touches personally: spouse, parents, children, siblings. */
function relativesOf(r: Rec, records: ReadonlyArray<Rec>): number[] {
  const out = new Set<number>(r.children);
  for (const p of [r.mother, r.father]) {
    if (p === null) continue;
    out.add(p);
    for (const sib of records[p]?.children ?? []) out.add(sib);
  }
  if (r.spouse !== null) out.add(r.spouse);
  out.delete(r.id);
  return [...out];
}

/** Parents and grandparents of a newborn. */
function eldersOf(r: Rec, records: ReadonlyArray<Rec>): number[] {
  const out: number[] = [];
  for (const p of [r.mother, r.father]) {
    if (p === null) continue;
    out.push(p);
    const parent = records[p];
    if (parent?.mother != null) out.push(parent.mother);
    if (parent?.father != null) out.push(parent.father);
  }
  return out;
}

/**
 * Mood offset (about -0.6..+0.35) per genealogy id from deaths and births
 * up to `nowTick`; 0 for the dead and for anyone nothing happened to.
 * Founders (no mother) are not births.
 */
export function lifeEventMood(records: ReadonlyArray<Rec>, nowTick: number): Float64Array {
  const grief = new Float64Array(records.length);
  const joy = new Float64Array(records.length);
  let townGrief = 0;
  let townJoy = 0;
  for (const r of records) {
    if (r.dead && r.deathTick != null) {
      const age = (nowTick - r.deathTick) / TICKS_PER_DAY;
      townGrief += tuning.townGriefPerDeath * fade(age, tuning.townGriefDays);
      const w = tuning.familyGrief * fade(age, tuning.familyGriefDays);
      if (w > 0) for (const k of relativesOf(r, records)) if (k < grief.length) grief[k] = Math.max(grief[k], w);
    }
    if (r.mother !== null) {
      const age = (nowTick - r.bornTick) / TICKS_PER_DAY;
      townJoy += tuning.townJoyPerBirth * fade(age, tuning.townJoyDays);
      const w = tuning.familyJoy * fade(age, tuning.familyJoyDays);
      if (w > 0) for (const k of eldersOf(r, records)) if (k < joy.length) joy[k] = Math.max(joy[k], w);
    }
  }
  const town = Math.min(townJoy, tuning.townJoyMax) - Math.min(townGrief, tuning.townGriefMax);
  const out = new Float64Array(records.length);
  for (let i = 0; i < records.length; i++) {
    if (!records[i].dead) out[i] = town + joy[i] - grief[i];
  }
  return out;
}

/** A villager's own lot: what sets their mood apart from a neighbour's who
 *  eats, sleeps and works on the same town routine. */
export interface Situation {
  /** 'tent', 'unfinished' (a house still being built), a housing building
   *  type id, or null when homeless. */
  readonly home: string | null;
  /** Housemates who are not kin. */
  readonly strangers: number;
  /** A living spouse under the same roof (one housed elsewhere does not count). */
  readonly spouse: boolean;
  /** Living children. */
  readonly children: number;
  /** Living spouse, parents, children and siblings. */
  readonly kin: number;
  /** Skill (0..1) at the job they hold, null without one. */
  readonly jobSkill: number | null;
  /** Kinds of food in the town's store. */
  readonly foodVariety: number;
}

/** Steady mood offset (about -0.5..+0.1) for a villager's `Situation`. A
 *  plain wooden house sits below the best of lives, so needs that are all
 *  met still leave room to tell villagers apart: a better home of their own,
 *  a family, skill at their trade and a varied table lift mood; a tent, no
 *  home, strangers under the roof, no kin left, a trade they fumble at and a
 *  bare diet lower it. Tuning: data/sim.json mood.situation. */
export function situationMood(s: Situation): number {
  const t = tuning.situation;
  const home =
    (s.home === null ? t.home.none : ((t.home as Record<string, number>)[s.home] ?? 0)) +
    Math.min(s.strangers, t.strangersMax) * t.perStranger;
  const family =
    (s.spouse ? t.spouse : 0) + Math.min(t.childrenMax, s.children * t.perChild) + (s.kin === 0 ? t.noKin : 0);
  const work = s.jobSkill === null ? 0 : (clamp01(s.jobSkill) - 0.5) * t.jobSkill;
  const food = (Math.min(s.foodVariety, t.foodVarietyMax) - t.foodVarietyNeutral) * t.foodVarietyPerKind;
  return home + family + work + food;
}

/** Per genealogy id: living spouse, living children and the ids of living
 *  kin (spouse, parents, children, siblings). Nobody for the dead. */
export function familyOf(
  records: ReadonlyArray<Rec>,
): Array<{ spouse: boolean; children: number; kin: number[] }> {
  const alive = (id: number | null): boolean => id !== null && records[id] !== undefined && !records[id].dead;
  return records.map((r) => {
    if (r.dead) return { spouse: false, children: 0, kin: [] };
    return {
      spouse: alive(r.spouse),
      children: r.children.filter(alive).length,
      kin: relativesOf(r, records).filter(alive),
    };
  });
}

/** A villager's mood: needs, moved by life events and recorded mood events
 *  (`eventScore` from skills-social moodScore, 0.5 = no events). */
export function villagerMood(needs: Needs, lifeEvents: number, eventScore = 0.5): number {
  return clamp01(needsMood(needs) + lifeEvents + (eventScore - 0.5));
}
