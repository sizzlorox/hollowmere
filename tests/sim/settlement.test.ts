import type { SettlementSnapshot, WorldState } from '../../src/sim/settlement.js';
import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import type { DeathCause } from '../../src/sim/needs.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { genealogyAnalysis, type VillagerRecord } from '../../src/sim/genealogy.js';
import type { CouncilDecision } from '../../src/sim/council.js';
import simData from '../../data/tuning.js';
import { setFoodPool, withFoodPool } from '../food-pool.js';

function project(projectId: string, site?: { x: number; y: number }): CouncilDecision {
  return {
    decision: `Council orders ${projectId}`,
    projectId,
    type: 'project',
    site: site ?? undefined,
    buildingTypeId: projectId === 'build-house' ? 'woodenHouse' : undefined,
    budgetSpent: 0,
    reasons: [],
  };
}

// Cost (docs/devlog/04-test-budget.md): one settlement year is ~12 s. This file used to
// simulate ~150 settlement-years (~30 min). Now one shared two-year run of seed 11 (below)
// feeds every test that only reads a run, and the other runs are as short as the
// property they check allows. Each short horizon has a comment saying why it is enough.
const SHARED_SEED = 11;
const SHARED_YEARS = 2;
// Last tick of month 2, year 0: the save point of the intake-cap test (see that test).
const CAP_SAVE_TICK = 3 * TICKS_PER_DAY * 30 - 1;

/** Number of living villagers in the genealogy (must always equal the population). */
function livingInGenealogy(s: Settlement): number {
  return (s.getState().genealogy as unknown[]).filter((g: unknown) => !(g as { dead: boolean }).dead).length;
}

interface SharedRun {
  final: SettlementSnapshot;
  atYear1: SettlementSnapshot;
  /** Days on which population !== living genealogy count (must stay empty). */
  syncMismatches: Array<{ day: number; population: number; living: number }>;
  daysChecked: number;
  considerationsByYear: [number, number];
  capSave: WorldState;
  /** Migrants who joined during the run (parentless records arriving after tick 0). */
  newcomers: number;
}

/**
 * Seed 11 for two years, observed every tick: yearly records, the daily
 * population/genealogy sync, migrant intake per year and the month-2 save point.
 * Trade events are drained every tick; draining only reads the event queue.
 */
function runShared(): SharedRun {
  const s = new Settlement(SHARED_SEED);
  const run = {
    syncMismatches: [],
    daysChecked: 0,
    considerationsByYear: [0, 0],
  } as unknown as SharedRun;
  for (let t = 0; t < SHARED_YEARS * TICKS_PER_YEAR; t++) {
    if (t === CAP_SAVE_TICK) run.capSave = structuredClone(s.getState());
    s.tick();
    const year = Math.floor(t / TICKS_PER_YEAR);
    for (const event of s.drainTradeEvents()) {
      if (event.startsWith('economy: admitted') || event.startsWith('economy: refused')) {
        run.considerationsByYear[year] += 1;
      }
    }
    if ((t + 1) % TICKS_PER_DAY === 0) {
      run.daysChecked += 1;
      const living = livingInGenealogy(s);
      if (s.getPopulation() !== living) {
        run.syncMismatches.push({ day: (t + 1) / TICKS_PER_DAY, population: s.getPopulation(), living });
      }
    }
    if (t + 1 === TICKS_PER_YEAR) run.atYear1 = structuredClone(s.snapshot());
  }
  run.final = structuredClone(s.snapshot());
  run.newcomers = s.getGenealogyRecords().filter((v) => v.mother === null && v.bornTick > 0).length;
  return run;
}

let sharedRun: SharedRun | undefined;
/** The shared seed-11 run, computed on first use and reused by every test that reads it. */
function shared(): SharedRun {
  sharedRun ??= runShared();
  return sharedRun;
}
const SHARED_TIMEOUT = 5 * 60_000;

let seed3Run: { snapshot: SettlementSnapshot; events: ReturnType<Settlement['getDisasterEvents']> } | undefined;
/** Seed 3 for one year (trade events drained like the shared run), computed once. */
function seed3(): NonNullable<typeof seed3Run> {
  if (seed3Run === undefined) {
    const s = new Settlement(3);
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      s.tick();
      s.drainTradeEvents();
    }
    seed3Run = { snapshot: structuredClone(s.snapshot()), events: structuredClone(s.getDisasterEvents()) };
  }
  return seed3Run;
}

