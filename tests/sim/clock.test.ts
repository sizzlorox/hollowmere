import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import simData from '../../data/tuning.js';
import { GameClock, OPENING_HOUR, openingTick } from '../../src/sim/clock.js';
import { init, fastForward, renderState } from '../../src/worker/index.js';
import { daylight } from '../../src/renderer/systems/lighting.js';
import { gameClockLabel } from '../../src/ui/calendar.js';

const cal = simData.calendar;
const DAYS_PER_YEAR = cal.daysPerMonth * cal.monthsPerYear;

/** Step a fresh clock tick by tick and hash every calendar field at each day boundary. */
function runAndHash(ticks: number): { clock: GameClock; hash: string } {
  const clock = new GameClock(cal);
  const h = createHash('sha256');
  for (let t = 0; t < ticks; t++) {
    clock.step();
    if (clock.timeOfDay === 0) {
      h.update(`${clock.ticks},${clock.year},${clock.month},${clock.dayOfMonth},${clock.dayOfYear},${clock.season};`);
    }
  }
  return { clock, hash: h.digest('hex') };
}

describe('GameClock.year', () => {
  it('counts completed years: 2 after two game years of ticks', () => {
    const { clock } = runAndHash(2 * new GameClock(cal).ticksPerYear);
    expect(clock.year).toBe(2);
    // The rest of the calendar wraps back to the start of a year.
    expect(clock.dayOfYear).toBe(0);
    expect(clock.month).toBe(0);
    expect(clock.season).toBe(0);
  });

  it('rolls over exactly at the year boundary, not before', () => {
    const clock = new GameClock(cal);
    clock.ticks = clock.ticksPerYear - 1;
    expect(clock.year).toBe(0);
    expect(clock.dayOfYear).toBe(DAYS_PER_YEAR - 1);
    clock.step();
    expect(clock.year).toBe(1);
    clock.ticks = 3 * clock.ticksPerYear + 5 * cal.ticksPerDay;
    expect(clock.year).toBe(3);
    expect(clock.dayOfYear).toBe(5);
  });

  it('is a pure function of ticks: two runs hash identically, a shorter run differs', () => {
    const ticks = 2 * new GameClock(cal).ticksPerYear;
    const a = runAndHash(ticks);
    const b = runAndHash(ticks);
    expect(a.hash).toBe(b.hash);
    expect(runAndHash(ticks - cal.ticksPerDay).hash).not.toBe(a.hash);
  });
});

describe('opening tick: the live game opens in the morning of day 1', () => {
  it('is on day 1 at the opening hour', () => {
    const t = openingTick(cal.ticksPerDay);
    const clock = new GameClock(cal);
    clock.ticks = t;
    expect(clock.dayOfYear).toBe(0);
    expect(clock.year).toBe(0);
    expect(gameClockLabel(clock.timeOfDay)).toBe(`${String(OPENING_HOUR).padStart(2, '0')}:00`);
  });

  // The default world (42) and two others: at the opening tick it is full
  // daylight and every founding settler is up, outdoors and drawn; at tick 0
  // (midnight) it is dark, which is why the game no longer opens there.
  it.each([42, 1, 7])('seed %i: full daylight and all 8 settlers up, most already at work', (seed) => {
    init(seed);
    const night = renderState();
    expect(daylight(night.timeOfDay, night.climate)).toBe(0);

    // The hourly job market may move a few to another job on the very minute of
    // the opening, so whoever worked in the five before it counts.
    const atWork = new Set<number>();
    const opening = openingTick(cal.ticksPerDay);
    for (let t = opening - 5; t <= opening; t++) {
      expect(fastForward(t)).toBe(t);
      for (const v of renderState().villagers) if (v.action === 'work at job') atWork.add(v.id);
    }
    const s = renderState();
    expect(s.dayOfMonth).toBe(0);
    expect(daylight(s.timeOfDay, s.climate)).toBe(1);
    expect(s.population).toBe(8);
    expect(s.villagers).toHaveLength(8);
    expect(s.villagers.filter((v) => v.asleep)).toEqual([]);
    expect(atWork.size).toBeGreaterThanOrEqual(6);
  });
});
