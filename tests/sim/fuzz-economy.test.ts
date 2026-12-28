import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import type { EconomyState } from '../../src/sim/economy.js';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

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

function isFiniteState(econ: EconomySystem): boolean {
  for (const [, qty] of econ.getState().stocks) {
    if (!Number.isFinite(qty)) return false;
  }
  for (const p of econ.getState().pastures) {
    for (const [, c] of p.animals) {
      if (!Number.isFinite(c)) return false;
    }
  }
  return Number.isFinite(econ.getReputation());
}

describe('economy: fuzz hostile/restored state via setState', () => {
  it('never throws a non-RangeError and never leaves NaN/Inf for mutated scalar fields', () => {
    const scalars: Array<[string, unknown]> = [
      ['reputation', NaN],
      ['reputation', Infinity],
      ['reputation', -Infinity],
      ['reputation', 1.5],
      ['reputation', -0.5],
      ['reputation', '1'],
      ['forestLogsKg', NaN],
      ['forestLogsKg', Infinity],
      ['forestLogsKg', -1],
      ['forestLogsKg', 'x'],
      ['ironOreKg', NaN],
      ['ironOreKg', Infinity],
      ['ironOreKg', -1],
      ['clayKg', NaN],
      ['clayKg', Infinity],
      ['clayKg', -1],
      ['herbsKg', NaN],
      ['herbsKg', Infinity],
      ['herbsKg', -1],
    ];
    for (const [key, bad] of scalars) {
      const state = freshState();
      (state as unknown as Record<string, unknown>)[key] = bad;
      let threw: unknown = null;
      try {
        restore(state);
      } catch (e) {
        threw = e;
      }
      // A hostile scalar must be rejected as RangeError, never a raw TypeError/Error,
      // and the economy must stay untouched.
      if (threw !== null) {
        expect(threw).toBeInstanceOf(RangeError);
        const untouched = new EconomySystem(7, new Map([['log', 50]]));
        expect(() => untouched.setState(state)).toThrow(RangeError);
        expect(untouched.getStock('log')).toBe(50);
        expect(untouched.getStock('grain')).toBe(0);
      } else {
        // If accepted, the resulting state must be sane.
        const econ = restore(state);
        expect(isFiniteState(econ)).toBe(true);
      }
    }
  });

  it('never throws a non-RangeError and stays atomic for mutated list fields', () => {
    // null/undefined means empty (accepted); anything else must be an array.
    const acceptedNull: Array<[string, unknown]> = [
      ['stocks', null],
      ['buildingCounts', null],
      ['recipeProgress', null],
      ['exercisedChains', null],
      ['pastures', null],
    ];
    for (const [key, bad] of acceptedNull) {
      const state = freshState();
      (state as unknown as Record<string, unknown>)[key] = bad;
      const econ = restore(state);
      expect(isFiniteState(econ)).toBe(true);
    }

    const rejected: Array<[string, unknown]> = [
      ['stocks', 5],
      ['stocks', 'x'],
      ['buildingCounts', 5],
      ['buildingCounts', 'x'],
      ['recipeProgress', 5],
      ['recipeProgress', 'x'],
      ['exercisedChains', 5],
      ['exercisedChains', 'x'],
      ['fields', 'foo'],
      ['pastures', 'foo'],
    ];
    for (const [key, bad] of rejected) {
      const state = freshState();
      (state as unknown as Record<string, unknown>)[key] = bad;
      expect(() => restore(state)).toThrow(RangeError);
      const untouched = new EconomySystem(7, new Map([['log', 50]]));
      expect(() => untouched.setState(state)).toThrow(RangeError);
      expect(untouched.getStock('log')).toBe(50);
    }
  });

  it('never throws a non-RangeError for mutated list entries', () => {
    const entries: Array<[string, unknown]> = [
      ['stocks', [5]],
      ['stocks', [null]],
      ['stocks', [{}]],
      ['stocks', ['not-a-pair']],
      ['stocks', [['grain', 'ten']]],
      ['stocks', [['grain', NaN]]],
      ['stocks', [['grain', -1]]],
      ['stocks', [['bogus', 10]]],
      ['stocks', [['grain', Infinity]]],
      ['buildingCounts', [5]],
      ['buildingCounts', [null]],
      ['buildingCounts', [['woodcutter', 'one']]],
      ['buildingCounts', [['woodcutter', -1]]],
      ['buildingCounts', [['woodcutter', Infinity]]],
      ['recipeProgress', [5]],
      ['recipeProgress', [null]],
      ['recipeProgress', [['firewood', 'fast']]],
      ['recipeProgress', [['firewood', -1]]],
      ['recipeProgress', [['firewood', Infinity]]],
      ['recipeProgress', [['bogus', 10]]],
    ];
    for (const [key, badEntry] of entries) {
      const state = freshState();
      (state as unknown as Record<string, unknown>)[key] = [badEntry];
      expect(() => restore(state)).toThrow(RangeError);
    }
  });

  it('never throws a non-RangeError for mutated field entries', () => {
    const fields: Array<unknown> = [
      { crop: 'grain', growth: NaN, fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: Infinity, fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: 1.5, fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: -0.5, fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: 0.5, fertility: NaN, plantedDay: null },
      { crop: 'grain', growth: 0.5, fertility: 1.5, plantedDay: null },
      { crop: 'grain', growth: 0.5, fertility: -0.5, plantedDay: null },
      { crop: 'space-corn', growth: 0.5, fertility: 0.5, plantedDay: null },
      { crop: '', growth: 0.5, fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: 0.5, fertility: 0.5, plantedDay: NaN },
      { crop: 'grain', growth: 0.5, fertility: 0.5, plantedDay: -1 },
      { crop: 'grain', growth: 0.5, fertility: 0.5, plantedDay: Infinity },
      { crop: 'grain', growth: 'ripe', fertility: 0.5, plantedDay: null },
      { crop: 'grain', growth: 0.5, fertility: 'rich', plantedDay: null },
      5,
      'x',
      null,
    ];
    for (const f of fields) {
      const state = freshState();
      state.fields = [f as never];
      expect(() => restore(state)).toThrow(RangeError);
    }
  });

  it('never throws a non-RangeError for mutated pasture entries', () => {
    const pastures: Array<unknown> = [
      { animals: new Map([['chicken', NaN]]), lastBreedSeason: null },
      { animals: new Map([['chicken', Infinity]]), lastBreedSeason: null },
      { animals: new Map([['chicken', -3]]), lastBreedSeason: null },
      { animals: new Map([['chicken', 3.5]]), lastBreedSeason: null },
      { animals: new Map([['bogus', 5]]), lastBreedSeason: null },
      { animals: new Map([['chicken', 5]]), lastBreedSeason: NaN },
      { animals: new Map([['chicken', 5]]), lastBreedSeason: -1 },
      { animals: new Map([['chicken', 5]]), lastBreedSeason: Infinity },
      { animals: { chicken: 5 }, lastBreedSeason: null },
      { animals: 5, lastBreedSeason: null },
      { animals: 'chicken', lastBreedSeason: null },
      5,
      'x',
      null,
    ];
    for (const p of pastures) {
      const state = freshState();
      state.pastures = [p as never];
      expect(() => restore(state)).toThrow(RangeError);
    }
  });
});

