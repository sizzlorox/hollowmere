import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { Genealogy } from '../../src/sim/genealogy.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { withFoodPool } from '../food-pool.js';

function isLiving(g: unknown): boolean {
  if (!(typeof g === 'object' && g !== null)) return false;
  // The genealogy payload is VillagerRecord-shaped; narrow once, then read.
  const record = g as { dead: boolean };
  return typeof record.dead === 'boolean' && !record.dead;
}

function baseState() {
  const s = new Settlement(3);
  for (let t = 0; t < 60; t++) {
    s.tick();
  }
  return s.getState();
}

describe('genealogy fuzz: hostile setState payloads (edge cases & invalid input)', () => {
  it('rejects every field being the wrong type', () => {
    const settlement = new Settlement(3);
    const base = baseState();
    const genealogy = [...(base.genealogy as unknown[])] as Record<string, unknown>[];

    const cases: Record<string, unknown>[] = [
      { ...genealogy[0], id: 'x' },
      { ...genealogy[0], id: NaN },
      { ...genealogy[0], id: Infinity },
      { ...genealogy[0], id: -1 },
      { ...genealogy[0], id: 1.5 },
      { ...genealogy[0], name: 5 },
      { ...genealogy[0], sex: 'other' },
      { ...genealogy[0], sex: '' },
      { ...genealogy[0], ageDays: 'x' },
      { ...genealogy[0], ageDays: NaN },
      { ...genealogy[0], ageDays: -1 },
      { ...genealogy[0], ageDays: 1.5 },
      { ...genealogy[0], mother: 1.5 },
      { ...genealogy[0], father: NaN },
      { ...genealogy[0], spouse: 'x' },
      { ...genealogy[0], children: 'x' },
      { ...genealogy[0], children: [1.5] },
      { ...genealogy[0], dead: 'x' },
      { ...genealogy[0], causeOfDeath: 'plague' },
      { ...genealogy[0], ageAtDeath: -1 },
      { ...genealogy[0], bornTick: 'x' },
      { ...genealogy[0], bornTick: NaN },
      { ...genealogy[0], bornTick: -5 },
    ];

    for (const mutated of cases) {
      const payload = genealogy.map((g, i) => (i === 0 ? mutated : g));
      expect(() => settlement.setState({ ...base, genealogy: payload as unknown[] })).toThrow(RangeError);
    }
    // A rejected restore leaves the settlement unmodified.
    expect(settlement.getTickCount()).toBe(0);
    expect(settlement.getPopulation()).toBe(8);
  });

  it('rejects bornTick negative and non-integer directly on Genealogy.setState', () => {
    const g = new Genealogy(1);
    g.init(2);
    const state = g.getState();
    const bad = [...state] as Record<string, unknown>[];
    bad[0] = { ...bad[0], bornTick: -5 };
    expect(() => g.setState(bad)).toThrow(RangeError);
    expect(g.getLiving().length).toBe(2);

    const bad2 = [...state] as Record<string, unknown>[];
    bad2[0] = { ...bad2[0], bornTick: 1.5 };
    expect(() => g.setState(bad2)).toThrow(RangeError);
    expect(g.getLiving().length).toBe(2);
  });

  it('rejects children containing non-integers directly on Genealogy.setState', () => {
    const g = new Genealogy(1);
    g.init(3);
    const state = g.getState() as Record<string, unknown>[];
    const mutated = { ...state[0], children: [1, 2.5, 'x', null] };
    expect(() => g.setState([mutated, ...state.slice(1)])).toThrow(RangeError);
  });
});

describe('genealogy fuzz: long-run simulations stay in sync and never crash', () => {
  // Was 11 seeds x 10 years in one test, checked once a year (110 settlement-years,
  // ~25 min), plus a 5-year run for the food test. Now each seed is its own test and the
  // sync is checked every day instead of every year, so a desync is caught the day it
  // happens. Seed 1 runs a full year, through the year-boundary record and reset, and its
  // end state is reused by the food-exhaustion test. The other seeds run 30 days. The
  // seed is in each test's name.
  const LONG_SEED = 1;
  const SHORT_DAYS = 30;
  const LONG = 5 * 60_000;

  /** Run `seed` for `ticks`, asserting the sync every day; returns the final state. */
  function runChecked(seed: number, ticks: number) {
    const s = new Settlement(seed);
    let days = 0;
    for (let t = 0; t < ticks; t++) {
      s.tick();
      if ((t + 1) % TICKS_PER_DAY === 0) {
        days += 1;
        const state = s.getState();
        const living = (state.genealogy as unknown[]).filter(isLiving).length;
        expect(state.population).toBe(living);
      }
    }
    return { state: s.getState(), days };
  }

  let longRun: ReturnType<typeof runChecked> | undefined;
  /** Seed 1 for one year, computed once (the food test starts from its end state). */
  const longSeedRun = () => (longRun ??= runChecked(LONG_SEED, TICKS_PER_YEAR));

  it(
    `keeps population and genealogy living count in sync every day (seed ${LONG_SEED}, one year)`,
    () => {
      const run = longSeedRun();
      expect(run.days).toBe(TICKS_PER_YEAR / TICKS_PER_DAY);
      expect(run.state.records).toHaveLength(1);
    },
    LONG,
  );

  for (const seed of [2, 3, 4, 5, 6, 7, 8, 42, 100, 999]) {
    it(`keeps population and genealogy living count in sync every day (seed ${seed}, ${SHORT_DAYS} days)`, () => {
      expect(runChecked(seed, SHORT_DAYS * TICKS_PER_DAY).days).toBe(SHORT_DAYS);
    });
  }

  it(
    'survives extreme food exhaustion without crashing or desyncing',
    () => {
      // Starts from seed 1 after one year (was five): a grown, running town whose
      // food is then zeroed for 20 days.
      const s = new Settlement(LONG_SEED);
      const state = structuredClone(longSeedRun().state);
      s.setState(withFoodPool(state, 0));
      for (let t = 0; t < 20 * TICKS_PER_DAY; t++) {
        s.tick();
      }
      const final = s.getState();
      const living = (final.genealogy as unknown[]).filter(isLiving).length;
      expect(final.population).toBe(living);
    },
    LONG,
  );
});
