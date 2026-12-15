import { describe, it, expect } from 'vitest';
import { init, tick, villagers } from '../src/worker/index.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';

/**
 * M8 acceptance (BRIEF milestone 9): one game-year headless in under 10 s.
 *
 * Measures the CPU time (user + system, this process only) of `init` plus one
 * year of ticks for seed 42, the same work `npm run sim -- --seed 42 --years 1`
 * does. CPU time rather than wall time, because the merge gate runs test files
 * side by side on shared cores: wall time there measures the neighbours, CPU
 * time measures this simulation.
 *
 * Margin: on the dev machine (docs/devlog/23-performance.md) a year costs
 * about 6.7 s of CPU inside vitest, so the 10 s budget leaves about 1.5x for
 * a slower CI core. Before the M8 optimisations it cost 17.8 s, and after the
 * M4-M6 merge (before the stockTarget fix) 11.2 s; both times this test failed.
 * After the M3 growth and movement merges it cost 7.6 s alone and 10-14 s in
 * the gate on shared cores (failing); per-tick shortcuts that leave the
 * simulation bit-identical brought it to about 5.3 s alone and 7.7 s beside
 * three other year runs (docs/devlog/23-performance.md).
 *
 * CPU time is not immune to neighbours either: sharing cores (hyperthreads,
 * caches) makes each instruction dearer. On 2026-12-15 HEAD cost 7.8-8.6 s
 * alone on a loaded machine and 10.05 s inside test-fast's three workers, and
 * the Dec 9 build (fa1cc7e) cost 7.0 s alone in the same conditions, so the
 * features since then added about a fifth. The gate therefore also runs this
 * file in its own step (wololo.config.json `test-perf`, one worker), so it
 * measures the simulation, not the other test files. It still runs inside
 * `test-fast` and `test` too: dropping it there is a verification weakening
 * that needs a human's `wololo verify approve`.
 */
const BUDGET_MS = 10_000;

function cpuMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

describe('M8 performance: one headless game-year', () => {
  it(`simulates seed 42 for a full year in under ${BUDGET_MS / 1000} s of CPU`, () => {
    const startCpu = cpuMs();
    const startWall = performance.now();
    init(42);
    let last = 0;
    for (let t = 0; t < TICKS_PER_YEAR; t++) last = tick();
    const cpu = cpuMs() - startCpu;
    const wall = performance.now() - startWall;
    console.log(`perf: 1 game-year (${TICKS_PER_YEAR} ticks) cpu ${(cpu / 1000).toFixed(2)} s, wall ${(wall / 1000).toFixed(2)} s`);

    // The year really ran: the clock reached the year boundary and the town lived.
    expect(last).toBe(TICKS_PER_YEAR);
    expect(villagers().filter((v) => !v.dead).length).toBeGreaterThan(0);

    expect(cpu).toBeLessThan(BUDGET_MS);
  });
});
