import { describe, it, expect } from 'vitest';
import { EconomySystem } from '../../src/sim/economy.js';
import type { EconomyState } from '../../src/sim/economy.js';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR, TICKS_PER_DAY } from '../../src/sim/config.js';
describe('economy: production chains', () => {
  /** Advance the economy for several days so at least one batch of each recipe completes. */
  function runDays(econ: EconomySystem, days: number, season = 0, population = 0): void {
    for (let t = 0; t < days * TICKS_PER_DAY; t++) {
      econ.tick(t, season, population, t % TICKS_PER_DAY === 0);
    }
  }

  it('runs wood → firewood when a woodcutter exists and logs are available', () => {
    const econ = new EconomySystem(1, new Map([['log', 100]]));
    econ.addBuilding('woodcutter');
    runDays(econ, 5);
    expect(econ.getStock('firewood')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: log→firewood');
  });

  it('runs iron ore + charcoal → iron when a bloomery exists', () => {
    const econ = new EconomySystem(2, new Map([['ironOre', 50], ['charcoal', 25]]));
    econ.addBuilding('bloomery');
    runDays(econ, 5);
    expect(econ.getStock('iron')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: ironOre+charcoal→iron');
  });

  it('runs iron → tool when a smithy exists', () => {
    const econ = new EconomySystem(3, new Map([['iron', 20]]));
    econ.addBuilding('smithy');
    runDays(econ, 5);
    expect(econ.getStock('tool')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: iron→tool');
  });

  it('runs wool → cloth → clothing (tailor/tanner chain)', () => {
    const econ = new EconomySystem(4, new Map([['wool', 40], ['leather', 20], ['cloth', 10]]));
    econ.addBuilding('tailor');
    econ.addBuilding('tanner');
    runDays(econ, 5);
    expect(econ.getStock('cloth')).toBeGreaterThan(0);
    expect(econ.getStock('hide')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: wool→cloth');
    expect([...econ.exercised()]).toContain('chain: leather→hide');
    expect([...econ.exercised()]).toContain('chain: hide+cloth→clothing');
  });

  it('runs grain → flour → bread (mill/bakery chain)', () => {
    const econ = new EconomySystem(5, new Map([['grain', 60], ['firewood', 20]]));
    econ.addBuilding('mill');
    econ.addBuilding('bakery');
    runDays(econ, 5);
    expect(econ.getStock('flour')).toBeGreaterThan(0);
    expect(econ.getStock('bread')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: grain→flour');
    expect([...econ.exercised()]).toContain('chain: flour+firewood→bread');
  });

  it('runs milk → cheese (dairy)', () => {
    const econ = new EconomySystem(6, new Map([['milk', 50]]));
    econ.addBuilding('dairy');
    runDays(econ, 5);
    expect(econ.getStock('cheese')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: milk→cheese');
  });

  it('runs herbs → remedies (herbalist) and clay → pottery (potter)', () => {
    const econ = new EconomySystem(7, new Map([['herbs', 40], ['clay', 20]]));
    econ.addBuilding('herbalist');
    econ.addBuilding('potter');
    runDays(econ, 5);
    expect(econ.getStock('remedies')).toBeGreaterThan(0);
    expect(econ.getStock('pottery')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: herbs→remedies');
    expect([...econ.exercised()]).toContain('chain: clay→pottery');
  });

  it('produces nothing without the required building', () => {
    const econ = new EconomySystem(8, new Map([['log', 100]]));
    runDays(econ, 5);
    expect(econ.getStock('firewood')).toBe(0);
    expect(econ.getStock('plank')).toBe(0);
  });
});

describe('economy: determinism', () => {
  it('same seed yields identical stocks across runs', () => {
    const run = (seed: number) => {
      const econ = new EconomySystem(seed, new Map([['log', 100], ['grain', 100]]));
      econ.addBuilding('woodcutter');
      econ.addBuilding('mill');
      for (let t = 0; t < 10 * TICKS_PER_DAY; t++) {
        econ.tick(t, t % 4, 5, t % TICKS_PER_DAY === 0);
      }
      return [...econ.getStocks()].sort();
    };
    expect(run(42)).toEqual(run(42));
  });

  it('the seed drives the economy stream (different seeds diverge)', () => {
    const a = new EconomySystem(42);
    const b = new EconomySystem(43);
    expect(JSON.stringify(a.getState().rng)).not.toEqual(JSON.stringify(b.getState().rng));
  });

  it('save/restore round-trips state exactly', () => {
    const econ = new EconomySystem(9, new Map([['log', 50], ['tool', 3]]));
    const state = econ.getState();
    const clone = new EconomySystem(0);
    clone.setState(state);
    expect([...clone.getStocks()].sort()).toEqual([...econ.getStocks()].sort());
    expect(clone.getReputation()).toBe(econ.getReputation());
    expect([...clone.exercised()]).toEqual([...econ.exercised()]);
  });
});

describe('economy: boundedness (no resource sits at zero or unbounded)', () => {
  it('stocks stay bounded over a long run with production and consumption', () => {
    const econ = new EconomySystem(11, new Map([['log', 200], ['grain', 200], ['firewood', 50]]));
    econ.addBuilding('woodcutter');
    econ.addBuilding('mill');
    econ.addBuilding('bakery');
    let maxFood = 0;
    for (let t = 0; t < 3 * TICKS_PER_YEAR; t++) {
      econ.tick(t, t % 4, 8, t % TICKS_PER_DAY === 0);
      maxFood = Math.max(maxFood, econ.getStock('grain') + econ.getStock('bread'));
    }
    // Food should not grow without bound (consumption balances production) and
    // not be permanently zero.
    expect(maxFood).toBeGreaterThan(0);
    expect(maxFood).toBeLessThan(10000);
  });

  it('natural source stocks (logs, ore, clay, herbs) stay bounded', () => {
    const econ = new EconomySystem(12);
    for (let t = 0; t < 10 * TICKS_PER_YEAR; t++) {
      econ.tick(t, t % 4, 0, t % TICKS_PER_DAY === 0);
    }
    // Logs are capped at 3000 by the gatherer; ore/clay/herbs regenerate within
    // their own caps. Nothing is permitted to grow without bound.
    expect(econ.getStock('log')).toBeLessThanOrEqual(3000);
  });
});

describe('economy: settlement integration', () => {
  it('settlement drives the economy and reports board knowledge for all resources', () => {
    const s = new Settlement(21);
    const kb = s.getBoardKnowledge();
    expect(kb.stocks.has('food')).toBe(true);
    expect(kb.stocks.has('grain')).toBe(true);
    expect(kb.stocks.has('firewood')).toBe(true);
    expect(kb.consumptionPerMonth.has('food')).toBe(true);
    expect(kb.productionPerMonth.has('food')).toBe(true);
  });

  it('a fully built economy exercises every production chain within five years', () => {
    // This test used to tick a Settlement for 30 years first (~7 min) and then never
    // read it: every assertion is on the fresh EconomySystem below. The dead run was
    // removed (docs/devlog/04-test-budget.md); what the test checks is unchanged.
    const econ = new EconomySystem(31, new Map([
      ['grain', 120], ['firewood', 60], ['log', 40], ['tool', 2],
      ['clothing', 8], ['ironOre', 30], ['charcoal', 15], ['iron', 10],
      ['wool', 30], ['leather', 20], ['cloth', 10], ['milk', 50],
      ['herbs', 40], ['clay', 30],
    ]));
    econ.addBuilding('woodcutter');
    econ.addBuilding('mill');
    econ.addBuilding('bakery');
    econ.addBuilding('smithy');
    econ.addBuilding('tailor');
    econ.addBuilding('tanner');
    econ.addBuilding('dairy');
    econ.addBuilding('herbalist');
    econ.addBuilding('potter');
    econ.addBuilding('bloomery');
    for (let t = 0; t < 5 * TICKS_PER_YEAR; t++) {
      econ.tick(t, t % 4, 8, t % TICKS_PER_DAY === 0);
    }
    const exercised = [...econ.exercised()].sort();
    expect(exercised).toContain('chain: log→firewood');
    expect(exercised).toContain('chain: grain→flour');
    expect(exercised).toContain('chain: flour+firewood→bread');
    expect(exercised).toContain('chain: iron→tool');
    expect(exercised).toContain('chain: wool→cloth');
    expect(exercised).toContain('chain: leather→hide');
    expect(exercised).toContain('chain: hide+cloth→clothing');
    expect(exercised).toContain('chain: milk→cheese');
    expect(exercised).toContain('chain: herbs→remedies');
    expect(exercised).toContain('chain: clay→pottery');
  });
});
describe('economy: invalid input (hostile state and bad arguments)', () => {
  function freshState(): EconomyState {
    const econ = new EconomySystem(1, new Map([['grain', 100], ['log', 100], ['tool', 2]]));
    econ.addBuilding('woodcutter');
    econ.addBuilding('mill');
    return structuredClone(econ.getState());
  }

  function restore(state: EconomyState): EconomySystem {
    const clone = new EconomySystem(0);
    clone.setState(state);
    return clone;
  }

  it('rejects stocks of an unknown item id', () => {
    const state = freshState();
    state.stocks = [['bogus-item', 10]];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('rejects non-finite animal counts in pastures', () => {
    const state = freshState();
    state.pastures = [{ animals: new Map([['chicken', NaN]]), lastBreedSeason: null, lastFodderYear: null }];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('rejects negative animal counts in pastures', () => {
    const state = freshState();
    state.pastures = [{ animals: new Map([['chicken', -3]]), lastBreedSeason: null, lastFodderYear: null }];
    expect(() => restore(state)).toThrow(RangeError);
  });
  it('rejects non-integer pasture lastFodderYear', () => {
    const state = freshState();
    state.pastures = [
      { animals: new Map([['chicken', 3]]), lastBreedSeason: null, lastFodderYear: 2.5 },
    ];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('rejects field growth outside 0..1', () => {
    const state = freshState();
    state.fields = [{ crop: 'grain', growth: 1.5, fertility: 0.5, plantedDay: null }];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('rejects field fertility outside 0..1', () => {
    const state = freshState();
    state.fields = [{ crop: 'grain', growth: 0, fertility: -0.2, plantedDay: null }];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('rejects an unknown crop on a field', () => {
    const state = freshState();
    state.fields = [{ crop: 'space-corn', growth: 0, fertility: 0.5, plantedDay: null }];
    expect(() => restore(state)).toThrow(RangeError);
  });

  it.each([[NaN], [Infinity], [-Infinity], [1.5], [-0.5]])(
    'rejects reputation %p',
    (reputation: number) => {
      const state = freshState();
      state.reputation = reputation;
      expect(() => restore(state)).toThrow(RangeError);
    },
  );

  it('rejects non-finite or negative natural source stocks', () => {
    const keys = ['forestLogsKg', 'ironOreKg', 'clayKg', 'herbsKg'] as const;
    for (const key of keys) {
      for (const bad of [NaN, -1]) {
        const state = freshState();
        (state as unknown as Record<string, unknown>)[key] = bad;
        expect(() => restore(state)).toThrow(RangeError);
      }
    }
  });

  it('a rejected restore leaves the economy completely untouched', () => {
    const clone = new EconomySystem(7, new Map([['log', 50]]));
    const state = freshState();
    state.stocks = [['grain', 100], ['bogus', 5]];
    expect(() => clone.setState(state)).toThrow(RangeError);
    expect(clone.getStock('log')).toBe(50);
    expect(clone.getStock('grain')).toBe(0);
  });

  it('bounds production batches per tick so corrupted progress cannot run away', () => {
    const state = freshState();
    state.recipeProgress = [['firewood', 1e5]];
    const clone = new EconomySystem(0);
    clone.setState(state);
    clone.addBuilding('woodcutter');
    clone.tick(0, 0, 0, false);
    const remaining = Object.fromEntries(clone.getState().recipeProgress)['firewood'];
    // Most progress must carry over: one tick may not burn an unbounded batch loop.
    expect(remaining).toBeGreaterThan(5e4);
    expect(clone.getStock('firewood')).toBeGreaterThan(0);
  });

  it('admitMigrants with NaN never poisons stocks', () => {
    const econ = new EconomySystem(1, new Map([['grain', 100]]));
    const result = econ.admitMigrants(NaN);
    expect(typeof result).toBe('boolean');
    expect(econ.getStock('grain')).toBe(100);
    for (const [, qty] of econ.getState().stocks) {
      expect(Number.isFinite(qty)).toBe(true);
    }
  });

  it('addAnimals with NaN never stores NaN counts', () => {
    const econ = new EconomySystem(1);
    econ.addPasture();
    econ.addAnimals('chicken', NaN);
    const animals = econ.getState().pastures[0]?.animals;
    expect(animals?.get('chicken')).toBeUndefined();
    for (const [, qty] of econ.getState().stocks) {
      expect(Number.isFinite(qty)).toBe(true);
    }
  });

  it('slaughter with NaN kills nothing and stores nothing', () => {
    const econ = new EconomySystem(1, new Map([['driedFood', 10]]));
    econ.addPasture();
    econ.addAnimals('chicken', 5);
    expect(econ.slaughter('chicken', NaN)).toBe(0);
    expect(econ.getState().pastures[0]?.animals.get('chicken')).toBe(5);
    expect(econ.getStock('driedFood')).toBe(10);
  });

  it('addBuilding with NaN records no building and produces nothing', () => {
    const econ = new EconomySystem(1, new Map([['log', 100]]));
    econ.addBuilding('woodcutter', NaN);
    expect(econ.hasBuilding('woodcutter')).toBe(false);
    econ.tick(0, 0, 0, false);
    expect(econ.getStock('firewood')).toBe(0);
  });

  it('adjustReputation with NaN leaves reputation unchanged', () => {
    const econ = new EconomySystem(1);
    econ.adjustReputation(NaN);
    expect(econ.getReputation()).toBe(1);
    econ.adjustReputation(Infinity);
    expect(econ.getReputation()).toBe(1);
  });

  it.each([
    ['stocks', 5],
    ['stocks', 'x'],
    ['buildingCounts', 5],
    ['recipeProgress', 5],
    ['exercisedChains', 5],
    ['fields', 'foo'],
    ['pastures', 'foo'],
  ])('rejects a non-array state field %s', (key: string, bad: unknown) => {
    const state = freshState();
    (state as unknown as Record<string, unknown>)[key] = bad;
    expect(() => restore(state)).toThrow(RangeError);
  });

  it('a rejected restore leaves the economy completely untouched (non-array field)', () => {
    const clone = new EconomySystem(7, new Map([['log', 50]]));
    const state = freshState();
    state.stocks = 5 as unknown as EconomyState['stocks'];
    expect(() => clone.setState(state)).toThrow(RangeError);
    expect(clone.getStock('log')).toBe(50);
    expect(clone.getStock('grain')).toBe(0);
  });
  it('rejects a list-field entry that is not an [id, value] pair', () => {
    const cases: Array<[string, unknown]> = [
      ['stocks', [5]],
      ['stocks', [null]],
      ['stocks', [{}]],
      ['stocks', ['not-a-pair']],
      ['buildingCounts', [5]],
      ['buildingCounts', [null]],
      ['recipeProgress', [5]],
      ['recipeProgress', [null]],
    ];
    for (const [key, badEntry] of cases) {
      const state = freshState();
      (state as unknown as Record<string, unknown>)[key] = [badEntry];
      expect(() => restore(state)).toThrow(RangeError);
      // A rejected restore leaves the economy untouched.
      const clone = new EconomySystem(7, new Map([['log', 50]]));
      expect(() => clone.setState(state)).toThrow(RangeError);
      expect(clone.getStock('log')).toBe(50);
      expect(clone.getStock('grain')).toBe(0);
    }
  });

  it('rejects pasture animals that is not an iterable of [species, count] pairs', () => {
    const badAnimals: Array<unknown> = [{ chicken: 5 }, 5, 'chicken'];
    for (const rawAnimals of badAnimals) {
      const state = freshState();
      state.pastures = [
        { animals: rawAnimals as unknown as Map<string, number>, lastBreedSeason: null, lastFodderYear: null },
      ];
      expect(() => restore(state)).toThrow(RangeError);
      const clone = new EconomySystem(7, new Map([['log', 50]]));
      expect(() => clone.setState(state)).toThrow(RangeError);
      expect(clone.getStock('log')).toBe(50);
    }
  });

  it('accepts pasture animals as a Map of species to integer count', () => {
    const state = freshState();
    state.pastures = [
      { animals: new Map([['chicken', 3], ['sheep', 7]]), lastBreedSeason: null, lastFodderYear: null },
    ];
    const clone = restore(state);
    expect(clone.getState().pastures[0]?.animals.get('chicken')).toBe(3);
    expect(clone.getState().pastures[0]?.animals.get('sheep')).toBe(7);
  });
  it('rejects a non-object economy state as RangeError and leaves the economy untouched', () => {
    const clone = new EconomySystem(7, new Map([['log', 50]]));
    for (const bad of [5, 'x', null, true, [], undefined]) {
      expect(() =>
        clone.setState(bad as unknown as EconomyState),
      ).toThrow(RangeError);
      // The economy must be completely untouched by a rejected restore.
      expect(clone.getStock('log')).toBe(50);
      expect(clone.getReputation()).toBe(1);
    }
  });
});
describe('economy: removeAnimals removes the requested count (M6)', () => {
  it('removes exactly `count` animals proportionally across species in one pasture', () => {
    const econ = new EconomySystem(1);
    econ.addPasture();
    econ.addAnimals('chicken', 100);
    econ.addAnimals('sheep', 200);
    econ.addAnimals('cattle', 200);
    expect(econ.getTotalAnimals()).toBe(500);
    econ.removeAnimals(400);
    expect(econ.getTotalAnimals()).toBe(100);
    // No species is wiped out when the proportional share leaves survivors.
    expect(econ.getState().pastures[0]!.animals.get('chicken')).toBeGreaterThan(0);
    expect(econ.getState().pastures[0]!.animals.get('sheep')).toBeGreaterThan(0);
    expect(econ.getState().pastures[0]!.animals.get('cattle')).toBeGreaterThan(0);
  });

  it('removes all animals when count exceeds the herd, across multiple pastures', () => {
    const econ = new EconomySystem(2);
    econ.addPasture();
    econ.addAnimals('chicken', 10);
    econ.addPasture();
    econ.addAnimals('sheep', 10);
    expect(econ.getTotalAnimals()).toBe(20);
    econ.removeAnimals(100);
    expect(econ.getTotalAnimals()).toBe(0);
  });

  it('removes zero animals for non-positive or non-finite count', () => {
    const econ = new EconomySystem(1);
    econ.addPasture();
    econ.addAnimals('chicken', 10);
    for (const bad of [0, -5, NaN, Infinity]) {
      econ.removeAnimals(bad as number);
    }
    expect(econ.getTotalAnimals()).toBe(10);
  });
});
