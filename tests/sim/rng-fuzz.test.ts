import { describe, it, expect } from 'vitest';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';

describe('RNG setState validation fuzz (edge cases & invalid input)', () => {
  it('rejects wrong-length state arrays', () => {
    const rng = new Xoshiro128StarStar(1);
    const badLengths: unknown[][] = [[], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6]];
    for (const state of badLengths) {
      expect(() => rng.setState(state as [number, number, number, number])).toThrow(RangeError);
    }
  });

  it('rejects non-array state inputs', () => {
    const rng = new Xoshiro128StarStar(1);
    const bad: unknown[] = [
      null,
      undefined,
      true,
      false,
      'abc',
      5,
      1.5,
      {},
      { 0: 1, 1: 2, 2: 3, 3: 4, length: 4 },
      Symbol('x'),
      1n,
    ];
    for (const state of bad) {
      expect(() => rng.setState(state as [number, number, number, number])).toThrow(RangeError);
    }
  });

  it('rejects invalid words and degenerate all-zero state', () => {
    const rng = new Xoshiro128StarStar(1);
    const bad: unknown[][] = [
      [NaN, 0, 0, 0],
      [0, NaN, 0, 0],
      [Infinity, 0, 0, 0],
      [-Infinity, 0, 0, 0],
      [-0x80000001, 0, 0, 0], // below signed int32 min
      [0, 0, 0, 0x100000000], // above uint32 max
      [1.5, 0, 0, 0],
      ['x', 0, 0, 0],
      [null, 0, 0, 0],
      [Symbol('x'), 0, 0, 0],
      [1n, 0, 0, 0],
      [0, 0, 0, 0],
      [-0, -0, -0, -0],
    ];
    for (const state of bad) {
      expect(() => rng.setState(state as [number, number, number, number])).toThrow(RangeError);
    }
  });
  it("throws RangeError (not Error) when a state word's string coercion throws", () => {
    const rng = new Xoshiro128StarStar(1);
    // The validation message interpolates the bad word, so a toString() that
    // throws must not escape as a raw Error.
    const badWord = {
      toString: () => {
        throw new Error('state word toString throws');
      },
    } as unknown as number;
    expect(() => rng.setState([0, 0, 0, badWord])).toThrow(RangeError);
  });
  it("throws RangeError (not Error) when a non-array state's string coercion throws", () => {
    const rng = new Xoshiro128StarStar(1);
    const badState = {
      toString: () => {
        throw new Error('state toString throws');
      },
    } as unknown as never;
    expect(() => rng.setState(badState)).toThrow(RangeError);
  });

  it('accepts every finite 32-bit bit pattern (signed or unsigned)', () => {
    const rng = new Xoshiro128StarStar(1);
    const good: number[][] = [
      [-0x80000000, 0, 0, 1], // signed int32 min
      [0, 0, 0, 0xffffffff], // uint32 max
      [0x7fffffff, -0x80000000, 0xffffffff, -1],
      [42, 42, 42, 42],
    ];
    for (const state of good) {
      expect(() => rng.setState(state as [number, number, number, number])).not.toThrow();
    }
  });

  it('preserves the getState() round-trip for any valid state', () => {
    const rng = new Xoshiro128StarStar(123);
    for (let i = 0; i < 50; i++) {
      const before = rng.getState();
      const expected = rng.nextUint32();
      rng.nextUint32();
      rng.nextUint32();
      rng.setState(before);
      expect(rng.getState()).toEqual(before);
      expect(rng.nextUint32()).toBe(expected);
    }
  });

  it('leaves the RNG unmodified and working after a rejected setState', () => {
    const rng = new Xoshiro128StarStar(7);
    const before = rng.getState();
    expect(() => rng.setState([1, 2, 3] as unknown as [number, number, number, number])).toThrow(RangeError);
    expect(rng.getState()).toEqual(before); // no partial mutation
    expect(Number.isNaN(rng.nextFloat())).toBe(false);
  });
});

describe('nextInt bounds validation (edge cases & invalid input)', () => {
  const rng = new Xoshiro128StarStar(1);

  it('rejects non-integer bounds: result must be an integer in [min, max]', () => {
    for (const [min, max] of [
      [0, 0.5], // can return 1, outside [0, 0.5]
      [0.5, 1.5], // returns 0.5 or 1.5, neither an integer
      [2.25, 2.25], // returns 2.25, not an integer
      [0, 1.5], // can return 1, not an integer in every draw
    ]) {
      expect(() => rng.nextInt(min, max)).toThrow(RangeError);
    }
  });

  it('rejects bounds so far apart the result would be non-finite', () => {
    expect(() => rng.nextInt(-1e308, 1e308)).toThrow(RangeError);
  });

  it('always returns a finite integer inside [min, max] for valid integer bounds', () => {
    for (let i = 0; i < 100_000; i++) {
      const v = rng.nextInt(0, 100);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
    for (let i = 0; i < 100_000; i++) {
      const v = rng.nextInt(-50, 50);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(-50);
      expect(v).toBeLessThanOrEqual(50);
    }
    expect(() => rng.nextInt(0, 0)).not.toThrow();
    expect(rng.nextInt(0, 0)).toBe(0);
    expect(() => rng.nextInt(-0x80000000, 0xffffffff)).not.toThrow();
  });

  it('keeps rejecting non-finite and reversed bounds', () => {
    expect(() => rng.nextInt(NaN, 5)).toThrow(RangeError);
    expect(() => rng.nextInt(0, Infinity)).toThrow(RangeError);
    expect(() => rng.nextInt(5, 3)).toThrow(RangeError);
    expect(() => rng.nextInt('0' as unknown as number, 5)).toThrow(RangeError);
  });
  it('rejects non-number bounds with RangeError (not TypeError)', () => {
    for (const [min, max] of [
      [Symbol('x'), 5],
      [5, Symbol('y')],
      [1n, 5],
      [5, 1n],
      [null, 5],
      [undefined, 5],
      [true, 5],
      [{}, 5],
    ]) {
      expect(() => rng.nextInt(min as number, max as number)).toThrow(RangeError);
    }
  });
  it("throws RangeError (not Error) when a bound's string coercion throws", () => {
    const rng = new Xoshiro128StarStar(1);
    // The validation message interpolates the bounds, so a toString() that
    // throws must not escape as a raw Error instead of RangeError.
    const bad = {
      toString: () => {
        throw new Error('bound toString throws');
      },
    } as unknown as number;
    expect(() => rng.nextInt(bad, 5)).toThrow(RangeError);
    expect(() => rng.nextInt(0, bad)).toThrow(RangeError);
  });
});