/** A fresh run of `seed` for `ticks` ticks, draining trade events like the shared run. */
function runTicks(seed: number, ticks: number): SettlementSnapshot {
  const s = new Settlement(seed);
  for (let t = 0; t < ticks; t++) {
    s.tick();
    s.drainTradeEvents();
  }
  return s.snapshot();
}

describe('settlement (headless, deterministic yearly model)', () => {
  it(
    'produces one yearly record per simulated year',
    () => {
      const { records } = shared().final;
      expect(records).toHaveLength(2);
      expect(records[0].year).toBe(1);
      expect(records[1].year).toBe(2);
    },
    SHARED_TIMEOUT,
  );

  it('records population, births, deaths and food stock for every year', () => {
    const { records } = shared().final;
    expect(records).toHaveLength(SHARED_YEARS);
    for (const record of records) {
      expect(typeof record.population).toBe('number');
      expect(typeof record.births).toBe('number');
      expect(typeof record.deaths).toBe('number');
      expect(typeof record.food).toBe('number');
      expect(record.population).toBeGreaterThanOrEqual(0);
      expect(record.food).toBeGreaterThanOrEqual(0);
    }
  });

  it(
    'is deterministic: same seed yields identical records across repeated runs',
    () => {
      // A second, separate run of the shared seed for one full year (every daily, monthly
      // and yearly path runs at least once), compared with the shared run at year 1.
      const again = runTicks(SHARED_SEED, TICKS_PER_YEAR);
      expect(again.records).toHaveLength(1);
      expect(again).toEqual(shared().atYear1);
    },
    SHARED_TIMEOUT,
  );

  it(
    'diverges for different seeds',
    () => {
      // Was seeds 1 and 2 for 3 years. The snapshot is the yearly model, which is the
      // same for every seed until the first yearly record closes (measured: seeds 2 and
      // 11 match at day 120), so one year is the shortest run that can diverge. Seed 3's
      // one-year run (shared with the disaster census) is compared with seed 11's.
      const other = seed3().snapshot;
      expect(other.records).toHaveLength(1);
      expect(JSON.stringify(other)).not.toEqual(JSON.stringify(shared().atYear1));
    },
    SHARED_TIMEOUT,
  );

  it('does not advance the year mid-tick; the clock is fixed one minute per tick', () => {
    const s = new Settlement(5);
    s.tick();
    expect(s.snapshot().clock.ticks).toBe(1);
    expect(s.snapshot().clock.year).toBe(0);
  });
});
describe('settlement: invalid seed rejection (edge cases & invalid input)', () => {
  // The documented contract: a seed must be a finite non-negative integer and every
  // invalid seed is rejected with RangeError. The error message interpolates the seed,
  // so a value whose template-literal coercion throws (Symbol) must still yield
  // RangeError, not TypeError.
  const badSeeds: unknown[] = [
    NaN,
    Infinity,
    -Infinity,
    -1,
    0.5,
    1.5,
    '42',
    null,
    undefined,
    true,
    [],
    {},
    Symbol('x'),
    1n,
  ];

  for (const seed of badSeeds) {
    it(`throws RangeError for seed ${String(seed)}`, () => {
      expect(() => new Settlement(seed as number)).toThrow(RangeError);
    });
  }
  it("throws RangeError (not Error) when the seed's string coercion throws", () => {
    // The error message interpolates the seed, so a seed whose toString() throws
    // must still surface as RangeError, not a raw Error/TypeError.
    const badSeed = {
      toString: () => {
        throw new Error('seed toString throws');
      },
    } as unknown as number;
    expect(() => new Settlement(badSeed)).toThrow(RangeError);
  });

  it('still accepts zero and normal integer seeds', () => {
    expect(() => new Settlement(0)).not.toThrow();
    expect(() => new Settlement(42)).not.toThrow();
    expect(new Settlement(0)).toBeInstanceOf(Settlement);
  });
  describe('settlement.setState: invalid restored state (edge cases & invalid input)', () => {
    function baseState(): WorldState {
      const s = new Settlement(3);
      for (let t = 0; t < 60; t++) {
        s.tick();
      }
      return s.getState();
    }

    it("throws RangeError (not Error) when an invalid field's string coercion throws", () => {
      const settlement = new Settlement(3);
      const state = baseState();
      const bad = {
        toString: () => {
          throw new Error('field toString throws');
        },
      } as unknown as number;
      // Every validation message interpolates the invalid field, so a throwing
      // toString() must not escape as a raw Error instead of RangeError.
      expect(() => settlement.setState({ ...state, tickCount: bad })).toThrow(RangeError);
      expect(() => settlement.setState({ ...state, population: bad })).toThrow(RangeError);
      expect(() => settlement.setState(withFoodPool(state, bad))).toThrow(RangeError);
      expect(() => settlement.setState({ ...state, birthsThisYear: bad })).toThrow(RangeError);
      expect(() => settlement.setState({ ...state, deathsThisYear: bad })).toThrow(RangeError);
      expect(() => settlement.setState({ ...state, completedYears: bad })).toThrow(RangeError);
      expect(() => settlement.setState({ ...state, lastHarvestYear: bad })).toThrow(RangeError);
    });

    it('leaves the settlement unmodified after a rejected setState', () => {
      const settlement = new Settlement(3);
      const bad = {
        toString: () => {
          throw new Error('field toString throws');
        },
      } as unknown as number;
      expect(() => settlement.setState({ ...settlement.getState(), tickCount: bad })).toThrow(RangeError);
      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);
      expect(settlement.getFood()).toBe(2000);
    });
    it('rejects a non-object economy field as RangeError and leaves the settlement untouched', () => {
      const settlement = new Settlement(3);
      for (let t = 0; t < 60; t++) settlement.tick();
      const base = settlement.getState();
      const beforeFood = settlement.getFood();
      const beforeTick = settlement.getTickCount();
      // A saved state may legitimately omit `economy` (settlement keeps its
      // current economy), so only non-object, non-undefined values are rejected.
      for (const bad of [5, 'x', null, true, []]) {
        expect(() => settlement.setState({ ...base, economy: bad as unknown as WorldState['economy'] })).toThrow(
          RangeError,
        );
        // The settlement must be completely untouched by a rejected restore.
        expect(settlement.getFood()).toBe(beforeFood);
        expect(settlement.getTickCount()).toBe(beforeTick);
      }
    });
    it('rejects an invalid record with RangeError even when it cannot be stringified', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();

      // A record with an invalid field and a circular reference: JSON.stringify
      // of the record would throw, so the validation message must still surface
      // RangeError, not TypeError.
      const circular: unknown = { year: 'x', population: 0, births: 0, deaths: 0, food: 0 };
      (circular as Record<string, unknown>).self = circular;
      expect(() => settlement.setState({ ...base, records: [circular] as WorldState['records'] })).toThrow(RangeError);

      // A record whose property access throws while building the message.
      const throwing: unknown = { year: 'x', population: 0, births: 0, deaths: 0, food: 0 };
      Object.defineProperty(throwing as object, 'boom', {
        enumerable: true,
        get() {
          throw new Error('record getter throws');
        },
      });
      expect(() => settlement.setState({ ...base, records: [throwing] as WorldState['records'] })).toThrow(RangeError);

      // The settlement is left unmodified after a rejected setState.
      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);
    });
    it('throws RangeError when the restored state or a record has throwing accessors', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();

      // A hostile state object whose field accessor throws must still be rejected
      // with RangeError (the documented validation contract), never a raw Error,
      // and the settlement must stay unmodified.
      const stateFields = [
        'tickCount',
        'population',
        'economy',
        'birthsThisYear',
        'deathsThisYear',
        'completedYears',
        'lastHarvestYear',
        'records',
        'rng',
      ] as const;
      for (const field of stateFields) {
        const hostile = { ...base };
        Object.defineProperty(hostile, field, {
          enumerable: true,
          get() {
            throw new Error(`state ${String(field)} accessor throws`);
          },
        });
        expect(() => settlement.setState(hostile)).toThrow(RangeError);
      }
      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);

      // A record whose validated-field accessor throws is likewise rejected with
      // RangeError, and no partial restore is applied.
      const recordFields = ['year', 'population', 'births', 'deaths', 'food'] as const;
      for (const field of recordFields) {
        const record = { year: 1, population: 0, births: 0, deaths: 0, food: 0 };
        Object.defineProperty(record, field, {
          enumerable: true,
          get() {
            throw new Error(`record ${String(field)} accessor throws`);
          },
        });
        expect(() => settlement.setState({ ...base, records: [record] as WorldState['records'] })).toThrow(RangeError);
      }
      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);
    });
    it('throws RangeError when a records array element accessor throws', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();

      // Reading a records array element is a read that must be surfaced as
      // RangeError (the documented validation contract), never a raw Error, and
      // the settlement must stay unmodified because every read happens before
      // any mutation.
      const records: WorldState['records'] = [
        {
          year: 1,
          population: 0,
          births: 0,
          deaths: 0,
          food: 0,
          deathsByCause: {
            starvation: 0,
            cold: 0,
            thirst: 0,
            health: 0,
            oldAge: 0,
            infant: 0,
            fire: 0,
            disease: 0,
            famine: 0,
            storm: 0,
            flood: 0,
            wolf: 0,
            blight: 0,
            livestock: 0,
            accident: 0,
            other: 0,
          },
        },
      ];
      Object.defineProperty(records, '0', {
        enumerable: true,
        get() {
          throw new Error('record element accessor throws');
        },
      });
      expect(() => settlement.setState({ ...base, records })).toThrow(RangeError);

      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);
    });

    it('throws RangeError when the restored rng state has a throwing element accessor', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();

      // The rng state is restored during the mutation phase, so a hostile rng
      // array whose element accessor throws must surface as RangeError (the
      // documented validation contract), never a raw Error, and the settlement
      // must stay unmodified because every read happens before any mutation.
      const hostile = [1, 2, 3, 4];
      Object.defineProperty(hostile, '1', {
        enumerable: true,
        configurable: true,
        get() {
          throw new Error('rng element accessor throws');
        },
      });
      expect(() => settlement.setState({ ...base, rng: hostile as WorldState['rng'] })).toThrow(RangeError);

      expect(settlement.getTickCount()).toBe(0);
      expect(settlement.getPopulation()).toBe(8);
    });
    it('restores deathsByCause on records through setState (save/load keeps death-cause history)', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();
      base.records = [
        {
          year: 1,
          population: 6,
          births: 3,
          deaths: 5,
          food: 100,
          deathsByCause: {
            starvation: 0,
            cold: 2,
            thirst: 0,
            health: 0,
            oldAge: 0,
            infant: 0,
            fire: 0,
            disease: 0,
            famine: 0,
            storm: 0,
            flood: 0,
            wolf: 0,
            blight: 0,
            livestock: 0,
            accident: 0,
            other: 3,
          },
        },
      ];
      expect(() => settlement.setState(base)).not.toThrow();
      const restored = settlement.getState().records[0];
      expect(restored.deathsByCause).toEqual({
        starvation: 0,
        cold: 2,
        thirst: 0,
        health: 0,
        oldAge: 0,
        infant: 0,
        fire: 0,
        disease: 0,
        famine: 0,
        storm: 0,
        flood: 0,
        wolf: 0,
        blight: 0,
        livestock: 0,
        accident: 0,
        other: 3,
      });
    });

    it('restores old-shape yearly records (pre-expansion buckets only)', () => {
      const settlement = new Settlement(3);
      const base = settlement.getState();
      base.records = [
        {
          year: 1,
          population: 6,
          births: 3,
          deaths: 5,
          food: 100,
          deathsByCause: { starvation: 2, cold: 1, other: 2 } as Record<DeathCause, number>,
        },
      ];
      // Older saves only wrote starvation/cold/other; every newer bucket is
      // absent and must count as 0 instead of rejecting the restore.
      expect(() => settlement.setState(base)).not.toThrow();
      const restored = settlement.getState().records[0];
      expect(restored.deathsByCause).toEqual({
        starvation: 2,
        cold: 1,
        thirst: 0,
        health: 0,
        oldAge: 0,
        infant: 0,
        fire: 0,
        disease: 0,
        famine: 0,
        storm: 0,
        flood: 0,
        wolf: 0,
        blight: 0,
        livestock: 0,
        accident: 0,
        other: 2,
      });
    });

    it(
      'reads the genealogy field once so a mutating accessor cannot desync ' + 'population from the restored genealogy',
      () => {
        const settlement = new Settlement(3);
        const base = settlement.getState();
        const goodGenealogy = [...(base.genealogy as unknown[])];
        const badGenealogy = JSON.parse(JSON.stringify(goodGenealogy)) as unknown[];
        (badGenealogy[0] as Record<string, unknown>).dead = true; // one fewer living
        let reads = 0;
        const hostile = {
          ...base,
          get genealogy() {
            reads += 1;
            return reads === 1 ? goodGenealogy : badGenealogy;
          },
        };
        expect(() => settlement.setState(hostile as WorldState)).not.toThrow();
        const st = settlement.getState();
        const living = (st.genealogy as { dead: boolean }[]).filter((g) => !g.dead).length;
        expect(st.population).toBe(living);
      },
    );
  });
});

