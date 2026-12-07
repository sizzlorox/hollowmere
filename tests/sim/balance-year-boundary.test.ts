import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, type BalanceReport } from '../../src/sim/balance.js';
import type { DeathCause } from '../../src/sim/needs.js';
import { DEATH_IN_FIRST_YEAR_SEED } from './balance-seeds.js';

// The settlement resets its by-cause death tally at every year boundary. The old
// balance test claimed to cover "not wiped at the year boundary" with 50 seeds x 3
// years but only compared the aggregate to the per-seed sums, which holds either way.
// Two years of a seed with a death in year one is the cheapest
// run where a wiped tally shows (2 seed-years, ~30 s), so it gets its own file and
// runs in parallel with balance.test.ts.

const total = (tally: Record<DeathCause, number>): number =>
  Object.values(tally).reduce((sum, n) => sum + n, 0);

describe('balance harness: deaths across year boundaries', () => {
  let report: BalanceReport;

  beforeAll(() => {
    report = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 2 });
  }, 5 * 60_000);

  it('runs the pinned seed with its death before the year boundary', () => {
    const entry = report.perSeed[0];
    expect(entry.records).toHaveLength(2);
    // Year one's deaths are what a tally wiped at the boundary would lose.
    expect(entry.records[0].deaths).toBeGreaterThan(0);
    // A tally wiped at the boundary would hold year two's deaths alone.
    expect(total(entry.deathsByCause)).toBeGreaterThan(entry.records[1].deaths);
  });

  it('keeps every year of deaths in the per-seed tally, not just the final year', () => {
    const entry = report.perSeed[0];
    const recordedDeaths = entry.records.reduce((sum, r) => sum + r.deaths, 0);
    expect(total(entry.deathsByCause)).toBe(recordedDeaths);
    for (const cause of Object.keys(entry.deathsByCause) as DeathCause[]) {
      const perYear = entry.records.reduce((sum, r) => sum + r.deathsByCause[cause], 0);
      expect(entry.deathsByCause[cause]).toBe(perYear);
    }
    expect(report.causesOfDeath).toEqual(entry.deathsByCause);
  });
});
