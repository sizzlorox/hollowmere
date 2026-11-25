import { describe, it, expect } from 'vitest';
import { init, tick, getState } from '../../src/worker/index.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import { genealogyAnalysis, type VillagerRecord } from '../../src/sim/genealogy.js';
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
  it('is deterministic: the same seed yields an identical genealogy and records', () => {
    const a = runYears(42, 40);
    const b = runYears(42, 40);
    expect(JSON.stringify(a.genealogy)).toEqual(JSON.stringify(b.genealogy));
    expect(JSON.stringify(a.records)).toEqual(JSON.stringify(b.records));
    expect(a.population).toBe(b.population);
  });

  it('the settlement survives to year 40 on a long run', () => {
    const state = runYears(42, 40);
    expect(state.population).toBeGreaterThan(0);
    expect(state.records).toHaveLength(40);
    expect(state.records[39].year).toBe(40);
  });

  it('family trees span 3+ generations by year 40', () => {
    const state = runYears(42, 40);
    const depth = maxLivingGenerationDepth(state.genealogy as VillagerRecord[]);
    // depth 2 = a living grandchild (grandparent -> parent -> child) = 3 generations.
    expect(depth).toBeGreaterThanOrEqual(2);
  });

  it('life expectancy is computable and plausible for a frontier settlement', () => {
    const state = runYears(42, 40);
    const lifeExp = genealogyAnalysis.lifeExpectancy(state.genealogy as VillagerRecord[]);
    expect(lifeExp).not.toBeNull();
    if (lifeExp !== null) {
      expect(lifeExp).toBeGreaterThan(0);
      expect(lifeExp).toBeLessThan(100);
    }
  });

  it('age pyramid buckets sum to the living population', () => {
    const state = runYears(42, 40);
    const pyramid = genealogyAnalysis.agePyramid(state.genealogy as VillagerRecord[]);
    const total = pyramid.reduce((sum, b) => sum + b.count, 0);
    const living = (state.genealogy as VillagerRecord[]).filter((g) => !g.dead).length;
    expect(total).toBe(living);
    expect(pyramid).toHaveLength(17); // 0-4 .. 80+
  });

  it('most long runs survive and reach 3+ generations', () => {
    const seeds = [1, 3, 12, 42, 7];
    let survive = 0;
    let gen3 = 0;
    for (const seed of seeds) {
      const state = runYears(seed, 40);
      if (state.population > 0) survive += 1;
      if (maxLivingGenerationDepth(state.genealogy as VillagerRecord[]) >= 2) gen3 += 1;
    }
    expect(survive).toBe(seeds.length);
    expect(gen3).toBeGreaterThanOrEqual(Math.ceil(seeds.length / 2));
  });
});
