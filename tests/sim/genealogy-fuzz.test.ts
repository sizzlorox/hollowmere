import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { Genealogy } from '../../src/sim/genealogy.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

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
      expect(() =>
        settlement.setState({ ...base, genealogy: payload as unknown[] }),
      ).toThrow(RangeError);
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
  it('keeps population and genealogy living count in sync across many seeds and years', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 42, 100, 999]) {
      const s = new Settlement(seed);
      for (let t = 0; t < 10 * TICKS_PER_YEAR; t++) {
        s.tick();
        if ((t + 1) % TICKS_PER_YEAR === 0) {
          const state = s.getState();
          const living = (state.genealogy as unknown[]).filter(isLiving).length;
          expect(state.population).toBe(living);
        }
      }
    }
  });

  it('survives extreme food exhaustion without crashing or desyncing', () => {
    const s = new Settlement(1);
    for (let t = 0; t < 5 * TICKS_PER_YEAR; t++) {
      s.tick();
    }
    const state = s.getState();
    s.setState({ ...state, food: 0 });
    for (let t = 0; t < 20 * TICKS_PER_DAY; t++) {
      s.tick();
    }
    const final = s.getState();
    const living = (final.genealogy as unknown[]).filter(isLiving).length;
    expect(final.population).toBe(living);
  });
});
