/**
 * A villager waiting behind an occupied tile counts the ticks it has waited
 * (movement.ts BLOCKED_PATIENCE). The count is saved: a loaded villager that
 * forgot it waited longer than in the continuous run, and the town diverged
 * (tests/ui/controls.test.ts save-then-load hash, once a hunter walked).
 */
import { describe, it, expect } from 'vitest';
import { generateWorld } from '../../src/sim/worldgen.js';
import { Settlement } from '../../src/sim/settlement.js';

const world = generateWorld(42);

describe('settlement save: blocked-wait ticks', () => {
  it('round-trips each villager\'s wait count through getState/setState', () => {
    const s = new Settlement(42, world);
    const state = s.getState();
    const n = state.blockedWaits!.length;
    expect(n).toBe(s.getPopulation());
    const waits = state.blockedWaits!.map((_, i) => i % 3);
    s.setState({ ...state, blockedWaits: waits });
    expect(s.getState().blockedWaits).toEqual(waits);
  });

  it('forgets the waits of the run it replaces', () => {
    const s = new Settlement(42, world);
    const state = s.getState();
    s.setState({ ...state, blockedWaits: state.blockedWaits!.map(() => 2) });
    s.setState({ ...state, blockedWaits: undefined });
    expect(s.getState().blockedWaits!.every((t) => t === 0)).toBe(true);
  });

  it('rejects a corrupted wait list', () => {
    const s = new Settlement(42, world);
    const state = s.getState();
    expect(() => s.setState({ ...state, blockedWaits: [1] })).toThrow(RangeError);
    expect(() => s.setState({ ...state, blockedWaits: state.blockedWaits!.map(() => -1) })).toThrow(RangeError);
  });
});