describe('settlement: farms, houses and board knowledge (M3)', () => {
  it('exposes starting farms and houses and applies council projects', () => {
    const s = new Settlement(7);
    expect(s.getFarms()).toBe(2);
    expect(s.getHouses()).toBe(3);
    expect(s.getHousingCapacity()).toBe(12);
    expect(s.applyProject(project('expand-farming'))).toBe(true);
    expect(s.applyProject(project('build-house', { x: 5, y: 5 }))).toBe(true);
    expect(s.getFarms()).toBe(3);
    expect(s.getHouses()).toBe(4);
    expect(s.getHousingCapacity()).toBe(16);
    expect(s.applyProject(project('unknown-project'))).toBe(false);
  });

  it('sowing grain adds a grain field for the economy, not a farm that feeds the town', () => {
    const s = new Settlement(7);
    const fields = (): number => s.getFields().filter((f) => f.crop === 'grain').length;
    const before = fields();
    expect(s.applyProject(project('sow-grain'))).toBe(true);
    expect(fields()).toBe(before + 1);
    expect(s.getFarms()).toBe(2);
  });

  it('a sited farming order lays a field plot on the map; the books grow as before', () => {
    const s = new Settlement(7);
    const plots = (): number => s.getBuildingSites().filter((b) => b.typeId === 'field').length;
    const fieldsBefore = s.getFields().length;
    expect(plots()).toBe(0);
    expect(s.applyProject({ ...project('expand-farming', { x: 5, y: 6 }), buildingTypeId: 'field' })).toBe(true);
    expect(s.applyProject({ ...project('sow-grain', { x: 7, y: 6 }), buildingTypeId: 'field' })).toBe(true);
    expect(plots()).toBe(2);
    expect(s.getBuildingSites().find((b) => b.typeId === 'field')).toMatchObject({ x: 5, y: 6 });
    expect(s.getFarms()).toBe(3);
    expect(s.getFields().length).toBe(fieldsBefore + 2);
  });

  it('board knowledge reports farm production and housing', () => {
    const s = new Settlement(7);
    const kb = s.getBoardKnowledge();
    expect(kb.stocks.get('food')).toBe(2000);
    // What the town eats: 8 people x 0.1 kg x 30 days.
    expect(kb.consumptionPerMonth.get('food')).toBeCloseTo(8 * 0.1 * 30, 6);
    expect(kb.productionPerMonth.get('food')).toBeCloseTo((2 * 400) / 12);
    // The founders' 3 tents are a camp to move out of, not housing the council
    // plans with: no house stands yet, so there is no capacity to plan against.
    expect(kb.housingCapacity).toBe(0);
    expect(kb.housingOccupied).toBe(8);
    expect(kb.population).toBe(8);
  });

  it('a bigger food store does not look like a bigger need to the council', () => {
    // Rot scales with the store. Counted as consumption, it made a full granary
    // forecast a shortfall, the council built more farms, the store grew, and
    // famine could never happen (M6). The council plans for mouths, not for rot.
    const small = new Settlement(7);
    const big = new Settlement(7);
    big.setState(withFoodPool(big.getState(), 50_000));
    expect(big.getFood()).toBe(50_000);
    expect(big.getBoardKnowledge().consumptionPerMonth.get('food')).toBeCloseTo(
      small.getBoardKnowledge().consumptionPerMonth.get('food') ?? NaN,
      6,
    );
  });

  it('births require food and a free home', () => {
    // The town now starts with 3 houses (12 slots) and 8 founders, and seed 7's founding
    // wives are past childbearing age, so the old fixture (seed 7, 8 settlers, 5 + 5
    // years) could never show a birth. Twelve settlers fill every slot, and seed 7's
    // twelve founders include two fertile married couples.
    const settlers = 12;
    const s = new Settlement(7, undefined, { settlers });
    // No council, so no woodcutter: give the hearths wood for both winters, or
    // the town freezes when the cart's 60 kg runs out.
    const start = s.getState();
    s.setState({
      ...start,
      economy: {
        ...start.economy,
        stocks: [...start.economy.stocks.filter(([id]) => id !== 'firewood'), ['firewood', 1000]],
      },
    });
    expect(s.getHousingCapacity()).toBe(settlers);
    // Houses at capacity -> no births. 300 days is longer than a gestation (270 days),
    // so a conception allowed on day 0 would already have given a birth.
    for (let t = 0; t < 300 * TICKS_PER_DAY; t++) s.tick();
    expect(s.getPopulation()).toBeLessThanOrEqual(settlers);

    // Add a house to free slots; with food above birthMinFood, births can occur.
    // Homes rebalance round-robin, so every mother's home gains a free slot; measured:
    // a birth within 300 days (a 9-month gestation after a conception within weeks).
    s.applyProject(project('build-house', { x: 5, y: 5 }));
    for (let t = 0; t < 300 * TICKS_PER_DAY; t++) s.tick();
    expect(s.getPopulation()).toBeGreaterThan(settlers);
  });
  describe('settlement: disasters occur naturally (M6)', () => {
    it(
      'produces a disaster census across a one-year run',
      () => {
        // Was 10 years. Seed 3 already has six distinct disaster types in year 1 (five
        // within 120 days), measured. The run is shared with the divergence test.
        const events = seed3().events;
        const types = [...new Set(events.map((e) => e.type))];
        // Several distinct disaster types should fire naturally.
        expect(types.length).toBeGreaterThanOrEqual(3);
        expect(events.length).toBeGreaterThan(0);
        // Every event carries a tick, day, season and description.
        for (const e of events) {
          expect(typeof e.tick).toBe('number');
          expect(typeof e.dayOfYear).toBe('number');
          expect(typeof e.season).toBe('number');
          expect(typeof e.severity).toBe('number');
          expect(typeof e.description).toBe('string');
        }
      },
      SHARED_TIMEOUT,
    );

    it('is deterministic: identical seeds yield an identical disaster census', () => {
      // Was 5 years per run. 60 days is enough: by day 60 seed 7 has one storm and
      // seed 8 four (measured), so the censuses are non-empty and differ.
      const run = (seed: number) => {
        const s = new Settlement(seed);
        for (let t = 0; t < 60 * TICKS_PER_DAY; t++) s.tick();
        return s.getDisasterEvents().map((e) => e.type);
      };
      const seven = run(7);
      expect(seven.length).toBeGreaterThan(0);
      expect(run(7)).toEqual(seven);
      expect(seven).not.toEqual(run(8));
    });

    it('records disasters even when a town collapses', () => {
      // This used to run seed 3 for 40 years and never checked that the town collapsed.
      // Now the collapse is forced: a system empties the food store every tick, the
      // town starves within months (an unfed villager lasts starvationGraceDays on
      // average), and the disaster record must survive the collapse.
      const s = new Settlement(3);
      s.registerSystem({
        name: 'test-drain-food',
        onTick(ctx) {
          setFoodPool(ctx.economy, 0);
          // The town eats its granary once the pool is bare: empty that too.
          ctx.economy.drawFamineFood(ctx.economy.famineFoodKg(), ctx.clock.season);
        },
      });
      for (let t = 0; t < 360 * TICKS_PER_DAY && s.getPopulation() > 0; t++) s.tick();
      expect(s.getPopulation()).toBe(0);
      const events = s.getDisasterEvents();
      expect(events.length).toBeGreaterThan(0);
    });
  });
});

