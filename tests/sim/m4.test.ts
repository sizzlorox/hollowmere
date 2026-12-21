import { describe, it, expect, beforeAll } from 'vitest';
import { genealogyAnalysis, type VillagerRecord } from '../../src/sim/genealogy.js';
import { runYears, type SimState } from './run-years.js';

// A simulated year is ~15 s at full fidelity (TICKS_PER_YEAR ticks), measured in
// docs/devlog/04-test-budget.md. This file checks every M4 property that shows up in
// the first two years, on one seed run twice (4 sim-years, ~1 min alone):
// determinism, survival with one record per year, a parent-child link in the family
// tree, a computable life expectancy and an age pyramid that sums to the living.
// The year-40 checks (3+ generations, survival to year 40 on two seeds) genuinely need
// four decades (~20 min), so they live in m4-decades.test.ts, which runs only with
// `npx vitest run --mode decades tests/sim/m4-decades.test.ts`.

// Seed 5, measured: in two years it has a birth linked to its founder parents
// (generation depth 1) and a death (so life expectancy is defined). Seed 4 had both
// until admitted migrants became villagers (docs/devlog/30); then seed 1 did, until
// the M4 life-expectancy merge (57cb947, fewer early deaths) left it with no death by
// year 2. Re-measured seeds 0-17 over two years after that: only 3, 5, 9, 11, 16 and 17
// lose anyone, all with depth 1. Seed 3's only death is an infant (1.1 y); seed 5 is
// the lowest with an adult death (life expectancy 21.5 y).
const SEED = 5;
const YEARS = 2;

describe('M4: age pyramid and family trees (first years)', () => {
  let main: SimState;
  let again: SimState;

  beforeAll(() => {
    main = runYears(SEED, YEARS);
    again = runYears(SEED, YEARS);
  }, 10 * 60_000);

  it('is deterministic: the same seed yields an identical genealogy and records', () => {
    // Determinism is structural (seeded RNG, fixed system order); two years cross a year boundary.
    expect(JSON.stringify(again.genealogy)).toEqual(JSON.stringify(main.genealogy));
    expect(JSON.stringify(again.records)).toEqual(JSON.stringify(main.records));
    expect(again.population).toBe(main.population);
  });

  it('the settlement survives its first years with one record per year', () => {
    expect(main.population).toBeGreaterThan(0);
    expect(main.records).toHaveLength(YEARS);
    expect(main.records[YEARS - 1].year).toBe(YEARS);
    expect(main.records.map((r) => r.year)).toEqual([1, 2]);
  });

  it('family trees link a child born in the run to its parents', () => {
    // depth 1 = a living child of a founder: the first step toward 3+ generations by year 40.
    const depth = genealogyAnalysis.maxGenerationDepth(main.genealogy as VillagerRecord[]);
    expect(depth).toBeGreaterThanOrEqual(1);
  });

  it('life expectancy is computable and plausible for a frontier settlement', () => {
    const lifeExp = genealogyAnalysis.lifeExpectancy(main.genealogy as VillagerRecord[]);
    expect(lifeExp).not.toBeNull();
    if (lifeExp !== null) {
      expect(lifeExp).toBeGreaterThan(0);
      expect(lifeExp).toBeLessThan(100);
    }
  });

  it('age pyramid buckets sum to the living population', () => {
    const genealogy = main.genealogy as VillagerRecord[];
    const pyramid = genealogyAnalysis.agePyramid(genealogy);
    const total = pyramid.reduce((sum, b) => sum + b.count, 0);
    const living = genealogy.filter((g) => !g.dead).length;
    expect(total).toBe(living);
    expect(living).toBe(main.population);
    expect(pyramid).toHaveLength(17); // 0-4 .. 80+
  });
});
