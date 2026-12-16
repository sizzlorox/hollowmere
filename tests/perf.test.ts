import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick, villagers } from '../src/worker/index.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';
import { runCalibrated, spin, type Chunk } from './perf/calibrated-cpu.js';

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
 * The measurement itself, proven with injected delays (never by loading the
 * machine), on the first weeks of the year: a slower sim must raise the cost,
 * and a uniformly slower machine must not. A raw time check cannot tell these
 * two apart; both stretch the sim's time by the same factor.
 *
 * Each case is an A/B inside one run: the delays go into about half of the
 * chunks (the "slowed" ones), and those are compared with the rest. The halves
 * interleave at a few ms, so they see the same real load; two separate runs on
 * a busy machine differ by up to a fifth on their own.
 *
 * Each delay is (SLOWDOWN - 1) times the time the work it follows just took,
 * so "3x slower" holds at whatever speed the machine has at that moment (a
 * fixed delay estimated beforehand drifts as the real load changes).
 *
 * The halves are compared by their median chunk and median unit, not sums: a
 * few chunks carry a major GC or a monthly job worth dozens of ordinary ones,
 * and which half they land in moved the sums by 25-40% with no delay at all.
 * The year's budget uses sums, because there every one of those must count.
 */
describe('perf measurement: catches a slower sim, ignores a slower machine', () => {
  const SPAN = TICKS_PER_YEAR / 24;
  /** Small chunks: ~216 units per half, so a few preempted units do not swing the halves. */
  const CHUNK = 50;
  /**
   * Large next to the noise: on a busy machine the A/B with no delay at all
   * reads 0.88-1.16 (2026-12-16), so a 1.5x effect could not be told apart
   * reliably and the test would flake like the one it guards.
   *
   * Bias: the unit right after a long (slowed) chunk runs ~1.2x slower than
   * the one after its plain neighbour, even with no delay in the units (the
   * OS and V8 settle debts left by the long stretch). So a slow sim reads
   * ~2.4-2.7 instead of 3 and a slow machine ~0.6-0.8 instead of 1. It is
   * an artefact of this A/B's pairing: in the year, units sit evenly between
   * equal chunks. The bounds sit well clear of both readings.
   */
  const SLOWDOWN = 3;

  /**
   * Chunks go in neighbouring pairs, and a hash picks which one of each pair
   * gets the delays: not always the odd one, because the sim has periodic
   * work (every hour, day, ...) that would then fall on one side.
   */
  const slowed = (k: number): boolean => ((Math.imul((k >> 1) + 1, 2654435761) >>> 16) & 1) === (k & 1);
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s[s.length >> 1];
  };
  /**
   * Slowed over plain, per pair of neighbouring chunks (which saw the same
   * load), as medians: `sim` for the sim time alone (what a raw budget sees),
   * `cost` for sim time in calibration units (what the budget checks).
   */
  const compare = (chunks: Chunk[]): { sim: number; cost: number } => {
    const sim: number[] = [];
    const unit: number[] = [];
    for (let k = 0; k + 1 < chunks.length; k += 2) {
      const [s, p] = slowed(k) ? [chunks[k], chunks[k + 1]] : [chunks[k + 1], chunks[k]];
      sim.push(s.simMs / p.simMs);
      unit.push(s.unitMs / p.unitMs);
    }
    return { sim: median(sim), cost: median(sim) / median(unit) };
  };

  const span = (slowSim: boolean, slowCalibration: boolean) => {
    // Most ticks take a few microseconds, near the cost of reading the clock,
    // so the delay for a chunk's ticks goes into its last tick in one piece.
    let ticksInChunk = 0;
    let chunkTicksMs = 0;
    const run = runCalibrated({
      ticks: SPAN,
      setup: () => init(42),
      step: (k) => {
        const t0 = performance.now();
        tick();
        chunkTicksMs += performance.now() - t0;
        if (++ticksInChunk < CHUNK) return;
        if (slowSim && slowed(k)) spin((SLOWDOWN - 1) * chunkTicksMs);
        ticksInChunk = 0;
        chunkTicksMs = 0;
      },
      chunkTicks: CHUNK,
      calibrationHook: (k, unitMs) => {
        if (slowCalibration && slowed(k)) spin((SLOWDOWN - 1) * unitMs);
      },
    });
    return compare(run.chunks);
  };

  beforeAll(() => {
    span(false, false); // warm-up: JIT the sim so neither case runs it cold
  });

  it(`fails a sim that got ${SLOWDOWN}x slower (delay injected into the sim's ticks)`, () => {
    const r = span(true, false);
    console.log(`perf: slow sim: slowed/plain sim ${r.sim.toFixed(2)}, cost ${r.cost.toFixed(2)}`);
    expect(r.sim).toBeGreaterThan(2);
    // The cost sees the slowdown: the sim is dearer in calibration units.
    expect(r.cost).toBeGreaterThan(1.5);
  });

  it(`passes when the machine got ${SLOWDOWN}x slower (delay injected into the ticks and the calibration units)`, () => {
    const r = span(true, true);
    console.log(`perf: slow machine: slowed/plain sim ${r.sim.toFixed(2)}, cost ${r.cost.toFixed(2)}`);
    // A raw budget sees the slowed half just as slow as in the slow-sim case...
    expect(r.sim).toBeGreaterThan(2);
    // ...the calibrated cost does not rise (it reads ~0.6-0.8: see the bias note above).
    expect(r.cost).toBeLessThan(1.25);
    expect(r.cost).toBeGreaterThan(0.4);
  });
});
