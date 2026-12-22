import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { init, tick, getState, villagers } from '../../src/worker/index.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

// BRIEF M1: "20 simulated years with no settlers shows plausible forest and
// animal population cycles". A world must be startable with no settlers.
describe('settlement: founding settler count', () => {
  it('starts with the tuned founders by default', () => {
    const s = new Settlement(3);
    expect(s.getState().population).toBeGreaterThan(0);
    expect(s.getVillagers().length).toBe(s.getState().population);
  });

  it('starts empty with settlers: 0 and stays empty', () => {
    const s = new Settlement(3, undefined, { settlers: 0 });
    expect(s.getState().population).toBe(0);
    expect(s.getVillagers()).toHaveLength(0);
    for (let t = 0; t < 3 * TICKS_PER_DAY; t++) s.tick();
    expect(s.getState().population).toBe(0);
    expect(s.getVillagers()).toHaveLength(0);
  });

  it('an unsettled world draws no migrants, before or after a save and load', () => {
    // Three days end before the first monthly intake. Migrants used to move into
    // the empty camp there, and the "no settlers" ecology run grew a whole town.
    const s = new Settlement(3, undefined, { settlers: 0 });
    for (let t = 0; t < 90 * TICKS_PER_DAY; t++) s.tick();
    expect(s.getPopulation()).toBe(0);
    expect(s.getGenealogyRecords()).toHaveLength(0);

    const loaded = new Settlement(3);
    loaded.setState(structuredClone(s.getState()));
    for (let t = 0; t < 90 * TICKS_PER_DAY; t++) loaded.tick();
    expect(loaded.getPopulation()).toBe(0);
    expect(loaded.getGenealogyRecords()).toHaveLength(0);
  });

  it('honours a custom founder count', () => {
    const s = new Settlement(3, undefined, { settlers: 4 });
    expect(s.getState().population).toBe(4);
    expect(s.getVillagers()).toHaveLength(4);
  });

  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    it(`rejects settlers ${String(bad)} with RangeError`, () => {
      expect(() => new Settlement(3, undefined, { settlers: bad })).toThrow(RangeError);
    });
  }
});

describe('worker init: settlers config', () => {
  it('init(seed, { settlers: 0 }) runs a world with no villagers', () => {
    init(5, { settlers: 0 });
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) tick();
    expect(getState().population).toBe(0);
    expect(villagers().filter((v) => !v.dead)).toHaveLength(0);
  });

  it('init(seed) keeps the default founders', () => {
    init(5);
    expect(getState().population).toBeGreaterThan(0);
  });

  it('rejects a non-integer settlers count with TypeError', () => {
    expect(() => init(5, { settlers: -2 })).toThrow(TypeError);
    expect(() => init(5, { settlers: 'ten' })).toThrow(TypeError);
  });
});
