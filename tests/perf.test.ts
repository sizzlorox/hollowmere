import { describe, it, expect } from 'vitest';
import { init, tick, villagers } from '../src/worker/index.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';
import { runCalibrated } from './perf/calibrated-cpu.js';

/**
 * M8 acceptance (BRIEF milestone 9): one game-year headless in under 10 s.
 *
 * Measures `init` plus one year of ticks for seed 42, the same work
 * `npm run sim -- --seed 42 --years 1` does, *relative to how fast the machine
 * is right now*: a fixed calibration workload runs interleaved with the year
 * in this process (tests/perf/calibrated-cpu.ts), and the budget is in
 * calibration units. Load slows both sides alike and cancels; a slower
 * simulation slows only its own side.
 *
 * Why: a raw CPU budget measured the machine. The year costs 6-7 s of CPU
 * alone, but inside busy merge gates (shared cores, hyperthreads, caches) the
 * byte-identical code cost 10.02-10.72 s and failed at least six gates on
 * 2026-12-15/16. On a loaded machine on 2026-12-16 the year cost 4160-4290
 * units while process CPU read 10.1-10.5 s, which the raw budget failed.
 *
 * Budget: on 2026-12-16 one calibration unit cost 1.60-1.64 ms of CPU run
 * back to back, so the old 10 s CPU budget is 10_000 / 1.6 = 6_250 units.
 * The same limit, in a unit that does not move with load. History of the raw
 * budget: 17.8 s before the M8 optimisations, 11.2 s after the M4-M6 merge,
 * ~5.3-7.6 s alone after the per-tick shortcuts (docs/devlog/23-performance.md).
 */
const BUDGET_UNITS = 6_250;
/** One calibration unit after this many ticks: ~30 ms of sim, ~260 units a year. */
const CHUNK_TICKS = 2_000;

describe('M8 performance: one headless game-year', () => {
  it(`simulates seed 42 for a full year within ${BUDGET_UNITS} calibration units (10 s of CPU on an idle core)`, () => {
    let last = 0;
    const run = runCalibrated({
      ticks: TICKS_PER_YEAR,
      setup: () => init(42),
      step: () => {
        last = tick();
      },
      chunkTicks: CHUNK_TICKS,
    });
    const unitMs = run.calibrationMs / run.calibrationUnits;
    console.log(
      `perf: 1 game-year (${TICKS_PER_YEAR} ticks) cpu ${(run.totalCpuMs / 1000).toFixed(2)} s, ` +
        `wall ${((run.simMs + run.calibrationMs) / 1000).toFixed(2)} s, ` +
        `cost ${run.cost.toFixed(0)} of ${BUDGET_UNITS} units (${run.calibrationUnits} units at ${unitMs.toFixed(2)} ms)`,
    );

    // The year really ran: the clock reached the year boundary and the town lived.
    expect(last).toBe(TICKS_PER_YEAR);
    expect(villagers().filter((v) => !v.dead).length).toBeGreaterThan(0);
    // Every chunk was calibrated, so load anywhere in the year is sampled.
    expect(run.calibrationUnits).toBe(Math.ceil(TICKS_PER_YEAR / CHUNK_TICKS) + 1);

    expect(run.cost).toBeLessThan(BUDGET_UNITS);
  });
});

/**
 * The measurement itself, proven on a simulated machine with an injected
 * clock: no real time is read, so this check gives the same numbers on an idle
 * laptop and inside a saturated merge gate, and can fail only when
 * runCalibrated or the budget stops telling a slower sim from a slower machine.
 *
 * Why: the previous self-check timed the real sim with real `spin()` delays
 * and compared the halves of an A/B. Under CPU load its "machine 3x slower"
 * case read 1.37-1.99 against a bound of 1.25 (2026-12-16/17) with no code
 * change, so it flaked exactly like the raw budget it was meant to guard.
 *
 * The machine: one virtual clock. Work of `ms` idle-machine milliseconds
 * advances it by `ms * load(now)`. A sim tick and a calibration unit are both
 * such work, so load stretches them alike, the way real load stretches the
 * allocation-bound sim and the allocation-bound unit (calibrated-cpu.ts).
 * A slower sim makes each tick more idle-machine work; a slower machine
 * raises `load`.
 */
