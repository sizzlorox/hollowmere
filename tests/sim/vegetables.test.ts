/**
 * BRIEF: "More crops, vegetables... a varied diet keeps them healthier than one
 * staple does", and the council may "start rotating fields". Every field grew
 * grain, whatever data/sim.json said of vegetables, so the vegetable food group
 * could never be in store.
 *
 * Each spring, before the sowing, the council says what every field grows: a
 * turn of vegetables goes round the fields, and grain grows on the rest. What
 * is cut goes into the store, and every meal and trip home takes some of it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { Council, type CouncilDecision, type Problem, type TownBoardKnowledge } from '../../src/sim/council.js';
import { gatheringProblems } from '../../src/sim/council-gathering.js';
import { planSowing, tableCropWantedKg, type FieldTurn } from '../../src/sim/crops.js';
import { EconomySystem, FULL_TABLE, SOWING_MONTH, type TownTable } from '../../src/sim/economy.js';
import { drawFreshFood } from '../../src/sim/food-draw.js';
import { ITEM_TYPES } from '../../src/sim/items.js';
import { foodVariety } from '../../src/sim/mood-situation.js';
import { foundValley, tickValley } from '../../src/sim/valley.js';
import simData from '../../data/tuning.js';

const VEGETABLES = 'vegetables';
const { agriculture } = simData;

const grainFields = (n: number): FieldTurn[] => Array.from({ length: n }, () => ({ crop: 'grain', sown: false }));
const unsown = (crops: readonly (string | null)[]): FieldTurn[] => crops.map((crop) => ({ crop, sown: false }));
/** The indices of the fields under `crop`. */
const under = (crops: readonly (string | null)[], crop: string): number[] =>
  crops.flatMap((c, i) => (c === crop ? [i] : []));

