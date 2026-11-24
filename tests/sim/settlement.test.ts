import type { SettlementSnapshot } from '../../src/sim/settlement.js';
import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

function runYears(seed: number, years: number): SettlementSnapshot {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s.snapshot();
}

describe('settlement (headless, deterministic yearly model)', () => {
  it('produces one yearly record per simulated year', () => {
    const { records } = runYears(42, 2);
    expect(records).toHaveLength(2);
    expect(records[0].year).toBe(1);
    expect(records[1].year).toBe(2);
  });

  it('records population, births, deaths and food stock for every year', () => {
    const { records } = runYears(7, 3);
    for (const record of records) {
      expect(typeof record.population).toBe('number');
      expect(typeof record.births).toBe('number');
      expect(typeof record.deaths).toBe('number');
      expect(typeof record.food).toBe('number');
      expect(record.population).toBeGreaterThanOrEqual(0);
      expect(record.food).toBeGreaterThanOrEqual(0);
    }
  });

  it('is deterministic: same seed yields identical records across repeated runs', () => {
    expect(runYears(11, 3)).toEqual(runYears(11, 3));
  });

  it('diverges for different seeds', () => {
    expect(JSON.stringify(runYears(1, 3))).not.toEqual(JSON.stringify(runYears(2, 3)));
  });

  it('does not advance the year mid-tick; the clock is fixed one minute per tick', () => {
    const s = new Settlement(5);
    s.tick();
    expect(s.snapshot().clock.ticks).toBe(1);
    expect(s.snapshot().clock.year).toBe(0);
  });
});
describe('settlement: invalid seed rejection (edge cases & invalid input)', () => {
  // The documented contract: a seed must be a finite non-negative integer and every
  // invalid seed is rejected with RangeError. The error message interpolates the seed,
  // so a value whose template-literal coercion throws (Symbol) must still yield
  // RangeError, not TypeError.
  const badSeeds: unknown[] = [
    NaN,
    Infinity,
    -Infinity,
    -1,
    0.5,
    1.5,
    '42',
    null,
    undefined,
    true,
    [],
    {},
    Symbol('x'),
    1n,
  ];

  for (const seed of badSeeds) {
    it(`throws RangeError for seed ${String(seed)}`, () => {
      expect(() => new Settlement(seed as number)).toThrow(RangeError);
    });
  }
  it('throws RangeError (not Error) when the seed\'s string coercion throws', () => {
    // The error message interpolates the seed, so a seed whose toString() throws
    // must still surface as RangeError, not a raw Error/TypeError.
    const badSeed = { toString: () => {
      throw new Error('seed toString throws');
    } } as unknown as number;
    expect(() => new Settlement(badSeed)).toThrow(RangeError);
  });

  it('still accepts zero and normal integer seeds', () => {
    expect(() => new Settlement(0)).not.toThrow();
    expect(() => new Settlement(42)).not.toThrow();
    expect(new Settlement(0)).toBeInstanceOf(Settlement);
  });
});
