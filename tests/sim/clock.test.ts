import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import simData from '../../data/sim.json';
import { GameClock } from '../../src/sim/clock.js';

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
