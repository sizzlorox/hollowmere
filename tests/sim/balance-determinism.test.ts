import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, type BalanceReport } from '../../src/sim/balance.js';
import { DEATH_IN_FIRST_YEAR_SEED } from './balance-seeds.js';

// Moved out of tests/sim/balance.test.ts so each file stays under two minutes alone
// (docs/devlog/04-test-budget.md); the two files run in parallel.
//
// 4 seed-years (~20 s each): one seed run twice for whole-report equality, and the
// same seed after another seed for "a seed does not depend on what ran before it".
// Determinism is structural (seeded RNG per Settlement and Council), so one
// seed-year shows it.

describe('balance harness (M2): determinism', () => {
  let oneSeed: BalanceReport;
  let oneSeedAgain: BalanceReport;
  let afterAnotherSeed: BalanceReport;

  beforeAll(() => {
    oneSeed = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
    oneSeedAgain = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
    afterAnotherSeed = runBalance({ seeds: [0, DEATH_IN_FIRST_YEAR_SEED], years: 1 });
  }, 10 * 60_000);

  it('is deterministic: identical inputs yield an identical report', () => {
    expect(oneSeed.perSeed).toHaveLength(1);
    expect(oneSeedAgain).toEqual(oneSeed);
  });

  it('gives a seed the same result whichever seeds ran before it in the report', () => {
    // Seed 1 alone matches seed 1 run after seed 0.
    const inTwoSeeds = afterAnotherSeed.perSeed.find((e) => e.seed === DEATH_IN_FIRST_YEAR_SEED);
    expect(inTwoSeeds).toEqual(oneSeed.perSeed[0]);
  });
});
