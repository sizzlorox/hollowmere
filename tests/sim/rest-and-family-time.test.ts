/**
 * Rest and company keep the hours of daylight. Both once ran 18:00-06:00 on
 * every day of the year while work ran dawn to dusk: at midsummer people still
 * out at work until 21:00 grew rested from 18:00, and at midwinter people in
 * bed until 08:30 grew tired from 06:00.
 *
 * Seed 42, every minute of a midsummer and a midwinter day.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { fastForward, init, tick, triggerDisaster } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { dayHours } from '../../src/sim/climate.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { LONELY_BELOW } from '../../src/sim/jobs.js';
import { lonelyVillagers } from '../../src/sim/systems/jobs.js';
import { NEED_SATISFIED } from '../../src/sim/mind-tables.js';
import { Position } from '../../src/sim/position.js';
import { dayPart } from '../../src/sim/scorer.js';
import type { Town } from '../../src/sim/town.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';

interface Minute {
  timeOfDay: number;
  id: number;
  asleep: boolean;
  /** Shares a home with someone. */
  family: boolean;
  rest: number;
  restChange: number;
  social: number;
  socialChange: number;
}

/** What each minute of `day` did to everyone who lived through it. */
function watch(day: number): Minute[] {
  fastForward(day * TICKS_PER_DAY - 1);
  const s = ww.settlement!;
  const { world } = s.agentView();
  // Neither full nor empty, so a day's gain or loss of company shows.
  for (const [, , needs] of world.query(Villager, NeedsComponent)) needs.social = 0.6;
  const seen: Minute[] = [];
  for (let i = 0; i < TICKS_PER_DAY; i++) {
    const before = s
      .getVillagers()
      .filter((v) => !v.dead)
      .map((v) => {
        const { home } = world.getComponent(v.entity, Villager)!;
        const { rest, social } = world.getComponent(v.entity, NeedsComponent)!;
        return { id: v.entity, asleep: v.asleep, home, rest, social };
      });
    tick();
    const timeOfDay = s.getState().timeOfDay as number;
    for (const { id, asleep, home, rest, social } of before) {
      const after = world.getComponent(id, NeedsComponent);
      if (!after || world.getComponent(id, Villager)!.dead) continue;
      seen.push({
        timeOfDay,
        id,
        asleep,
        rest,
        social,
        family: home !== null && before.filter((other) => other.home === home).length > 1,
        restChange: after.rest - rest,
        socialChange: after.social - social,
      });
    }
  }
  return seen;
}

describe.each([
  ['midsummer', 90],
  ['midwinter', 270],
])('a %s day (seed 42)', (_name, day) => {
  const { dawn, dusk, bedtime } = dayHours(day);
  let minutes: Minute[] = [];

  beforeAll(() => {
    init(42);
    minutes = watch(day);
  }, 240_000);

  /** The minutes that break a rule, few enough to read. */
  const wrong = (rule: (m: Minute) => boolean): Minute[] => minutes.filter((m) => !rule(m)).slice(0, 5);

  it('has people awake and asleep to look at', () => {
    const asleep = minutes.filter((m) => m.asleep).length / minutes.length;
    expect(asleep).toBeGreaterThan(0.15);
    expect(asleep).toBeLessThan(0.65);
  });

  it('rest grows while a villager sleeps, and only then', () => {
    const restored = (m: Minute): boolean => m.restChange > 0 || m.rest === 1;
    const tired = (m: Minute): boolean => m.restChange < 0 || m.rest === 0;
    // In the minute of first light the sleepers get up: neither one nor the other.
    expect(wrong((m) => m.timeOfDay === dawn || (m.asleep ? restored(m) : tired(m)))).toEqual([]);
  });

  it('families have each other from dusk until dawn, and not in working hours', () => {
    const home = (m: Minute): boolean => m.timeOfDay >= dusk || m.timeOfDay < dawn;
    expect(minutes.some((m) => m.family && m.timeOfDay >= dusk && m.timeOfDay < bedtime)).toBe(true);
    expect(
      wrong((m) => (m.family && home(m) ? m.socialChange > 0 || m.social === 1 : m.socialChange < 0 || m.social === 0)),
    ).toEqual([]);
  });

  it('the hours at home make up for the day apart: no family drifts into loneliness', () => {
    // Those who shared a home all day, not the ones who moved in during it.
    const days = [...new Set(minutes.map((m) => m.id))].map((id) => minutes.filter((m) => m.id === id && m.family));
    const change = days
      .filter((day) => day.length === TICKS_PER_DAY)
      .map((day) => day.reduce((sum, m) => sum + m.socialChange, 0));
    expect(change.length).toBeGreaterThan(4);
    expect(Math.min(...change)).toBeGreaterThan(0);
  });

  it('a night in bed makes up for the day: nobody starts it worn out', () => {
    const up = minutes.filter((m) => m.timeOfDay === dawn);
    expect(up.length).toBeGreaterThan(8);
    expect(up.filter((m) => m.rest < 0.8)).toEqual([]);
  });
});

