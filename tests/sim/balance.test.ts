import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, runBalanceParallel, type BalanceReport } from '../../src/sim/balance.js';
import { summaryLines, trackedResources } from '../../src/sim/balance-report.js';
import type { DeathCause } from '../../src/sim/needs.js';
import { DEATH_IN_FIRST_YEAR_SEED } from './balance-seeds.js';
import simData from '../../data/tuning.js';

// Cost model: one seed-year is ~15 s of headless sim (TICKS_PER_YEAR ticks plus the
// monthly council), measured in docs/devlog/04-test-budget.md. This file budgets
// 5 seed-years (~1.5 min alone; 7 seed-years took 138 s on 2026-12-02, over the
// two-minute per-file budget, so determinism moved out): every property below shows up within the first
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

// The pinned seed rides along so the death-attribution test always has a death to find.
const FIVE_SEEDS = [0, 1, 2, 3, DEATH_IN_FIRST_YEAR_SEED];

describe('balance harness (M2)', () => {
  // Five seeds x one year: shared by well-formedness, survival and death attribution (5 seed-years).
  let fiveSeeds: BalanceReport;

  beforeAll(() => {
    fiveSeeds = runBalance({ seeds: FIVE_SEEDS, years: 1 });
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

  // Determinism (one seed run twice, and a seed alone vs after another seed) lives in
  // balance-determinism.test.ts, so the two files run in parallel and each stays under
  // two minutes alone (docs/devlog/04-test-budget.md).

  it('marks a seed survived only when population is above zero at year end', () => {
    const report = fiveSeeds;
    for (const entry of report.perSeed) {
      expect(entry.survived).toBe(entry.population > 0);
    }
    const survivedCount = report.perSeed.filter((e) => e.survived).length;
    expect(report.survivedSeeds).toHaveLength(survivedCount);
    expect(report.survivedSeeds).toEqual(report.perSeed.filter((e) => e.survived).map((e) => e.seed));
    expect(report.survivalRate).toBeCloseTo(survivedCount / report.seeds);
  });

  it('reports first-winter survival (M2) and the logged-reason audit (M3) per seed', () => {
    const report = fiveSeeds;
    for (const entry of report.perSeed) {
      // A one-year run ends with the first winter, so the two survival flags coincide.
      expect(entry.survivedFirstWinter).toBe(entry.survived);
      expect(entry.decisionsWithReason).toBeLessThanOrEqual(entry.chronicleEntries);
      expect(entry.peakPopulation).toBeGreaterThanOrEqual(Math.max(entry.population, entry.initialPopulation));
      expect(entry.reached40).toBe(entry.yearReached40 !== null);
    }
    expect(report.firstWinterSurvivalRate).toBeCloseTo(
      report.perSeed.filter((e) => e.survivedFirstWinter).length / report.seeds,
    );
    expect(report.totalCouncilDecisions).toBeGreaterThan(0);
    expect(report.totalDecisionsWithReason).toBe(report.perSeed.reduce((n, e) => n + e.decisionsWithReason, 0));
    // Every council decision carries a reason.
    expect(report.totalDecisionsWithReason).toBe(report.totalCouncilDecisions);
  });

  it('builds the houses the council orders, so housing can grow past the starting camp', () => {
    // The council needs a site context to place a house; without one its build-house
    // orders carry no site and the settlement never gains a house (M3 growth stalls).
    const startingHouses = simData.settlement.startingHouses;
    for (const entry of fiveSeeds.perSeed) {
      expect(entry.houses).toBeGreaterThanOrEqual(startingHouses);
    }
    expect(fiveSeeds.perSeed.some((e) => e.houses > startingHouses)).toBe(true);
  });

  it('records the M4-M6 evidence per seed: monthly samples, chain dates, genealogy, collapse', () => {
    const tracked = trackedResources();
    for (const entry of fiveSeeds.perSeed) {
      // One sample at the start of every month of the year.
      expect(entry.monthlyPopulation).toHaveLength(12);
      expect(entry.monthlyPopulation[0]).toBe(entry.initialPopulation);
      expect(entry.monthlyStocks).toHaveLength(12);
      for (const sample of entry.monthlyStocks) expect(Object.keys(sample).sort()).toEqual([...tracked].sort());
      // The settler cart's food is on the board in month one.
      expect(entry.monthlyStocks[0].food).toBeGreaterThan(0);
      // Chains are dated by the year they first ran; a one-year run can only say year 1.
      for (const year of Object.values(entry.chainsFirstYear)) expect(year).toBe(1);
      // The M4 snapshot is the genealogy at the end of the run's last year (the horizon is under 40).
      expect(entry.m4?.year).toBe(1);
      expect(entry.m4?.population).toBe(entry.population);
      expect(entry.m5.years).toBe(1);
      expect(entry.m5.stats.map((s) => s.resource)).toEqual(tracked);
      // Founders growing into a town is not a recovery; no town of 8 collapses in year one here.
      expect(entry.recovered).toBe(false);
    }
    const lines = summaryLines(fiveSeeds);
    // M4/M5 judge only the towns alive at the judged year; the rest are named as left out.
    const alive = fiveSeeds.perSeed.filter((e) => e.population > 0).length;
    const m4 = new RegExp(
      `^M4 lifecycle: (PASS|FAIL) \\d+/${alive} surviving seeds plausible at year 1 .*left out ${5 - alive} seed`,
    );
    const m5 = new RegExp(`^M5 economy: (PASS|FAIL) \\d+/${alive} surviving seeds.*left out ${5 - alive} seed`);
    expect(lines.some((l) => m4.test(l))).toBe(true);
    expect(lines.some((l) => m5.test(l))).toBe(true);
    expect(
      lines.some((l) => /^M6 disasters: (PASS|FAIL) \d+\/10 types occurred across 5 seeds x 1 years, below/.test(l)),
    ).toBe(true);
  });

  it(
    'gives the same report when seeds run in parallel on worker threads',
    async () => {
      const progress: number[] = [];
      const parallel = await runBalanceParallel({
        seeds: FIVE_SEEDS,
        years: 1,
        jobs: 5,
        onSeed: (e) => progress.push(e.seed),
      });
      expect(parallel).toEqual(fiveSeeds);
      // Progress reports each seed exactly once, as it finishes.
      expect([...progress].sort((a, b) => a - b)).toEqual([...FIVE_SEEDS].sort((a, b) => a - b));
    },
    5 * 60_000,
  );

  it('attributes deaths to their real cause and aggregates them across seeds', () => {
    // Deaths are rare (~1 per 6 seed-years), so this used to run 50 seeds x 3 years
    // (~37 min) to make one near-certain. The sim is deterministic and the pinned
    // seed loses a villager in its first year, so the five-seed report always holds a death.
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
    // The pinned seed (balance-seeds.ts) contributes a death.
    const pinned = report.perSeed.find((e) => e.seed === DEATH_IN_FIRST_YEAR_SEED);
    expect(CAUSES.reduce((n, cause) => n + (pinned?.deathsByCause[cause] ?? 0), 0)).toBeGreaterThan(0);
    // The aggregate tally is the sum of per-seed tallies.
    expect(report.causesOfDeath).toEqual(sum);
  });
});
