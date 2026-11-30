import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, type BalanceReport } from '../../src/sim/balance.js';
import type { DeathCause } from '../../src/sim/needs.js';
import { DEATH_IN_FIRST_YEAR_SEED } from './balance-seeds.js';

// Cost model: one seed-year is ~15 s of headless sim (TICKS_PER_YEAR ticks plus the
// monthly council), measured in docs/devlog/04-test-budget.md. This file budgets
// 7 seed-years (~1.75 min alone): every property below shows up within the first
// year, and each report is computed once in beforeAll and shared by the tests.
// The year-boundary property (needs two years) lives in balance-year-boundary.test.ts
// so it runs in parallel with this file.

const CAUSES: DeathCause[] = [
  'starvation',
  'cold',
  'thirst',
  'health',
  'oldAge',
  'infant',
  'fire',
  'disease',
  'famine',
  'storm',
  'flood',
  'wolf',
  'blight',
  'livestock',
  'accident',
  'other',
];

const sortedCauses = [...CAUSES].sort();

describe('balance harness (M2)', () => {
  // Five seeds x one year: shared by well-formedness, survival and death attribution (5 seed-years).
  let fiveSeeds: BalanceReport;
  // One seed x one year, run twice: the determinism check (2 seed-years).
  let oneSeed: BalanceReport;
  let oneSeedAgain: BalanceReport;

  beforeAll(() => {
    fiveSeeds = runBalance({ seeds: [0, 1, 2, 3, 4], years: 1 });
    oneSeed = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
    oneSeedAgain = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
  }, 10 * 60_000);

  it('produces a well-formed report for several seeds', () => {
    const report = fiveSeeds;
    expect(report.seeds).toBe(5);
    expect(report.years).toBe(1);
    expect(report.perSeed).toHaveLength(5);
    expect(report.survivalRate).toBeGreaterThanOrEqual(0);
    expect(report.survivalRate).toBeLessThanOrEqual(1);
    expect(Object.keys(report.causesOfDeath).sort()).toEqual(sortedCauses);
    for (const entry of report.perSeed) {
      expect(typeof entry.seed).toBe('number');
      expect(typeof entry.population).toBe('number');
      expect(typeof entry.survived).toBe('boolean');
      expect(entry.population).toBeGreaterThanOrEqual(0);
      expect(Object.keys(entry.deathsByCause).sort()).toEqual(sortedCauses);
    }
  });

  it('is deterministic: identical inputs yield an identical report', () => {
    // Determinism is structural (seeded RNG per Settlement and Council), so one
    // seed-year shows it; it used to compare two 3-seed runs (6 seed-years).
    expect(oneSeedAgain).toEqual(oneSeed);
    // A seed's result does not depend on which seeds ran before it in the same
    // report: seed 1 alone matches seed 1 run after seed 0 in the five-seed report.
    const inFiveSeeds = fiveSeeds.perSeed.find((e) => e.seed === DEATH_IN_FIRST_YEAR_SEED);
    expect(inFiveSeeds).toEqual(oneSeed.perSeed[0]);
  });

  it('marks a seed survived only when population is above zero at year end', () => {
    const report = fiveSeeds;
    const survivedCount = report.perSeed.filter((e) => e.survived).length;
    expect(report.survivedSeeds).toHaveLength(survivedCount);
    expect(report.survivalRate).toBeCloseTo(survivedCount / report.seeds);
  });

  it('attributes deaths to their real cause and aggregates them across seeds', () => {
    // Deaths are rare (~1 per 6 seed-years), so this used to run 50 seeds x 3 years
    // (~37 min) to make one near-certain. The sim is deterministic and seed 1 loses
    // a villager in its first year, so the five-seed report always holds a death.
    const report = fiveSeeds;
    expect(report.perSeed).toHaveLength(5);
    let total = 0;
    const sum: Record<DeathCause, number> = {} as Record<DeathCause, number>;
    for (const cause of CAUSES) {
      sum[cause] = 0;
    }
    for (const entry of report.perSeed) {
      for (const cause of CAUSES) {
        total += entry.deathsByCause[cause];
        sum[cause] += entry.deathsByCause[cause];
      }
    }
    expect(total).toBeGreaterThan(0);
    // The aggregate tally is the sum of per-seed tallies.
    expect(report.causesOfDeath).toEqual(sum);
  });
});
