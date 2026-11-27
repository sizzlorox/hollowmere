import { describe, it, expect } from 'vitest';
import { runBalance } from '../../src/sim/balance.js';
import type { DeathCause } from '../../src/sim/needs.js';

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
  it('produces a well-formed report for several seeds', () => {
    const report = runBalance({ seeds: [0, 1, 2, 3, 4], years: 1 });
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
    const a = runBalance({ seeds: [0, 1, 2], years: 1 });
    const b = runBalance({ seeds: [0, 1, 2], years: 1 });
    expect(a).toEqual(b);
  });

  it('marks a seed survived only when population is above zero at year end', () => {
    const report = runBalance({ seeds: [0, 1, 2, 3, 4], years: 1 });
    const survivedCount = report.perSeed.filter((e) => e.survived).length;
    expect(report.survivedSeeds).toHaveLength(survivedCount);
    expect(report.survivalRate).toBeCloseTo(survivedCount / report.seeds);
  });
  it('attributes deaths to their real cause and aggregates them across seeds', () => {
    // Many seeds x years so at least one death is near-guaranteed (accidents,
    // cold snaps, wolf and disease can all kill); the exact count is seed-driven
    // and not pinned to a single seed, because the disaster RNG stream is shared
    // across all disaster types.
    const report = runBalance({ seeds: Array.from({ length: 50 }, (_, i) => i), years: 3 });
    expect(report.perSeed).toHaveLength(50);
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
    // The aggregate tally is the sum of per-seed tallies: deaths are attributed
    // to their cause and not wiped at the year boundary.
    expect(report.causesOfDeath).toEqual(sum);
  });
});