describe('perf measurement: catches a slower sim, ignores a slower machine', () => {
  /** One calibration unit on an idle core (measured 1.60-1.64 ms, 2026-12-16). */
  const UNIT_MS = 1.6;
  /** `init(42)` on an idle core, roughly. */
  const SETUP_MS = 150;

  type Load = (nowMs: number) => number;

  const idle: Load = () => 1;
  const uniform =
    (factor: number): Load =>
    () =>
      factor;
  /**
   * A busy gate: idle for the first second, then (other gate steps start)
   * every 200 ms the load jumps to a new level between 1x and 3x, and 1 window
   * in 16 a 6x spike (a parallel build, a GC elsewhere). Levels come from a
   * hash of the window, so every run sees the same profile.
   */
  const busy: Load = (now) => {
    if (now < 1000) return 1;
    const h = Math.imul(Math.floor(now / 200) + 1, 2654435761) >>> 0;
    return (h & 15) === 0 ? 6 : 1 + (2 * ((h >>> 8) & 255)) / 255;
  };

  /**
   * One seed-42 year (same tick count and chunking as the budget test) whose
   * ticks together cost `yearCpuS` seconds on an idle core, timed on a machine
   * with the given load. Returns the run and the raw sim time a plain
   * wall-clock budget would have seen.
   */
  const year = (yearCpuS: number, load: Load) => {
    let t = 0;
    const work = (ms: number): void => {
      t += ms * load(t);
    };
    const tickMs = (yearCpuS * 1000 - SETUP_MS) / TICKS_PER_YEAR;
    const run = runCalibrated({
      ticks: TICKS_PER_YEAR,
      setup: () => work(SETUP_MS),
      step: () => work(tickMs),
      chunkTicks: CHUNK_TICKS,
      unit: () => work(UNIT_MS),
      now: () => t,
    });
    return { cost: run.cost, rawS: run.simMs / 1000, passes: run.cost < BUDGET_UNITS };
  };

  it('reads a year in idle-core CPU units: 6.5 s of sim on an idle machine is 6500 / 1.6 units', () => {
    const r = year(6.5, idle);
    expect(r.cost).toBeCloseTo(6500 / UNIT_MS, 6);
    expect(r.passes).toBe(true);
  });

  it('passes a 6.5 s year when the machine got 3x slower, where a raw 10 s budget fails it', () => {
    const r = year(6.5, uniform(3));
    console.log(`perf self-check: machine 3x slower: raw ${r.rawS.toFixed(1)} s, cost ${r.cost.toFixed(0)}`);
    expect(r.rawS).toBeGreaterThan(10);
    expect(r.cost).toBeCloseTo(6500 / UNIT_MS, 6);
    expect(r.passes).toBe(true);
  });

  it('passes a 6.5 s year on a busy machine whose load swings 1x-6x through the year', () => {
    const r = year(6.5, busy);
    console.log(`perf self-check: busy machine: raw ${r.rawS.toFixed(1)} s, cost ${r.cost.toFixed(0)}`);
    expect(r.rawS).toBeGreaterThan(10);
    // Interleaving puts every unit right next to the chunk it calibrates, so
    // swings in load cancel to within a few percent.
    expect(Math.abs(r.cost / (6500 / UNIT_MS) - 1)).toBeLessThan(0.05);
    expect(r.passes).toBe(true);
  });

  it('fails a sim that got 3x slower (19.5 s a year), idle or busy', () => {
    for (const load of [idle, busy]) {
      const r = year(19.5, load);
      expect(r.cost).toBeGreaterThan(2.9 * (6500 / UNIT_MS));
      expect(r.passes).toBe(false);
    }
  });

  it('puts the line at 10 s of idle-core CPU: 9 s passes and 11 s fails, idle, 3x slower or busy', () => {
    for (const load of [idle, uniform(3), busy]) {
      expect(year(9, load).passes).toBe(true);
      expect(year(11, load).passes).toBe(false);
    }
  });
});
