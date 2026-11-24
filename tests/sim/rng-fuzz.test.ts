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
    const bad: unknown[] = [null, undefined, true, false, 'abc', 5, 1.5, {}, { 0: 1, 1: 2, 2: 3, 3: 4, length: 4 }, Symbol('x'), 1n];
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

  it('accepts every finite 32-bit bit pattern (signed or unsigned)', () => {
    const rng = new Xoshiro128StarStar(1);
    const good: number[][] = [
      [-0x80000000, 0, 0, 1], // signed int32 min
      [0, 0, 0, 0xffffffff],   // uint32 max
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
