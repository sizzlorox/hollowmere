import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import type { WorldState } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { setFoodPool } from '../food-pool.js';

function livingGenealogyCount(state: WorldState): number {
  return state.genealogy.filter((g: unknown) => !(g as { dead: boolean }).dead).length;
}

// Cost (docs/devlog/04-test-budget.md): one settlement year is ~12 s. This file used to
// simulate ~130 settlement-years (10 seeds x 12 years for the invariants alone). Each seed
// is now its own test, sized to the time budget, and the seed is in the test name.
const LONG = 5 * 60_000;

/** Run `seed` for `ticks`, asserting the daily invariants; returns the settlement. */
function runWithInvariants(seed: number, ticks: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < ticks; t++) {
    s.tick();
    if ((t + 1) % TICKS_PER_DAY === 0) {
      const state = s.getState();
      const population = state.population;
      expect(Number.isInteger(population) && population >= 0).toBe(true);
      expect(Number.isFinite(s.getFood()) && s.getFood() >= 0).toBe(true);
      expect(population).toBe(livingGenealogyCount(state));
      const dbc = s.getDeathsByCause();
      expect(dbc.starvation).toBeGreaterThanOrEqual(0);
      expect(dbc.cold).toBeGreaterThanOrEqual(0);
      expect(dbc.other).toBeGreaterThanOrEqual(0);
    }
  }
  return s;
}

// Seed 1 runs one full year (through the year-boundary record and tally reset); the
// record-validation test below reuses its end state. Computed once.
let seed1Year: WorldState | undefined;
const seed1AfterOneYear = (): WorldState =>
  (seed1Year ??= structuredClone(runWithInvariants(1, TICKS_PER_YEAR).getState()));

describe('settlement fuzz: edge cases and invalid input (registry change)', () => {
  it(
    'keeps invariants every day for one year (seed 1)',
    () => {
      expect(seed1AfterOneYear().records).toHaveLength(1);
    },
    LONG,
  );

  // The other seeds run 45 days each (was 12 years each).
  const FUZZ_DAYS = 45;
  for (const seed of [2, 3, 5, 8, 13, 21, 34, 55, 89]) {
    it(`keeps invariants every day (seed ${seed}, ${FUZZ_DAYS} days)`, () => {
      const s = runWithInvariants(seed, FUZZ_DAYS * TICKS_PER_DAY);
      expect(s.getTickCount()).toBe(FUZZ_DAYS * TICKS_PER_DAY);
    });
  }

  // Was every seed loaded at mid-year with a second full run as the reference. Now each
  // seed loads at a different day (20..170) and minute of the day, so the load points
  // cover early, mid-year and mid-day saves, and the original run continues as the
  // reference (ticking it after getState() is the same as a fresh run of the same seed).
  for (const [i, seed] of [1, 2, 3, 5, 8, 13].entries()) {
    const loadAt = (20 + 30 * i) * TICKS_PER_DAY + 97 * i;
    it(
      `setState round-trip preserves the serialized contract (seed ${seed}, load at tick ${loadAt})`,
      () => {
        const original = new Settlement(seed);
        for (let t = 0; t < loadAt; t++) original.tick();
        const saved = structuredClone(original.getState());

        for (let t = 0; t < 10 * TICKS_PER_DAY; t++) original.tick();

        const restored = new Settlement(seed);
        restored.setState(saved);
        for (let t = 0; t < 10 * TICKS_PER_DAY; t++) restored.tick();

        expect(restored.getState()).toEqual(original.getState());
      },
      LONG,
    );
  }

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
        setFoodPool(ctx.economy, Math.max(0, ctx.state.food - 1));
      },
    });
    // Was 3 years. The system drains 1 food a tick (1,440 a day), so the store hits zero
    // within days and the town starves; 120 days covers the starvation and well past it.
    for (let t = 0; t < 120 * TICKS_PER_DAY; t++) {
      s.tick();
      if ((t + 1) % TICKS_PER_DAY === 0) {
        expect(s.getState().population).toBeGreaterThanOrEqual(0);
        expect(s.getFood()).toBeGreaterThanOrEqual(0);
      }
    }
    // The drain really did push the town to the floor the invariant guards.
    expect(s.getFood()).toBe(0);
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
  it(
    'setState rejects a yearly record whose deaths do not equal the cause sum',
    () => {
      // Seed 1 after one year, from the shared invariant run above.
      const s = new Settlement(1);
      s.setState(structuredClone(seed1AfterOneYear()));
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
    },
    LONG,
  );
  it('serialises and restores the infant-death roll day so save/load does not re-roll', () => {
    const s = new Settlement(42);
    // Was day 180. The roll day advances once per day (even with no infants), so it is
    // set from the first day; day 30 plus a few minutes is a mid-day save.
    const loadAt = 30 * TICKS_PER_DAY + 7;
    for (let t = 0; t < loadAt; t++) s.tick();
    const saved = s.getState();
    expect(saved.lastInfantDeathDay).toBeGreaterThanOrEqual(0);
    const restored = new Settlement(42);
    restored.setState(saved);
    // Restoring must not lose the roll day: otherwise the load day would re-roll
    // infant deaths (an extra rng draw) and diverge from a continuous run.
    expect(restored.getState().lastInfantDeathDay).toBe(saved.lastInfantDeathDay);
  });
});