describe('economy: fuzz tick with edge season / population / dayChanged', () => {
  it('tick does not throw or corrupt stocks for extreme season / population / dayChanged', () => {
    const cases: Array<[number, number, number, unknown]> = [
      [-1, 0, 0, false],
      [4, 0, 0, false],
      [5, 0, 0, false],
      [NaN, 0, 0, false],
      [Infinity, 0, 0, false],
      [3, -1, 0, true],
      [3, NaN, 0, true],
      [3, Infinity, 0, true],
      [3, 0, -1, true],
      [3, 0, NaN, true],
      [3, 0, Infinity, true],
      [3, 0, 0, NaN],
      [3, 0, 0, Infinity],
    ];
    for (const [season, population, , dayChanged] of cases) {
      const econ = new EconomySystem(
        1,
        new Map([
          ['grain', 1000],
          ['log', 1000],
          ['tool', 10],
          ['firewood', 1000],
        ]),
      );
      econ.addBuilding('woodcutter');
      econ.addBuilding('mill');
      let summary: unknown = null;
      try {
        summary = econ.tick(0, season, population, dayChanged as boolean, undefined, FULL_TABLE);
      } catch (e) {
        expect.fail(`tick threw ${(e as Error).constructor.name}: ${(e as Error).message}`);
      }
      // tick must not corrupt stocks even for extreme/invalid inputs; the
      // settlement itself only ever passes finite population, so summary values
      // are finite in real usage. The invariant that matters: no crash and no
      // corrupted stock.
      void summary;
      expect(isFiniteState(econ)).toBe(true);
    }
  });
});

