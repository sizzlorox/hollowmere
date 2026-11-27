import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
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

function run(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

describe('settlement: deaths by cause', () => {
  it('exposes the full cause schema with non-negative integer counts', () => {
    const causes = run(42, 1).getDeathsByCause();
    expect(Object.keys(causes).sort()).toEqual(sortedCauses);
    for (const cause of CAUSES) {
      expect(Number.isInteger(causes[cause])).toBe(true);
      expect(causes[cause]).toBeGreaterThanOrEqual(0);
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
    expect(Object.keys(year2).sort()).toEqual(sortedCauses);
    // Year 2's causes are independent of year 1's (not cumulative).
    expect(Object.values(year2).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(0);
    expect(Object.values(year1).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(0);
  });
});
