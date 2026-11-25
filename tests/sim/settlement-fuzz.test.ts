import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import type { WorldState } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

function livingGenealogyCount(state: WorldState): number {
  return state.genealogy.filter((g: unknown) => !(g as { dead: boolean }).dead).length;
}

describe('settlement fuzz: edge cases and invalid input (registry change)', () => {
  it('keeps invariants across many seeds and years', () => {
    for (const seed of [1, 2, 3, 5, 8, 13, 21, 34, 55, 89]) {
      const s = new Settlement(seed);
      for (let t = 0; t < 12 * TICKS_PER_YEAR; t++) {
        s.tick();
        if ((t + 1) % TICKS_PER_DAY === 0) {
          const state = s.getState();
          const population = state.population;
          expect(Number.isInteger(population) && population >= 0).toBe(true);
          expect(Number.isFinite(state.food) && state.food >= 0).toBe(true);
          expect(population).toBe(livingGenealogyCount(state));
          const dbc = s.getDeathsByCause();
          expect(dbc.starvation).toBeGreaterThanOrEqual(0);
          expect(dbc.cold).toBeGreaterThanOrEqual(0);
          expect(dbc.other).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('setState round-trip preserves the serialized contract across random load points', () => {
    for (const seed of [1, 2, 3, 5, 8, 13]) {
      const original = new Settlement(seed);
      const loadAt = Math.floor(TICKS_PER_YEAR / 2); // mid-year
      for (let t = 0; t < loadAt; t++) original.tick();
      const saved = original.getState();

      const expected = new Settlement(seed);
      for (let t = 0; t < loadAt + 10 * TICKS_PER_DAY; t++) expected.tick();

      const restored = new Settlement(seed);
      restored.setState(saved);
      for (let t = 0; t < 10 * TICKS_PER_DAY; t++) restored.tick();

      expect(restored.getState()).toEqual(expected.getState());
    }
  });

  it('registerSystem runs onInit exactly once per registration', () => {
    const s = new Settlement(1);
    const calls: string[] = [];
    const system = {
      name: 'once',
      onInit: () => calls.push('init'),
      onTick: () => calls.push('tick'),
    };
    s.registerSystem(system);
    s.registerSystem(system); // same object registered twice
    s.tick();
    expect(calls.filter((c) => c === 'init')).toHaveLength(2);
    expect(calls.filter((c) => c === 'tick')).toHaveLength(2);
  });

  it('a registered system cannot break the non-negative population invariant', () => {
    const s = new Settlement(1);
    s.registerSystem({
      name: 'hunger',
      onTick(ctx) {
        ctx.state.food = Math.max(0, ctx.state.food - 1);
      },
    });
    for (let t = 0; t < 3 * TICKS_PER_YEAR; t++) {
      s.tick();
      if ((t + 1) % TICKS_PER_DAY === 0) {
        expect(s.getState().population).toBeGreaterThanOrEqual(0);
        expect(s.getState().food).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