describe('which field grows what', () => {
  const PEOPLE = 200; // enough to want all the vegetables the fields may give

  it('the vegetables go round every field before one bears them again', () => {
    let fields = grainFields(5);
    const turns: number[] = [];
    for (let year = 0; year < 5; year++) {
      const crops = planSowing(fields, PEOPLE);
      turns.push(...under(crops, VEGETABLES));
      fields = unsown(crops);
    }
    expect([...turns].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it.each([2, 3, 6, 7, 9])('of %i fields none bears vegetables two years running, and most bear grain', (n) => {
    let fields = grainFields(n);
    for (let year = 0; year < 2 * n; year++) {
      const before = under(
        fields.map((f) => f.crop),
        VEGETABLES,
      );
      const crops = planSowing(fields, PEOPLE);
      const now = under(crops, VEGETABLES);
      expect(now.length).toBeGreaterThan(0);
      expect(now.length).toBeLessThanOrEqual(n / 2);
      expect(now.filter((i) => before.includes(i))).toEqual([]);
      fields = unsown(crops);
    }
  });

  it('a lone field stays under grain, and a small town sows no more vegetables than it eats', () => {
    expect(planSowing(grainFields(1), PEOPLE)).toEqual(['grain']);
    const people = 8;
    expect(tableCropWantedKg(VEGETABLES, people)).toBeLessThan(agriculture.fieldYieldKg);
    expect(under(planSowing(grainFields(12), people), VEGETABLES)).toHaveLength(1);
  });

  it('a hungry town sows grain alone; sown and fallow fields are left as they are', () => {
    expect(planSowing(unsown([VEGETABLES, 'grain', 'grain', 'grain']), PEOPLE, true)).toEqual(
      Array.from({ length: 4 }, () => 'grain'),
    );
    const mixed: FieldTurn[] = [{ crop: null, sown: false }, { crop: 'grain', sown: true }, ...grainFields(2)];
    const crops = planSowing(mixed, PEOPLE);
    expect(crops.slice(0, 2)).toEqual([null, 'grain']);
    expect(under(crops, VEGETABLES)).toHaveLength(1);
  });
});

describe('the council orders the turn before the sowing', () => {
  const board = (over: Partial<TownBoardKnowledge>): TownBoardKnowledge => ({
    tick: 0,
    year: 1,
    month: SOWING_MONTH - 1,
    season: 0,
    population: 40,
    stocks: new Map([['food', 50_000]]),
    consumptionPerMonth: new Map([['food', 120]]),
    productionPerMonth: new Map([['food', 200]]),
    housingCapacity: 100,
    housingOccupied: 40,
    fields: grainFields(4),
    ...over,
  });
  const orders = (council: Council, b: TownBoardKnowledge, problems: Problem[] = []): CouncilDecision[] =>
    council.act(b.tick, b, problems).filter((d) => d.projectId === 'rotate-fields');

  it('once a year, with its reasons in the chronicle, and at no cost', () => {
    const council = new Council(1);
    const [order, ...more] = orders(council, board({}));
    expect(more).toEqual([]);
    expect(under(order.sowing!, VEGETABLES)).toHaveLength(1);
    expect(order.budgetSpent).toBe(0);
    expect(order.reasons.length).toBeGreaterThan(0);
    expect(council.chronicle().filter((e) => e.projectId === 'rotate-fields')).toHaveLength(1);

    // The next week the fields hold the crops chosen: no second turn, nor from
    // the same council loaded out of a save.
    const fields = unsown(order.sowing!);
    const nextWeek = board({ tick: 7 * TICKS_PER_DAY, fields });
    const loaded = new Council(1);
    loaded.setState(JSON.parse(JSON.stringify(council.getState())));
    expect(orders(council, nextWeek)).toEqual([]);
    expect(orders(loaded, nextWeek)).toEqual([]);
    expect(orders(council, board({ tick: TICKS_PER_YEAR, year: 2, fields }))).toHaveLength(1);
  });

  it('and its chronicle line says how many fields and leads to one of them', () => {
    const fields = unsown([VEGETABLES, 'grain', 'grain', 'grain']).map((f, i) => ({ ...f, site: { x: 10 + i, y: 5 } }));
    const council = new Council(1);
    orders(council, board({ fields }));
    const line = council.chronicle().find((e) => e.projectId === 'rotate-fields')!;
    expect(line.decision).toContain('vegetables on 1 of 4 fields, grain on the rest');
    expect(line.site).toEqual({ x: 11, y: 5 });
  });

  it('in no other month, and never without fields', () => {
    for (let month = 0; month < 12; month++) {
      if (month === SOWING_MONTH - 1) continue;
      expect(orders(new Council(1), board({ month, season: Math.floor(month / 3) }))).toEqual([]);
    }
    expect(orders(new Council(1), board({ fields: [] }))).toEqual([]);
    expect(orders(new Council(1), board({ fields: undefined }))).toEqual([]);
  });

  it('puts every field back under grain when the town is starving', () => {
    const starving: Problem = { id: 'food-shortfall', severity: 3, reasons: ['no food'] };
    const [order] = orders(new Council(1), board({ fields: unsown([VEGETABLES, 'grain', 'grain']) }), [starving]);
    expect(order.sowing).toEqual(['grain', 'grain', 'grain']);
  });
});

describe('a field of vegetables', () => {
  const PEOPLE = 40;
  const wanted = tableCropWantedKg(VEGETABLES, PEOPLE)!;

  /** An economy with `n` ripe fields of vegetables and `kg` in store, once they are cut. */
  function cut(n: number, kg: number, table: TownTable = FULL_TABLE): EconomySystem {
    const econ = new EconomySystem(3, new Map([[VEGETABLES, kg]]));
    for (let i = 0; i < n; i++) econ.addField(VEGETABLES);
    const fields = econ.getFields().map((f) => ({ ...f, growth: 1, fertility: 1, plantedDay: 60 }));
    econ.setState({ ...econ.getState(), fields });
    econ.tick(150 * TICKS_PER_DAY + 1, 1, PEOPLE, false, undefined, table);
    return econ;
  }

  it('is cut into the store as vegetables, not grain', () => {
    const econ = cut(1, 0);
    expect(econ.getStock(VEGETABLES)).toBeCloseTo(agriculture.fieldYieldKg);
    expect(econ.getStock('grain')).toBe(0);
    expect(econ.getFields()[0]).toMatchObject({ crop: VEGETABLES, growth: 0, plantedDay: null });
  });

  it('fills the store to what the town eats in a year and no further, unless the town is short', () => {
    expect(cut(20, 0).getStock(VEGETABLES)).toBeCloseTo(wanted);
    expect(cut(20, wanted + 50).getStock(VEGETABLES)).toBe(wanted + 50);
    const short = cut(20, 0, { ...FULL_TABLE, grainWantedKg: () => 300 });
    expect(short.getStock(VEGETABLES)).toBeCloseTo(wanted + 300);
  });

  it('counts as vegetables in the forecast', () => {
    const perMonth = cut(2, 0).getProductionPerMonth();
    expect(perMonth.get(VEGETABLES)).toBeGreaterThan(0);
    expect(perMonth.get('grain')).toBeUndefined();
  });

  it('a change of crop rests the soil, and leaves a sown field alone', () => {
    const econ = new EconomySystem(3);
    for (let i = 0; i < 3; i++) econ.addField('grain');
    const [idle, sown, same] = econ.getFields().map((f) => ({ ...f, fertility: 0.6 }));
    econ.setState({ ...econ.getState(), fields: [idle, { ...sown, plantedDay: 60 }, same] });
    econ.assignCrops([VEGETABLES, VEGETABLES, 'grain']);
    const after = econ.getFields();
    expect(after.map((f) => f.crop)).toEqual([VEGETABLES, 'grain', 'grain']);
    expect(after.map((f) => f.fertility)).toEqual([0.6 + agriculture.rotationRestore, 0.6, 0.6]);
  });
});

describe('vegetables on the table', () => {
  it('make up their share of every meal and trip home while there are any', () => {
    const econ = new EconomySystem(1, new Map([[VEGETABLES, 50]]));
    const share = agriculture.tableCrops[VEGETABLES];
    expect(drawFreshFood(econ, 10, 0)).toBeCloseTo(10 * share);
    expect(econ.getStock(VEGETABLES)).toBeCloseTo(50 - 10 * share);
    expect(drawFreshFood(econ, 10_000, 0)).toBeCloseTo(50 - 10 * share); // no more than there is
  });

  it('are a food group of their own: with them the council no longer calls the diet dull', () => {
    const stocks = new Map([
      ['grain', 500],
      ['cheese', 500],
      ['fish', 500],
    ]);
    const board = {
      population: 20,
      standing: new Map(),
      gatheringSite: () => ({ x: 1, y: 1 }),
    } as unknown as TownBoardKnowledge;
    expect(gatheringProblems({ ...board, stocks }, [])).not.toEqual([]);
    const varied = new Map([...stocks, [VEGETABLES, 500]]);
    expect(gatheringProblems({ ...board, stocks: varied }, [])).toEqual([]);
    expect(foodVariety(varied)).toBe(foodVariety(stocks) + 1);
  });

  it('every crop is an edible item with a food group', () => {
    const { groups, groupOf } = simData.needs.food;
    for (const crop of Object.keys(agriculture.growingDegreeDaysToMature)) {
      expect(ITEM_TYPES.get(crop)?.edible, crop).toBe(true);
      expect(groups, crop).toContain((groupOf as Record<string, string>)[crop]);
    }
  });
});

describe('seed 42 over three years', () => {
  let harvested = 0;
  /** What leaves the store beyond what can rot in a day. */
  let eaten = 0;
  /** Field indices with vegetables in the ground, by year. */
  const grew = new Map<number, Set<number>>();
  /** Kinds of food in store on a day with vegetables, and the same without them. */
  let kinds: { withThem: number; without: number } | null = null;
  let carried = false;

  beforeAll(() => {
    const valley = foundValley(42);
    const { settlement } = valley;
    const { economy } = settlement;
    const rot = ITEM_TYPES.get(VEGETABLES)!.spoilagePerDay;
    let before = 0;
    for (let t = 1; t <= 3 * TICKS_PER_YEAR; t++) {
      tickValley(valley);
      // Loads leave at set minutes: a look every 7 ticks comes round to every minute of the hour.
      if (t % 7 === 0) carried ||= settlement.getVillagers().some((v) => v.carryingItem === VEGETABLES);
      if (t % TICKS_PER_DAY !== 0) continue;
      const now = economy.getStock(VEGETABLES);
      harvested += Math.max(0, now - before);
      eaten += Math.max(0, before * (1 - Math.max(...rot)) - now);
      before = now;
      const year = Math.floor((t - 1) / TICKS_PER_YEAR);
      settlement.getFields().forEach((f, i) => {
        if (f.crop === VEGETABLES && f.sown) grew.set(year, (grew.get(year) ?? new Set()).add(i));
      });
      if (now > 0 && kinds === null) {
        const stocks = economy.getStocks();
        const withThem = foodVariety(stocks);
        stocks.delete(VEGETABLES);
        kinds = { withThem, without: foodVariety(stocks) };
      }
    }
  }, 600_000);

  it('grows vegetables on other fields each year', () => {
    const years = [...grew.values()].map((fields) => [...fields]);
    expect(years.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < years.length; i++) expect(years[i].filter((f) => years[i - 1].includes(f))).toEqual([]);
  });

  it('harvests them into the store, and eats them', () => {
    expect(harvested).toBeGreaterThan(agriculture.fieldYieldKg / 2);
    expect(eaten).toBeGreaterThan(10);
  });

  it('counts them in its food variety', () => {
    expect(kinds).not.toBeNull();
    expect(kinds!.withThem).toBe(kinds!.without + 1);
  });

  it('shows their farmers carrying vegetables', () => {
    expect(carried).toBe(true);
  });
});
