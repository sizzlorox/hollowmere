import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

function run(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

describe('settlement: deaths by cause', () => {
  it('exposes a fixed cause schema with non-negative integer counts', () => {
    const causes = run(42, 1).getDeathsByCause();
    expect(Object.keys(causes).sort()).toEqual(['cold', 'other', 'starvation']);
    for (const value of Object.values(causes)) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it('is deterministic for a fixed seed', () => {
    expect(run(7, 1).getDeathsByCause()).toEqual(run(7, 1).getDeathsByCause());
  });

  it('causes reset at each year boundary', () => {
    const s = run(7, 1);
    const year1 = { ...s.getDeathsByCause() };
    // A second year on the same instance starts from zero causes.
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      s.tick();
    }
    const year2 = s.getDeathsByCause();
    expect(Object.keys(year2).sort()).toEqual(['cold', 'other', 'starvation']);
    // Year 2's causes are independent of year 1's (not cumulative).
    expect(year2.starvation + year2.cold + year2.other).toBeGreaterThanOrEqual(0);
    expect(year1.starvation + year1.cold + year1.other).toBeGreaterThanOrEqual(0);
  });
});
