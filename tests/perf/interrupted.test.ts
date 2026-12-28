/**
 * The perf measurement on a machine that keeps being interrupted.
 *
 * tests/perf.test.ts proves it against load that slows every moment a little.
 * A real scheduler does not do that: it takes the core away for a whole time
 * slice (~15 ms and up on Windows) and then gives it back untouched. Such a
 * slice lands on the simulation or on the calibration, whichever was running,
 * so a year with too little calibration in it is scored by luck: unchanged
 * code read 4586 to 6461 units on 2026-12-24 (docs/devlog/60).
 *
 * No real time is read: one virtual clock, the interruptions drawn from a seed.
 */
import { describe, expect, it } from 'vitest';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';
import { runCalibrated } from './calibrated-cpu.js';

const UNIT_MS = 1.6;
const SETUP_MS = 150;
const RUNS = 40;

/** Cost of a year of `yearMs` of work while another process takes the core for
 *  `share` of the time, `sliceMs` at a time on average, at random moments. */
function interruptedYear(yearMs: number, share: number, sliceMs: number, seed: number): number {
  const rng = new Xoshiro128StarStar(seed);
  // Work done between two interruptions: exponential, as for unrelated events.
  const untilNext = (): number => (-Math.log(1 - rng.nextFloat()) * sliceMs * (1 - share)) / share;
  let clock = 0;
  let left = untilNext();
  const work = (ms: number): void => {
    while (left <= ms) {
      ms -= left;
      clock += left + sliceMs * (0.5 + rng.nextFloat());
      left = untilNext();
    }
    left -= ms;
    clock += ms;
  };
  const tickMs = (yearMs - SETUP_MS) / TICKS_PER_YEAR;
  return runCalibrated({
    ticks: TICKS_PER_YEAR,
    setup: () => work(SETUP_MS),
    step: () => work(tickMs),
    chunkTicks: 2_000, // as in tests/perf.test.ts
    unit: () => work(UNIT_MS),
    now: () => clock,
  }).cost;
}

describe('perf measurement: a core that is taken away and given back', () => {
  it.each([
    { share: 0.1, sliceMs: 15, within: 0.08 },
    { share: 0.3, sliceMs: 15, within: 0.12 },
    { share: 0.3, sliceMs: 30, within: 0.16 },
  ])(
    'scores the same year alike $share of the time without the core, $sliceMs ms at a time',
    ({ share, sliceMs, within }) => {
      const truth = 6500 / UNIT_MS;
      const off = Array.from(
        { length: RUNS },
        (_, seed) => interruptedYear(6500, share, sliceMs, seed + 1) / truth - 1,
      );
      console.log(
        `perf interrupted: ${share * 100}% in ${sliceMs} ms slices: ${(Math.min(...off) * 100).toFixed(1)}% to +${(Math.max(...off) * 100).toFixed(1)}%`,
      );
      expect(Math.max(...off.map(Math.abs))).toBeLessThan(within);
      // Not low on average either: that would let a slower simulation through.
      expect(Math.abs(off.reduce((a, b) => a + b, 0) / RUNS)).toBeLessThan(0.03);
    },
  );

  it('still tells a year that costs a quarter more from one that does not, in every run', () => {
    const costs = (yearMs: number): number[] =>
      Array.from({ length: RUNS }, (_, seed) => interruptedYear(yearMs, 0.3, 15, seed + 1));
    expect(Math.max(...costs(6500))).toBeLessThan(Math.min(...costs(6500 * 1.25)));
  });
});