describe('economy: fuzz mutator arguments', () => {
  it.each([
    ['slaughter', 'chicken', NaN],
    ['slaughter', 'chicken', Infinity],
    ['slaughter', 'chicken', -3],
    ['slaughter', 'chicken', 3.5],
    ['slaughter', 'bogus', 5],
    ['addAnimals', 'chicken', NaN],
    ['addAnimals', 'chicken', Infinity],
    ['addAnimals', 'chicken', -3],
    ['addAnimals', 'bogus', 5],
    ['admitMigrants', NaN],
    ['admitMigrants', Infinity],
    ['admitMigrants', -3],
    ['addBuilding', 'woodcutter', NaN],
    ['addBuilding', 'woodcutter', Infinity],
    ['addBuilding', 'woodcutter', -3],
    ['addBuilding', 'bogus', 5],
    ['adjustReputation', NaN],
    ['adjustReputation', Infinity],
    ['adjustReputation', -Infinity],
    ['adjustReputation', 1e9],
    ['plantField', 0, 'grain', -1],
    ['plantField', 0, 'grain', 12],
    ['plantField', 0, 'grain', NaN],
    ['plantField', 0, 'bogus', 0],
    ['plantField', -1, 'grain', 0],
    ['plantField', 999, 'grain', 0],
  ])('mutator %s with args %s does not throw or store NaN/Inf', (method, ...args) => {
    const econ = new EconomySystem(
      1,
      new Map([
        ['grain', 100],
        ['log', 100],
        ['driedFood', 10],
      ]),
    );
    econ.addPasture();
    econ.addAnimals('chicken', 5);
    econ.addBuilding('woodcutter');
    econ.addBuilding('mill');
    let threw = false;
    try {
      const fn = ((econ as unknown as Record<string, unknown>)[method] as (...a: unknown[]) => unknown).bind(econ);
      fn(...args);
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
    expect(isFiniteState(econ)).toBe(true);
    // No NaN/Inf anywhere in stocks.
    for (const [, qty] of econ.getState().stocks) {
      expect(Number.isFinite(qty)).toBe(true);
      expect(qty).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('economy: long settlement run stays bounded and deterministic', () => {
  // Was 60 years (~12 min). One year runs every daily, monthly, seasonal and yearly
  // economy path (harvest, winter firewood, intake) once. The 60-year soak, which looks
  // for slow drift, moved unchanged to the opt-in tests/sim/economy-decades.test.ts
  // (docs/devlog/04-test-budget.md).
  it('runs one year with no crashes, NaN, or unbounded stocks', () => {
    const settlement = new Settlement(42);
    const years = 1;
    const ticksPerYear = TICKS_PER_YEAR;
    for (let t = 0; t < years * ticksPerYear; t++) {
      // Settlement.tick must not throw, and the economy must stay sane.
      settlement.tick();
    }
    // The simulation must still be in a sane state.
    expect(Number.isFinite(settlement.getPopulation())).toBe(true);
    expect(settlement.getPopulation()).toBeGreaterThanOrEqual(0);
    expect(settlement.getFood()).toBeGreaterThanOrEqual(0);
    const board = settlement.getBoardKnowledge();
    for (const [, qty] of board.stocks) {
      expect(Number.isFinite(qty)).toBe(true);
      expect(qty).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('settlement save/load preserves the economy', () => {
  it('restores economy stocks after a save/load round-trip', () => {
    const s = new Settlement(11);

    // Capture a savepoint at construction: the settler cart seeds firewood (60 kg)
    // and the economy has not yet ticked, so firewood is at its cart value.
    const save = s.getState();
    const firewoodAtSave = s.getBoardKnowledge().stocks.get('firewood') ?? 0;
    expect(firewoodAtSave).toBeGreaterThan(0);

    // Run into the first winter so the economy consumes the cart firewood.
    // Firewood lives only in the economy, not in the settlement's own
    // serialised state, so it is the discriminator. Was 4 years; seed 11's
    // firewood is 60 through month 8, 59.1 at month 9 and 32.1 at month 10
    // (measured), so ten months is enough.
    for (let t = 0; t < 10 * 30 * TICKS_PER_DAY; t++) {
      s.tick();
    }
    const firewoodBeforeRestore = s.getBoardKnowledge().stocks.get('firewood') ?? 0;

    // The firewood must actually deplete for the test to be meaningful.
    expect(firewoodBeforeRestore).toBeLessThan(firewoodAtSave);

    s.setState(save);

    // If the economy were serialised, firewood would be restored to its
    // savepoint (cart) value. Currently it is not: the economy keeps its
    // depleted stock, so a reload loses the stockpile.
    expect(s.getBoardKnowledge().stocks.get('firewood')).toBe(firewoodAtSave);
  });
});
