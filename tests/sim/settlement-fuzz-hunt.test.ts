import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import type { WorldState } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

function livingGenealogyCount(state: WorldState): number {
  return state.genealogy.filter((g: unknown) => !(g as { dead: boolean }).dead).length;
}

function withField(saved: WorldState, key: string, value: unknown): WorldState {
  // Test-harness boundary: inject an invalid value for one field to probe
  // validation. `saved` is a genuine WorldState; the cast names the intent.
  const mutated = { ...saved, [key]: value } as WorldState;
  return mutated;
}

describe('settlement fuzz hunt: infant-death roll day edge cases and invalid input', () => {
  it('setState rejects every malformed lastInfantDeathDay without mutating', () => {
    const s = new Settlement(1);
    for (let t = 0; t < 5 * TICKS_PER_DAY; t++) s.tick();
    const saved = s.getState();
    const currentDay = Math.floor(saved.tickCount / TICKS_PER_DAY);

    const bad: unknown[] = [
      NaN,
      Infinity,
      -Infinity,
      1.5,
      -2,
      currentDay + 1,
      'foo',
      null,
      true,
      { valueOf: () => 0 },
      Object.defineProperty({}, 'lastInfantDeathDay', {
        get() {
          throw new Error('hostile lastInfantDeathDay accessor');
        },
      }),
    ];

    for (const value of bad) {
      const state = withField(saved, 'lastInfantDeathDay', value);
      expect(() => s.setState(state)).toThrow(RangeError);
      expect(s.getState()).toEqual(saved);
    }
  });

  it('setState accepts boundary lastInfantDeathDay values (-1, 0, currentDay)', () => {
    const s = new Settlement(7);
    for (let t = 0; t < 3 * TICKS_PER_DAY; t++) s.tick();
    const saved = s.getState();
    const currentDay = Math.floor(saved.tickCount / TICKS_PER_DAY);

    for (const value of [-1, 0, currentDay]) {
      const state = withField(saved, 'lastInfantDeathDay', value);
      expect(() => s.setState(state)).not.toThrow();
      expect(s.getState().lastInfantDeathDay).toBe(value);
    }
  });

  it('save/load mid-year keeps population and genealogy in sync with a continuous run', () => {
    const seed = 42;
    const total = TICKS_PER_YEAR; // 1 year
    const loadAt = Math.floor(total / 2); // day 180

    const original = new Settlement(seed);
    for (let t = 0; t < total; t++) original.tick();
    const expected = original.getState();

    const probe = new Settlement(seed);
    for (let t = 0; t < loadAt; t++) probe.tick();
    const saved = probe.getState();

    const restored = new Settlement(seed);
    restored.setState(saved);
    for (let t = 0; t < total - loadAt; t++) restored.tick();
    const actual = restored.getState();

    // The defect: rebuildWorldFromGenealogy reshuffled every home round-robin on
    // restore, moving children out of their mother's home. That changed
    // homeHasSpace and therefore conception, so a restored town diverged from a
    // continuous run (extra birth: population 11 vs 10 at year end).
    expect(actual.population).toBe(expected.population);
    expect(actual.population).toBe(livingGenealogyCount(actual));
    expect(actual.birthsThisYear).toBe(expected.birthsThisYear);
    expect(actual.deathsThisYear).toBe(expected.deathsThisYear);
    expect(livingGenealogyCount(actual)).toBe(livingGenealogyCount(expected));
  });
});