describe('a midsummer cold snap (seed 42)', () => {
  let [living, rest, health, warmth] = [0, 1, 1, 1];
  /** Minutes of the snap's nights each villager slept, and the minutes there were. */
  const slept = new Map<number, number>();
  /** Minutes of them each was at home: not on the way to the well or back. */
  const atHome = new Map<number, number>();
  let nightMinutes = 0;

  beforeAll(() => {
    init(42);
    fastForward(90 * TICKS_PER_DAY);
    const town = ww.settlement!;
    const { world } = town.agentView();
    triggerDisaster('cold');
    living = town.getVillagers().filter((v) => !v.dead).length;
    for (let i = 0; i < 6 * TICKS_PER_DAY; i++) {
      tick();
      for (const [, v, needs] of world.query(Villager, NeedsComponent)) {
        if (v.dead) continue;
        rest = Math.min(rest, needs.rest);
        health = Math.min(health, needs.health);
        warmth = Math.min(warmth, needs.warmth);
      }
      const { tickCount, timeOfDay } = town.getState();
      if (
        town.coldSnapC() === null ||
        dayPart(Math.floor(tickCount / TICKS_PER_DAY) % 360, timeOfDay as number) !== 'night'
      )
        continue;
      nightMinutes++;
      for (const [entity, v, at] of world.query(Villager, Position))
        if (!v.dead && at.x === v.homeTile[0] && at.y === v.homeTile[1])
          atHome.set(entity, (atHome.get(entity) ?? 0) + 1);
      for (const v of town.getVillagers()) if (!v.dead && v.asleep) slept.set(v.entity, (slept.get(v.entity) ?? 0) + 1);
    }
  }, 240_000);

  it('nobody comes near being worn out, though they are chilled', () => {
    expect(warmth).toBeLessThan(NEED_SATISFIED);
    expect(rest).toBeGreaterThanOrEqual(0.5);
    expect(health).toBeGreaterThan(0.9);
  });

  it('they sleep the cold nights through beside the fire they would sit up at', () => {
    expect(nightMinutes).toBeGreaterThan(12 * 60);
    expect(slept.size).toBe(living);
    for (const [entity, minutes] of slept) {
      expect(atHome.get(entity), `villager ${entity} at home`).toBeGreaterThan(nightMinutes * 0.9);
      expect(minutes, `villager ${entity} asleep`).toBeGreaterThan(atHome.get(entity)! * 0.8);
    }
  });

  it('a town with wood on the fire and coats on its back lives through it', () => {
    expect(living).toBeGreaterThan(8);
    expect(ww.settlement!.getState().population).toBeGreaterThanOrEqual(living);
  });
});

describe('a villager who is gravely ill (seed 42, midsummer)', () => {
  it('sleeps before it is worn out, and gets well', () => {
    init(42);
    fastForward(90 * TICKS_PER_DAY);
    const { world } = ww.settlement!.agentView();
    const [ill, , needs] = [...world.query(Villager, NeedsComponent)].find(
      ([, v]) => !v.dead && v.ageYears > 16 && v.ageYears < 40,
    )!;
    needs.health = 0.15;
    let [slept, lowest] = [0, 1];
    for (let i = 0; i < 6 * TICKS_PER_DAY; i++) {
      tick();
      lowest = Math.min(lowest, needs.rest);
      if (ww.settlement!.getVillagers().find((v) => v.entity === ill)!.asleep) slept++;
    }
    expect(slept).toBeGreaterThan(12 * 60);
    expect(lowest).toBeGreaterThan(simData.needs.critical.rest);
    expect(needs.health).toBeGreaterThan(0.6);
  }, 240_000);
});

describe('who is too lonely to count on for work is settled at the start of the hour', () => {
  // Jobs assigned in the middle of an hour (a load) must see the hour's start,
  // though family time began or ended since.
  it.each([
    ['dusk', 185],
    ['dawn', 185],
  ] as const)(
    'through the hour %s falls in (seed 42, day %i)',
    (turn, day) => {
      init(42);
      const minute = dayHours(day)[turn];
      expect(minute % 60).toBeGreaterThan(0);
      const hour = day * TICKS_PER_DAY + Math.floor(minute / 60) * 60;
      fastForward(hour);
      const town = ww.settlement! as unknown as Town;
      const people = [...town.world.query(Villager, NeedsComponent)].filter(([, v]) => !v.dead);
      // Half a minute's change either side of the line.
      const step = 0.5 * (simData.needs.decayPerDay.social / TICKS_PER_DAY);
      people.forEach(([, , needs], i) => {
        needs.social = LONELY_BELOW + (i % 2 === 0 ? step : -step);
      });
      const lonely = [...lonelyVillagers(town, hour, false)];
      expect(lonely.length).toBeGreaterThan(0);
      expect(lonely.length).toBeLessThan(people.length);
      for (let i = 1; i < 60; i++) {
        tick();
        expect([...lonelyVillagers(town, hour + i, false)], `minute ${i}`).toEqual(lonely);
      }
    },
    240_000,
  );
});
