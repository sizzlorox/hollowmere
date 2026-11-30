import { describe, it, expect, beforeAll } from 'vitest';
import { genealogyAnalysis, type VillagerRecord } from '../../src/sim/genealogy.js';
import { runYears, type SimState } from './run-years.js';

// The M4 acceptance checks that genuinely need four decades: 3+ generations by year
// 40 and survival to year 40 on two seeds. Two 40-year runs are ~20 min at full
// fidelity, far past what `npm run test` can spend, so this file is opt-in:
//
//   npx vitest run --mode decades tests/sim/m4-decades.test.ts
//
// Everything M4 checks that shows up in the first years runs every time in
// m4.test.ts. Whether this belongs in the merge gate is a human call
// (docs/devlog/04-test-budget.md).
const DECADES = process.env.MODE === 'decades';
const LONG = 40 * 60_000;

describe.runIf(DECADES)('M4: age pyramid and 3+ generation family trees by year 40', () => {
  let main: SimState;
  let other: SimState;

  beforeAll(() => {
    main = runYears(42, 40);
    other = runYears(1, 40);
  }, LONG);

  it('the settlement survives to year 40 on a long run', () => {
    expect(main.population).toBeGreaterThan(0);
    expect(main.records).toHaveLength(40);
    expect(main.records[39].year).toBe(40);
  });

  it('family trees span 3+ generations by year 40', () => {
    const depth = genealogyAnalysis.maxGenerationDepth(main.genealogy as VillagerRecord[]);
    // depth 2 = a living grandchild (grandparent -> parent -> child) = 3 generations.
    expect(depth).toBeGreaterThanOrEqual(2);
  });

  it('life expectancy is computable and plausible after four decades', () => {
    const lifeExp = genealogyAnalysis.lifeExpectancy(main.genealogy as VillagerRecord[]);
    expect(lifeExp).not.toBeNull();
    if (lifeExp !== null) {
      expect(lifeExp).toBeGreaterThan(0);
      expect(lifeExp).toBeLessThan(100);
    }
  });

  it('age pyramid buckets sum to the living population after four decades', () => {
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