// 'balance: M3 report fields' moved to tests/sim/balance-m3-fields.test.ts.
describe('settlement.setState: invalid genealogy payloads (restored via load())', () => {
  function baseState(): WorldState {
    const s = new Settlement(3);
    for (let t = 0; t < 60; t++) {
      s.tick();
    }
    return s.getState();
  }

  it('rejects dangling mother/father/spouse/child references and non-integer references', () => {
    const settlement = new Settlement(3);
    const base = baseState();
    const genealogy = [...(base.genealogy as unknown[])] as Record<string, unknown>[];
    const target = genealogy[0] as Record<string, unknown>;
    const cases: Record<string, unknown>[] = [
      { ...target, spouse: 999999 },
      { ...target, mother: 999999 },
      { ...target, father: 999999 },
      { ...target, children: [...(target.children as number[]), 999999] },
      { ...target, spouse: 1.5 },
    ];
    for (const mutated of cases) {
      const payload = genealogy.map((g) => (g === target ? mutated : g));
      expect(() => settlement.setState({ ...base, genealogy: payload as unknown[] })).toThrow(RangeError);
    }
    // A rejected restore leaves the settlement unmodified.
    expect(settlement.getTickCount()).toBe(0);
    expect(settlement.getPopulation()).toBe(8);
  });

  it('rejects duplicate villager ids in the genealogy payload', () => {
    const settlement = new Settlement(3);
    const base = baseState();
    const genealogy = [...(base.genealogy as unknown[])] as Record<string, unknown>[];
    const dup = { ...genealogy[1], id: (genealogy[0] as Record<string, unknown>).id };
    expect(() => settlement.setState({ ...base, genealogy: [...genealogy, dup] as unknown[] })).toThrow(RangeError);
    expect(settlement.getPopulation()).toBe(8);
  });

  it('rejects a population that does not match the genealogy living count', () => {
    const settlement = new Settlement(3);
    const base = baseState();
    const living = (base.genealogy as unknown[]).filter((g: unknown) => !(g as { dead: boolean }).dead).length;
    expect(living).toBe(base.population); // the invariant a valid save always satisfies
    expect(() => settlement.setState({ ...base, population: base.population + 999 })).toThrow(RangeError);
    expect(() => settlement.setState({ ...base, population: 0 })).toThrow(RangeError);
    expect(settlement.getTickCount()).toBe(0);
  });
  it('rejects genealogy records whose ids do not match their array positions', () => {
    // recordBirth() and youngestChildAge() look villagers up by id as an array
    // index (this.villagers[id]). A restore whose ids are dense but out of order
    // passes every other validation yet breaks those lookups, so it must be
    // rejected before any mutation.
    const settlement = new Settlement(3);
    const base = baseState();
    const genealogy = [...(base.genealogy as unknown[])] as Record<string, unknown>[];
    expect((genealogy[0] as Record<string, unknown>).id).toBe(0);
    expect((genealogy[1] as Record<string, unknown>).id).toBe(1);
    const mutated = [...genealogy];
    [mutated[0], mutated[1]] = [mutated[1], mutated[0]]; // ids now 1, 0 at indices 0, 1
    // All references still point to existing ids; only id-vs-position is broken.
    expect(() => settlement.setState({ ...base, genealogy: mutated as unknown[] })).toThrow(RangeError);
    // A rejected restore leaves the settlement unmodified.
    expect(settlement.getTickCount()).toBe(0);
    expect(settlement.getPopulation()).toBe(8);
  });
});

