import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, type BalanceReport } from '../../src/sim/balance.js';

// Moved out of tests/sim/settlement.test.ts so each file stays under two minutes
// (docs/devlog/04-test-budget.md).
//
// This used to be seeds [0, 1, 2] x 2 years, run three times (18 seed-years, ~4 min).
// The fields are per seed and the council acts every month, so one year per seed fills
// every field. The report is computed once and shared, and determinism compares it with
// one fresh run. Larger multi-seed reports are covered in tests/sim/balance.test.ts.
const BALANCE_INPUT = { seeds: [0, 1], years: 1 } as const;
const LONG = 5 * 60_000;

describe('balance: M3 report fields', () => {
  let report: BalanceReport;

  beforeAll(() => {
    report = runBalance(BALANCE_INPUT);
  }, LONG);

  it('reports reached40, farms, houses, councilDecisions and chronicleEntries', () => {
    expect(report.perSeed).toHaveLength(BALANCE_INPUT.seeds.length);
    expect(report.reached40Rate).toBeGreaterThanOrEqual(0);
    expect(report.reached40Rate).toBeLessThanOrEqual(1);
    expect(report.totalCouncilDecisions).toBeGreaterThanOrEqual(0);
    expect(report.totalChronicleEntries).toBe(report.totalCouncilDecisions);
    for (const entry of report.perSeed) {
      expect(typeof entry.reached40).toBe('boolean');
      expect(typeof entry.farms).toBe('number');
      expect(typeof entry.houses).toBe('number');
      expect(typeof entry.councilDecisions).toBe('number');
      expect(typeof entry.chronicleEntries).toBe('number');
      expect(entry.chronicleEntries).toBe(entry.councilDecisions);
    }
  });

  it(
    'is deterministic: identical inputs yield an identical report',
    () => {
      const again = runBalance(BALANCE_INPUT);
      expect(again).not.toBe(report); // a fresh run, not the shared object
      expect(again).toEqual(report);
    },
    LONG,
  );
});
