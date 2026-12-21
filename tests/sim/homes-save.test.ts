import { describe, expect, it } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { loadKey, readHomesSave, saveKey } from '../../src/sim/homes-save.js';

describe('homes save', () => {
  it('reads a valid save and leaves older saves undefined', () => {
    expect(readHomesSave(undefined, 2)).toBeUndefined();
    expect(readHomesSave({ of: [0, null], population: null, houses: 3, standing: '10' }, 2)).toEqual({
      of: [0, null],
      population: null,
      houses: 3,
      standing: '10',
    });
  });

  it('rejects a save that does not match the genealogy or is malformed', () => {
    expect(() => readHomesSave({ of: [0], population: 1, houses: 1, standing: '' }, 2)).toThrow(RangeError);
    expect(() => readHomesSave({ of: [-1, 0], population: 1, houses: 1, standing: '' }, 2)).toThrow(RangeError);
    expect(() => readHomesSave({ of: [0, 0], population: 1.5, houses: 1, standing: '' }, 2)).toThrow(RangeError);
    expect(() => readHomesSave({ of: [0, 0], population: 1, houses: 1, standing: 'x' }, 2)).toThrow(RangeError);
  });

  it('keeps a forced rebalance (NaN) across the save', () => {
    expect(loadKey(saveKey(NaN))).toBeNaN();
    expect(loadKey(saveKey(7))).toBe(7);
  });

  it('restores every villager home a settlement saved', () => {
    const a = new Settlement(42);
    for (let i = 0; i < 1500; i++) a.tick();
    const saved = a.getState();
    expect(saved.homes?.of.some((h) => h !== null)).toBe(true);
    const b = new Settlement(7);
    b.setState(saved);
    expect(b.getState().homes).toEqual(saved.homes);
  });
});