describe('settlement.setState: restore fidelity (a loaded save does not re-process a day)', () => {
  it('keeps the first tick after a mid-day restore identical to an uninterrupted run', () => {
    const original = new Settlement(3);
    for (let t = 0; t < 1000; t++) {
      original.tick(); // mid-day 0: the day block already ran for day 0
    }
    const saved = original.getState();

    const expected = new Settlement(3);
    for (let t = 0; t < 1001; t++) {
      expected.tick();
    }

    const restored = new Settlement(3);
    restored.setState(saved);
    restored.tick();

    expect(restored.getState()).toEqual(expected.getState());
  });

  it('rejects an invalid cached construction weather and loads saves without one', () => {
    const settlement = new Settlement(3);
    for (let t = 0; t < 1000; t++) settlement.tick();
    const base = settlement.getState();
    expect(base.constructionWeather?.day).toBe(0);
    const bad = [
      5,
      { day: 1, temperature: 0, precipitation: 0 }, // a day after the save's current day
      { day: 0, temperature: NaN, precipitation: 0 },
      { day: 0, temperature: 0, precipitation: Infinity },
      { day: 0.5, temperature: 0, precipitation: 0 },
    ];
    const fresh = new Settlement(3);
    for (const constructionWeather of bad) {
      expect(() => fresh.setState({ ...base, constructionWeather } as unknown as WorldState)).toThrow(RangeError);
    }
    expect(fresh.getTickCount()).toBe(0);
    // An older save without the field still loads.
    const { constructionWeather: _omit, ...older } = base;
    expect(() => fresh.setState(older as WorldState)).not.toThrow();
    expect(fresh.getTickCount()).toBe(1000);
  });
});

