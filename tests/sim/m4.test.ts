import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick, getState } from '../../src/worker/index.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import { genealogyAnalysis, type VillagerRecord } from '../../src/sim/genealogy.js';

// A simulated year is ~20s at full fidelity (TICKS_PER_YEAR ticks), so a 40-year run is ~14 min.
// The checks share long runs instead of each making its own: 2 long runs (~30 min) instead of 11.
const LONG = 40 * 60_000;

function runYears(seed: number, years: number) {
  init(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    tick();
  }
  return getState();
}

function maxLivingGenerationDepth(genealogy: readonly VillagerRecord[]): number {
  return genealogyAnalysis.maxGenerationDepth(genealogy);
}

describe('M4: age pyramid and 3+ generation family trees by year 40', () => {
  let main: ReturnType<typeof getState>;
  let other: ReturnType<typeof getState>;

  beforeAll(() => {
    main = runYears(42, 40);
    other = runYears(1, 40);
  }, LONG);

  it('is deterministic: the same seed yields an identical genealogy and records', () => {
    // Determinism is structural (seeded RNG, fixed system order), so a short horizon shows it.
    const a = runYears(7, 3);
    const b = runYears(7, 3);
    expect(JSON.stringify(a.genealogy)).toEqual(JSON.stringify(b.genealogy));
    expect(JSON.stringify(a.records)).toEqual(JSON.stringify(b.records));
    expect(a.population).toBe(b.population);
  }, 10 * 60_000);

  it('the settlement survives to year 40 on a long run', () => {
    expect(main.population).toBeGreaterThan(0);
    expect(main.records).toHaveLength(40);
    expect(main.records[39].year).toBe(40);
  });

  it('family trees span 3+ generations by year 40', () => {
    const depth = maxLivingGenerationDepth(main.genealogy as VillagerRecord[]);
    // depth 2 = a living grandchild (grandparent -> parent -> child) = 3 generations.
    expect(depth).toBeGreaterThanOrEqual(2);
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
    const pyramid = genealogyAnalysis.agePyramid(main.genealogy as VillagerRecord[]);
    const total = pyramid.reduce((sum, b) => sum + b.count, 0);
    const living = (main.genealogy as VillagerRecord[]).filter((g) => !g.dead).length;
    expect(total).toBe(living);
    expect(pyramid).toHaveLength(17); // 0-4 .. 80+
  });

  it('long runs on other seeds survive too', () => {
    // Seed 42 is held to 3+ generations above; a second seed must at least survive to year 40.
    expect(other.population).toBeGreaterThan(0);
    expect(other.records).toHaveLength(40);
  });
});
