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

  it('setState rejects invalid weatherRng without mutating the world', () => {
    const s = new Settlement(1);
    for (let t = 0; t < 50; t++) s.tick();
    const saved = s.getState();

    const s2 = new Settlement(1);
    for (let t = 0; t < 500; t++) s2.tick();
    const differentRng = s2.getState().rng;

    const badWeatherVectors: unknown[] = [
      [0, 0, 0, 0], // degenerate all-zero xoshiro stream
      [1, 2, 3], // wrong length
      [1, 2, 3, 4.5], // non-integer word
      [1, 2, 3, 0x1_0000_0000], // word outside 32-bit range
    ];

    for (const weatherRng of badWeatherVectors) {
      // Intentionally malformed input: weatherRng is not a valid xoshiro state
      // vector, so the restored object is not a well-typed WorldState.
      const state = { ...saved, rng: differentRng, weatherRng } as WorldState;

      expect(() => s.setState(state)).toThrow(RangeError);

      // A rejected restore leaves every sub-system untouched: the main rng (and
      // the full snapshot) must still match the pre-load state.
      expect(s.getState().rng).toEqual(saved.rng);
      expect(s.getState()).toEqual(saved);
    }

    // A hostile accessor must surface as RangeError, never a raw Error, and
    // must not mutate the world.
    const hostile = { ...saved, rng: differentRng };
    Object.defineProperty(hostile, 'weatherRng', {
      get() {
        throw new Error('hostile weatherRng accessor');
      },
    });
    expect(() => s.setState(hostile)).toThrow(RangeError);
    expect(s.getState()).toEqual(saved);
  });
  it('setState rejects a yearly record whose deaths do not equal the cause sum', () => {
    const s = new Settlement(1);
    for (let t = 0; t < TICKS_PER_YEAR; t++) s.tick();
    const saved = s.getState();
    expect(saved.records.length).toBeGreaterThan(0);

    const baseRecord = saved.records[0];
    // deaths must equal starvation + cold + other; deliberately break it.
    const badRecord = {
      ...baseRecord,
      deaths: baseRecord.deaths + 5,
      deathsByCause: { starvation: 0, cold: 0, other: 0 },
    };
    const state = { ...saved, records: [badRecord] } as WorldState;

    expect(() => s.setState(state)).toThrow(RangeError);
    // A rejected restore leaves the settlement untouched.
    expect(s.getState()).toEqual(saved);
  });
  it('serialises and restores the infant-death roll day so save/load does not re-roll', () => {
    const s = new Settlement(42);
    const loadAt = Math.floor(TICKS_PER_YEAR / 2); // day 180
    for (let t = 0; t < loadAt; t++) s.tick();
    const saved = s.getState();
    // The roll day advances once per day (even with no infants), so by day 180 it is set.
    expect(saved.lastInfantDeathDay).toBeGreaterThanOrEqual(0);
    const restored = new Settlement(42);
    restored.setState(saved);
    // Restoring must not lose the roll day: otherwise the load day would re-roll
    // infant deaths (an extra rng draw) and diverge from a continuous run.
    expect(restored.getState().lastInfantDeathDay).toBe(saved.lastInfantDeathDay);
  });
});
