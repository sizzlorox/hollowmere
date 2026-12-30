import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import type { EconomyState } from '../../src/sim/economy.js';
import { Settlement, FoodSpoilageSystem } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR, TICKS_PER_DAY } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';
import { foundingState } from '../../src/sim/town-types.js';
describe('economy: production chains', () => {
  /** Advance the economy for several days so at least one batch of each recipe completes. */
  function runDays(econ: EconomySystem, days: number, season = 0, population = 0): void {
    for (let t = 0; t < days * TICKS_PER_DAY; t++) {
      econ.tick(t, season, population, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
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
    const econ = new EconomySystem(
      2,
      new Map([
        ['ironOre', 50],
        ['charcoal', 25],
      ]),
    );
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
    const econ = new EconomySystem(
      4,
      new Map([
        ['wool', 40],
        ['leather', 20],
        ['cloth', 10],
      ]),
    );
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
    const econ = new EconomySystem(
      5,
      new Map([
        ['grain', 60],
        ['firewood', 20],
      ]),
    );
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
    const econ = new EconomySystem(
      7,
      new Map([
        ['herbs', 40],
        ['clay', 20],
      ]),
    );
    econ.addBuilding('herbalist');
    econ.addBuilding('potter');
    runDays(econ, 5);
    expect(econ.getStock('remedies')).toBeGreaterThan(0);
    expect(econ.getStock('pottery')).toBeGreaterThan(0);
    expect([...econ.exercised()]).toContain('chain: herbs→remedies');
    expect([...econ.exercised()]).toContain('chain: clay→pottery');
  });

  describe('a workshop is worked by people', () => {
    /** Flour ground in ten days by a mill with `crew(t)` people at it at minute `t`. */
    function flourFrom(crew: (t: number) => number): number {
      let now = 0;
      const econ = new EconomySystem(5, new Map([['grain', 1000]]));
      econ.addBuilding('mill');
      // 2000 mouths and a bakery that wants flour (but has no baker): the store never fills.
      econ.addBuilding('bakery');
      econ.staffedBy((typeId) => (typeId === 'mill' ? crew(now) : 0));
      for (; now < 10 * TICKS_PER_DAY; now++) econ.tick(now, 0, 2000, false, undefined, FULL_TABLE);
      return econ.getStock('flour');
    }

    it('grinds nothing with nobody at it, though the grain is there', () => {
      expect(flourFrom(() => 0)).toBe(0);
    });

    it('turns out a batch for every ticksPerBatch minutes somebody works, two people twice as much', () => {
      const { ticksPerBatch } = simData.economy.recipes.find((r) => r.outputId === 'flour')!;
      const alone = (10 * TICKS_PER_DAY) / ticksPerBatch;
      expect(Math.abs(flourFrom(() => 1) - alone)).toBeLessThanOrEqual(1);
      expect(Math.abs(flourFrom(() => 2) - 2 * alone)).toBeLessThanOrEqual(1);
      const eightHours = (t: number): number => (t % TICKS_PER_DAY < TICKS_PER_DAY / 3 ? 1 : 0);
      expect(Math.abs(flourFrom(eightHours) - alone / 3)).toBeLessThanOrEqual(1);
    });

    it('digs no clay for an empty pottery, and some for a manned one', () => {
      const clayWith = (crew: number): number => {
        const econ = new EconomySystem(5);
        econ.addBuilding('potter');
        econ.staffedBy(() => crew);
        for (let t = 0; t < TICKS_PER_DAY; t++) econ.tick(t, 0, 10, false, undefined, FULL_TABLE);
        return econ.getStock('clay') + econ.getStock('pottery');
      };
      expect(clayWith(0)).toBe(0);
      expect(clayWith(1)).toBeGreaterThan(0);
    });
  });

  describe('the workshops that cannot stand empty', () => {
    const wants = (stocks: Record<string, number>, buildings: string[], table = FULL_TABLE): string[] => {
      const econ = new EconomySystem(5, new Map(Object.entries(stocks)));
      for (const id of buildings) econ.addBuilding(id);
      return [...econ.shortWorkshops(0, 10, table)];
    };

    it('are those short of a good whose inputs lie in store', () => {
      expect(wants({ log: 50, tool: 5 }, ['woodcutter', 'smithy'])).toEqual(['woodcutter']);
      expect(wants({ iron: 5 }, ['woodcutter', 'smithy'])).toEqual(['smithy']);
      expect(wants({ iron: 5, tool: 1000 }, ['smithy'])).toEqual([]);
      expect(wants({ iron: 5 }, [])).toEqual([]);
    });

    it('include one whose crew digs its own clay or ore, but not one that waits for charcoal', () => {
      expect(wants({}, ['potter'])).toEqual(['potter']);
      expect(wants({}, ['bloomery'])).toEqual([]);
      expect(wants({ charcoal: 5 }, ['bloomery'])).toEqual(['bloomery']);
    });

    it('leave out the mill of a town on rations, which eats its grain as it is', () => {
      expect(wants({ grain: 500 }, ['mill', 'bakery'])).toEqual(['mill']);
      expect(wants({ grain: 500 }, ['mill', 'bakery'], { ...FULL_TABLE, onRations: () => true })).toEqual([]);
    });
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
      const econ = new EconomySystem(
        seed,
        new Map([
          ['log', 100],
          ['grain', 100],
        ]),
      );
      econ.addBuilding('woodcutter');
      econ.addBuilding('mill');
      for (let t = 0; t < 10 * TICKS_PER_DAY; t++) {
        econ.tick(t, t % 4, 5, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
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
    const econ = new EconomySystem(
      9,
      new Map([
        ['log', 50],
        ['tool', 3],
      ]),
    );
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
    const econ = new EconomySystem(
      11,
      new Map([
        ['log', 200],
        ['grain', 200],
        ['firewood', 50],
      ]),
    );
    econ.addBuilding('woodcutter');
    econ.addBuilding('mill');
    econ.addBuilding('bakery');
    let maxFood = 0;
    for (let t = 0; t < 3 * TICKS_PER_YEAR; t++) {
      econ.tick(t, t % 4, 8, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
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
      econ.tick(t, t % 4, 0, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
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
    const econ = new EconomySystem(
      31,
      new Map([
        ['grain', 120],
        ['firewood', 60],
        ['log', 40],
        ['tool', 2],
        ['clothing', 8],
        ['ironOre', 30],
        ['charcoal', 15],
        ['iron', 10],
        ['wool', 30],
        ['leather', 20],
        ['cloth', 10],
        ['milk', 50],
        ['herbs', 40],
        ['clay', 30],
      ]),
    );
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
      econ.tick(t, t % 4, 8, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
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
    const econ = new EconomySystem(
      1,
      new Map([
        ['grain', 100],
        ['log', 100],
        ['tool', 2],
      ]),
    );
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
    state.pastures = [{ animals: new Map([['chicken', 3]]), lastBreedSeason: null, lastFodderYear: 2.5 }];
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

  it.each([[NaN], [Infinity], [-Infinity], [1.5], [-0.5]])('rejects reputation %p', (reputation: number) => {
    const state = freshState();
    state.reputation = reputation;
    expect(() => restore(state)).toThrow(RangeError);
  });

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
    state.stocks = [
      ['grain', 100],
      ['bogus', 5],
    ];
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
    clone.tick(0, 0, 0, false, undefined, FULL_TABLE);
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
    econ.tick(0, 0, 0, false, undefined, FULL_TABLE);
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
      {
        animals: new Map([
          ['chicken', 3],
          ['sheep', 7],
        ]),
        lastBreedSeason: null,
        lastFodderYear: null,
      },
    ];
    const clone = restore(state);
    expect(clone.getState().pastures[0]?.animals.get('chicken')).toBe(3);
    expect(clone.getState().pastures[0]?.animals.get('sheep')).toBe(7);
  });
  it('rejects a non-object economy state as RangeError and leaves the economy untouched', () => {
    const clone = new EconomySystem(7, new Map([['log', 50]]));
    for (const bad of [5, 'x', null, true, [], undefined]) {
      expect(() => clone.setState(bad as unknown as EconomyState)).toThrow(RangeError);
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

describe('economy: stored food has a sink (M5: food must not grow unbounded)', () => {
  it('the food pool spoils every day, fastest in summer and slowest in winter', () => {
    const econ = new EconomySystem(1);
    const bySeason = [0, 1, 2, 3].map((s) => econ.foodPoolSpoilageKg(10_000, s));
    for (const kg of bySeason) expect(kg).toBeGreaterThan(0);
    expect(bySeason[1]).toBeGreaterThan(bySeason[0]);
    expect(bySeason[3]).toBeLessThan(bySeason[0]);
    // Proportional to the stock: a store twice the size loses twice as much.
    expect(econ.foodPoolSpoilageKg(20_000, 1)).toBeCloseTo(2 * bySeason[1], 6);
  });

  it('a cellar (cold storage) slows the loss', () => {
    const without = new EconomySystem(1);
    const withCellar = new EconomySystem(1);
    withCellar.addBuilding('cellar');
    expect(withCellar.foodPoolSpoilageKg(10_000, 1)).toBeLessThan(without.foodPoolSpoilageKg(10_000, 1));
  });

  it('never loses more than the store holds, and nothing from an empty or bad store', () => {
    const econ = new EconomySystem(1);
    for (const bad of [0, -5, NaN, Infinity]) expect(econ.foodPoolSpoilageKg(bad, 1)).toBe(0);
    expect(econ.foodPoolSpoilageKg(0.001, 1)).toBeLessThanOrEqual(0.001);
  });

  it("the settlement's daily spoilage step applies the rot to the pool the town eats from", () => {
    const economy = new EconomySystem(1, new Map([['food', 10_000]]));
    const state = foundingState(economy, 0);
    const ctx = { state, economy, clock: { season: 1 } };
    new FoodSpoilageSystem().onDay(ctx as unknown as Parameters<FoodSpoilageSystem['onDay']>[0]);
    expect(state.food).toBeCloseTo(10_000 - economy.foodPoolSpoilageKg(10_000, 1), 6);
    expect(state.food).toBeLessThan(10_000);
  });

  it("the council's board plans for mouths, not rot (M6: rot scales with the store, so counting it built farms without end)", () => {
    const settlement = new Settlement(5);
    const board = settlement.getBoardKnowledge();
    const eaten = settlement.getPopulation() * simData.settlement.foodPerPersonPerDay * 30;
    const rot = new EconomySystem(5).foodPoolSpoilageKg(settlement.getFood(), board.season) * 30;
    // The store does rot, so leaving it out of the forecast is a real choice.
    expect(rot).toBeGreaterThan(0);
    expect(board.consumptionPerMonth.get('food')).toBeCloseTo(eaten, 6);
  });

  it('a year in store with nobody eating loses a share of the food, not all of it', () => {
    const econ = new EconomySystem(1);
    let food = 10_000;
    for (let day = 0; day < 360; day++) food -= econ.foodPoolSpoilageKg(food, Math.floor(day / 90));
    expect(food).toBeLessThan(9_000);
    expect(food).toBeGreaterThan(3_000);
  });
});

describe('economy: dry and tanned goods keep (BRIEF: dry goods last)', () => {
  function storeFor(id: string, qty: number, days: number, season: number): number {
    const econ = new EconomySystem(2, new Map([[id, qty]]));
    for (let t = 0; t < days * TICKS_PER_DAY; t++)
      econ.tick(t, season, 0, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
    return econ.getStock(id);
  }

  it('grain and flour keep most of their weight through a summer in store', () => {
    // A harvest must last until it is milled or fed to the herd in winter.
    expect(storeFor('grain', 100, 90, 1)).toBeGreaterThan(50);
    expect(storeFor('flour', 100, 90, 1)).toBeGreaterThan(50);
  });

  it('tanned hide keeps from one autumn cull to the next, so the tailor can match it with cloth', () => {
    expect(storeFor('hide', 20, 90, 1)).toBeGreaterThan(18);
  });

  it('raw leather and milk still rot (only cured and dry goods keep)', () => {
    expect(storeFor('leather', 20, 90, 1)).toBeLessThan(10);
    expect(storeFor('milk', 20, 30, 1)).toBeLessThan(1);
  });
});

describe('economy: a grain field yields the data/sim.json harvest', () => {
  it('a field at full fertility harvests agriculture.fieldYieldKg of grain', () => {
    const econ = new EconomySystem(3);
    // A town with a mill and bakery whose bread needs more grain than one field
    // grows, so the farmers bring the whole crop in (economy-grain-harvest.test.ts).
    econ.addBuilding('mill');
    econ.addBuilding('bakery');
    econ.addField('grain');
    const state = econ.getState();
    econ.setState({ ...state, fields: [{ crop: 'grain', growth: 0.999, fertility: 1, plantedDay: null }] });
    // One summer day finishes the crop; the mill does not run on the daily
    // step, and the same day's spoilage takes under 1%.
    econ.tick(135 * TICKS_PER_DAY, 1, 50, true, undefined, FULL_TABLE);
    const yieldKg = simData.agriculture.fieldYieldKg;
    expect(econ.getStock('grain')).toBeGreaterThan(yieldKg * 0.99);
    expect(econ.getStock('grain')).toBeLessThanOrEqual(yieldKg);
    // The council's forecast uses the same yield.
    expect(econ.getProductionPerMonth().get('grain') ?? 0).toBeGreaterThan(0);
  });
});

describe('economy: traders restock the species the town is short of (M5)', () => {
  /** species id -> head count across every pasture. */
  function herd(econ: EconomySystem): Map<string, number> {
    const out = new Map<string, number>();
    for (const p of econ.getState().pastures) {
      for (const [s, c] of p.animals) out.set(s, (out.get(s) ?? 0) + c);
    }
    return out;
  }

  it('every trader livestock delivery goes to a species with the fewest head', () => {
    // A town that lost its sheep and cattle (wolves, livestock disease) keeps
    // only pigs and hens. A species below a pair cannot breed back, so the
    // wool and milk chains depend on what the trader brings.
    const econ = new EconomySystem(9);
    econ.addPasture();
    econ.addAnimals('pig', 6);
    econ.addAnimals('chicken', 6);
    let deliveries = 0;
    let arrivalsWhileShort = 0;
    let deliveriesWhileShort = 0;
    for (let month = 0; month < 600 && deliveries < 12; month++) {
      const before = herd(econ);
      const short = simData.livestock.species.some((s) => (before.get(s.id) ?? 0) < 2);
      if (!econ.traderVisit(month % 4)) continue;
      if (short) arrivalsWhileShort++;
      const after = herd(econ);
      const grew = [...after].filter(([s, c]) => c > (before.get(s) ?? 0)).map(([s]) => s);
      if (grew.length === 0) continue;
      deliveries++;
      if (short) deliveriesWhileShort++;
      const fewest = Math.min(...simData.livestock.species.map((s) => before.get(s.id) ?? 0));
      for (const s of grew) expect(before.get(s) ?? 0, `delivered ${s}`).toBe(fewest);
    }
    expect(deliveries).toBeGreaterThanOrEqual(6);
    // Every arriving trader brought animals while a species lacked a pair.
    // (Without that rule only ~40% of visits carry livestock, and a lost
    // species waits years for one.)
    expect(deliveriesWhileShort).toBe(arrivalsWhileShort);
    // The lost species are back as breeding pairs.
    expect(herd(econ).get('sheep') ?? 0).toBeGreaterThanOrEqual(2);
    expect(herd(econ).get('cattle') ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('a trader always brings animals while some species lacks a breeding pair', () => {
    // Across many towns that have lost a species, count trader arrivals and
    // the ones that brought livestock. A 40% roll would leave most empty-handed.
    let arrivals = 0;
    let delivered = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const econ = new EconomySystem(seed);
      econ.addPasture();
      econ.addAnimals('pig', 6);
      for (let month = 0; month < 240; month++) {
        const before = econ.getTotalAnimals();
        const lacking = simData.livestock.species.some((s) => (herd(econ).get(s.id) ?? 0) < 2);
        if (!lacking) break;
        if (!econ.traderVisit(month % 4)) continue;
        arrivals++;
        if (econ.getTotalAnimals() > before) delivered++;
      }
    }
    expect(arrivals).toBeGreaterThanOrEqual(15);
    expect(delivered).toBe(arrivals);
  });
});
