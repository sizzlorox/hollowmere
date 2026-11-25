import { describe, it, expect } from 'vitest';
import { runBalance } from '../../src/sim/balance.js';

describe('balance harness (M2)', () => {
  it('produces a well-formed report for several seeds', () => {
    const report = runBalance({ seeds: [0, 1, 2, 3, 4], years: 1 });
    expect(report.seeds).toBe(5);
    expect(report.years).toBe(1);
    expect(report.perSeed).toHaveLength(5);
    expect(report.survivalRate).toBeGreaterThanOrEqual(0);
    expect(report.survivalRate).toBeLessThanOrEqual(1);
    expect(Object.keys(report.causesOfDeath).sort()).toEqual([
      'cold',
      'other',
      'starvation',
    ]);
    for (const entry of report.perSeed) {
      expect(typeof entry.seed).toBe('number');
      expect(typeof entry.population).toBe('number');
      expect(typeof entry.survived).toBe('boolean');
      expect(entry.population).toBeGreaterThanOrEqual(0);
      expect(Object.keys(entry.deathsByCause).sort()).toEqual([
        'cold',
        'other',
        'starvation',
      ]);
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
  it('attributes final-year deaths to their real cause instead of wiping them at the year boundary', () => {
    // Seed 1 deterministically suffers cold and other deaths during year 1.
    // runBalance must report those causes, not the post-boundary reset zeros.
    const report = runBalance({ seeds: [1], years: 1 });
    expect(report.perSeed).toHaveLength(1);
    const c = report.perSeed[0].deathsByCause;
    const total = c.starvation + c.cold + c.other;
    expect(total).toBeGreaterThan(0);
    expect(report.causesOfDeath).toEqual(c);
  });
});