describe('genealogy analysis: hostile record sets', () => {
  it('maxGenerationDepth does not stack-overflow on cyclic ancestor links', () => {
    const a: VillagerRecord = {
      id: 0,
      name: 'a',
      sex: 'male',
      ageDays: 0,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: 0,
    };
    const b: VillagerRecord = { ...a, id: 1, name: 'b', mother: 0 };
    a.mother = 1; // a <-> b ancestor cycle

    const depth = genealogyAnalysis.maxGenerationDepth([a, b]);
    expect(Number.isFinite(depth)).toBe(true);
    expect(depth).toBeGreaterThanOrEqual(0);

    const self: VillagerRecord = { ...a, id: 2, name: 'c', mother: 2 }; // self-link
    expect(() => genealogyAnalysis.maxGenerationDepth([self])).not.toThrow();
  });
});

describe('settlement fuzz: population and genealogy stay in sync', () => {
  // Was 8 seeds x 3 years in one test (24 settlement-years, ~5 min). Now the long
  // horizon is the shared run (seed 11, every day for two years, through births,
  // deaths and migrant intake), and each fuzz seed is its own short test.
  it(
    'keeps the population count and the genealogy living count in sync every day of the shared two-year run',
    () => {
      const run = shared();
      expect(run.daysChecked).toBe((SHARED_YEARS * TICKS_PER_YEAR) / TICKS_PER_DAY);
      expect(run.syncMismatches).toEqual([]);
      // The run actually changes the population (births, deaths or admitted
      // migrants: parentless records arriving after tick 0), so the check bites.
      // With no council building homes, migrants fill the starting houses and
      // nobody has room to conceive, so here the change is the newcomers.
      const vital = run.final.records.reduce((n, r) => n + r.births + r.deaths, 0);
      expect(vital + run.newcomers).toBeGreaterThan(0);
    },
    SHARED_TIMEOUT,
  );

  // Each fuzz seed runs 30 days (sized so the file stays under two minutes), with
  // a daily check. The seed is in the test name.
  const FUZZ_DAYS = 30;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`keeps the population count and the genealogy living count in sync (seed ${seed}, ${FUZZ_DAYS} days)`, () => {
      const s = new Settlement(seed);
      for (let t = 0; t < FUZZ_DAYS * TICKS_PER_DAY; t++) {
        s.tick();
        if ((t + 1) % TICKS_PER_DAY === 0) {
          const state = s.getState();
          const living = (state.genealogy as unknown[]).filter((g: unknown) => !(g as { dead: boolean }).dead).length;
          expect(state.population).toBe(living);
        }
      }
    });
  }
});
describe('trade and migration: intake survives the year boundary (edge case)', () => {
  it(
    'still considers migrant groups in year 2 and beyond',
    () => {
      // The intake cooldown (nextMigrantMonth) is an absolute month index that
      // advances by +2 each consideration. Without a year-relative reset it
      // reaches 13 during the first December and no month of a later year ever
      // reaches it, so council intake silently stops after year 1.
      // Seed 11 over two years, counted in the shared run (it drains trade events every tick).
      const [year0Considerations, year1Considerations] = shared().considerationsByYear;
      expect(year0Considerations).toBeGreaterThan(0);
      expect(year1Considerations).toBeGreaterThan(0);
    },
    SHARED_TIMEOUT,
  );
});
describe('trade and migration: save/load preserves the annual intake cap', () => {
  it(
    'does not admit migrants after a load when the cap was already reached this year',
    () => {
      // The save point is the last tick of month 2 in the shared seed-11 run: month 2
      // is processed and month 3 (a consideration month) starts on the next tick.
      // The saves are the real save with only the cap counter set. The control is
      // one group short of the normal cap (data/sim.json migrant.groupsPerYear):
      // the extra small-town groups also need spare beds for births, which this
      // 10-person town lacks, so only the normal-cap intake is a fair control.
      // The case under test is at the town's own cap (smallTownGroupsPerYear
      // for a town under smallTownPopulation).
      const run = shared();
      const { groupsPerYear, smallTownPopulation, smallTownGroupsPerYear } = simData.migrant;
      const cap = run.capSave.population < smallTownPopulation ? smallTownGroupsPerYear : groupsPerYear;
      expect(run.capSave.tickCount).toBe(CAP_SAVE_TICK);
      expect(run.capSave.tradeMigration.lastMonth).toBe(2);
      expect(run.capSave.tradeMigration.nextMigrantMonth).toBe(3);

      const admittedAfterLoad = (saved: WorldState): boolean => {
        const restored = new Settlement(SHARED_SEED);
        restored.setState(saved);
        restored.tick(); // month 3 begins: one migrant group is considered
        return restored.drainTradeEvents().some((ev) => ev.startsWith('economy: admitted'));
      };

      // Control: with intake left this year, the same load admits a group, so the
      // capped case below is refused by the cap and not by housing or food.
      const control = structuredClone(run.capSave);
      control.tradeMigration = { ...control.tradeMigration, migrantsThisYear: groupsPerYear - 1 };
      expect(admittedAfterLoad(control)).toBe(true);

      // With the cap reached, a load must keep it. If setState dropped
      // migrantsThisYear (back to 0), the group would be wrongly admitted.
      const capped = structuredClone(run.capSave);
      capped.tradeMigration = { ...capped.tradeMigration, migrantsThisYear: cap };
      expect(admittedAfterLoad(capped)).toBe(false);
    },
    SHARED_TIMEOUT,
  );
});
