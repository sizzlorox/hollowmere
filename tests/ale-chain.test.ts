/**
 * BRIEF "Depth reference": grain → malt → ale, "each step is a workplace with
 * its own worker, inputs and stock, so a shortage shows where it starts".
 *
 * The malthouse turns grain into malt, the brewhouse malt into ale, and the
 * council orders them back from the tavern that pours it. Ale is a comfort:
 * it never takes the grain the town needs for bread, and never outranks
 * anything the town lives on. (The tavern's evenings: tests/sim/tavern.test.ts.)
 */
import { describe, it, expect } from 'vitest';
import simData from '../data/tuning.js';
import { EconomySystem, FULL_TABLE } from '../src/sim/economy.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../src/sim/config.js';
import { tavernSeats } from '../src/sim/tavern.js';
import { ITEM_TYPES } from '../src/sim/items.js';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { Building, BUILDING_TYPES } from '../src/sim/building.js';
import { Villager } from '../src/sim/villager.js';
import { assignJobs } from '../src/sim/jobs.js';
import { Council, type TownBoardKnowledge } from '../src/sim/council.js';
import { JOB_TITLES } from '../src/worker/town-jobs.js';

const PEOPLE = 20;

function town(stocks: Record<string, number>, buildings: Record<string, number>): EconomySystem {
  const economy = new EconomySystem(7, new Map(Object.entries(stocks)));
  economy.setBuildingCounts(new Map(Object.entries(buildings)));
  return economy;
}
/** `days` of minutes with no day boundary: only the workshops run. */
function work(economy: EconomySystem, days = 5): void {
  for (let t = 1; t <= days * TICKS_PER_DAY; t++) economy.tick(t, 1, PEOPLE, false, undefined, FULL_TABLE);
}

describe('grain → malt → ale: each step has its own inputs and stock', () => {
  it('a malthouse, a brewhouse and grain in store make malt and then ale', () => {
    const economy = town({ grain: 1000 }, { malthouse: 1, brewhouse: 1, tavern: 1 });
    work(economy);
    expect(economy.getStock('ale')).toBeGreaterThan(0);
    expect(economy.getStock('grain')).toBeLessThan(1000);
    expect(economy.exercised()).toContain('chain: grain→malt');
    expect(economy.exercised()).toContain('chain: malt→ale');
  });

  it('with no malthouse the grain lies untouched and the brewhouse stands dry', () => {
    const economy = town({ grain: 1000 }, { brewhouse: 1, tavern: 1 });
    work(economy);
    expect(economy.getStock('ale')).toBe(0);
    expect(economy.getStock('grain')).toBe(1000);
  });

  it('with no brewhouse the malt piles up to its store target and no further', () => {
    const economy = town({ grain: 1000 }, { malthouse: 1, tavern: 1 });
    work(economy, 10);
    const malt = economy.getStock('malt');
    expect(malt).toBeGreaterThan(0);
    expect(economy.getStock('ale')).toBe(0);
    work(economy, 10);
    expect(economy.getStock('malt')).toBe(malt);
  });

  it('malts only what the ale store still lacks: a full one rests the malthouse, a drawn one wakes it', () => {
    const chain = { malthouse: 1, brewhouse: 1, tavern: 1 };
    const economy = town({ grain: 5000 }, chain);
    work(economy, 60);
    const full = economy.getStock('ale');
    expect(full).toBeGreaterThan(0);
    expect(economy.getStock('malt')).toBeLessThanOrEqual(1);
    expect(economy.shortWorkshops(1, PEOPLE, FULL_TABLE)).not.toContain('malthouse');
    const grain = economy.getStock('grain');
    work(economy, 10);
    expect(economy.getStock('grain')).toBe(grain);

    const drawn = town({ grain: 5000, ale: full / 4 }, chain);
    expect(drawn.shortWorkshops(1, PEOPLE, FULL_TABLE)).toContain('malthouse');
    work(drawn, 60);
    expect(drawn.getStock('ale')).toBeGreaterThanOrEqual(full);
  });

  it('the mill grinds a month ahead and leaves the rest of the harvest in the ear', () => {
    const economy = town({ grain: 5000 }, { mill: 1, bakery: 1 });
    economy.tick(1, 1, 120, false, undefined, FULL_TABLE);
    for (let t = 2; t <= 60 * TICKS_PER_DAY; t++) economy.tick(t, 1, 120, false, undefined, FULL_TABLE);
    const month = economy.getConsumptionPerMonth(120, false).get('flour')!;
    expect(economy.getStock('flour')).toBeGreaterThan(month / 2);
    expect(economy.getStock('flour')).toBeLessThanOrEqual(month + 1);
  });

  it('never malts the grain the town keeps for bread and hunger', () => {
    const recipe = simData.economy.recipes.find((r) => r.outputId === 'malt') as { keepInputPerPerson?: number };
    const kept = recipe.keepInputPerPerson! * PEOPLE;
    expect(kept).toBeGreaterThan(0);
    const economy = town({ grain: kept + 5 }, { malthouse: 1, brewhouse: 1, tavern: 1 });
    work(economy, 20);
    expect(economy.getStock('grain')).toBeGreaterThanOrEqual(kept);
    expect(economy.getStock('grain')).toBeLessThan(kept + 5);
  });

  it('ale and malt are not food: a famine cannot eat them and they add no variety', () => {
    for (const id of ['malt', 'ale']) expect(ITEM_TYPES.get(id)).toMatchObject({ edible: false, calories: 0 });
    const economy = town({ ale: 50, malt: 50 }, {});
    expect(economy.famineFoodKg()).toBe(0);
  });

  it('only a town with a tavern wants ale', () => {
    expect(town({}, {}).getConsumptionPerMonth(PEOPLE, false).get('ale')).toBeUndefined();
    const wants = town({}, { tavern: 1, brewhouse: 1, malthouse: 1 }).getConsumptionPerMonth(PEOPLE, false);
    expect(wants.get('ale')).toBeGreaterThan(0);
    expect(wants.get('malt')).toBeGreaterThan(0);
    const dry = town({}, {}).getConsumptionPerMonth(PEOPLE, false);
    expect(wants.get('grain')).toBeGreaterThan(dry.get('grain') ?? 0);
  });

  it('plans no more ale than the places round the tavern can drink', () => {
    const aleFor = (people: number): number =>
      town({}, { tavern: 1, brewhouse: 1, malthouse: 1 }).getConsumptionPerMonth(people, false).get('ale')!;
    const { footprint } = BUILDING_TYPES.get('tavern')!;
    const places = tavernSeats([0, 0], footprint, () => true).length;
    const poured = places * simData.tavern.alePerVisit * DAYS_PER_MONTH;
    expect(aleFor(40)).toBeCloseTo(2 * aleFor(20));
    expect(aleFor(160)).toBeCloseTo(poured);
    expect(aleFor(320)).toBeCloseTo(poured);
  });

  it("a new recipe leaves every seed's other workshops as they were", () => {
    // The chain's recipes draw nothing from the economy's stream.
    const started = new Map(new EconomySystem(7).getState().recipeProgress);
    expect(started.get('malt')).toBe(0);
    expect(started.get('ale')).toBe(0);
    expect(started.get('pottery')).toBeGreaterThan(0);
  });
});

describe('grain → malt → ale: each step has its own worker', () => {
  it.each([
    ['malthouse', 'maltster', 'malt'],
    ['brewhouse', 'brewer', 'ale'],
  ])('a %s employs a %s who carries off %s', (id, title, good) => {
    expect(BUILDING_TYPES.get(id)).toBeDefined();
    const world = new World();
    const place = world.createEntity();
    world.addComponent(place, Position, { x: 10, y: 10 });
    world.addComponent(place, Building, { typeId: id, state: 'active' });
    const worker = world.createEntity();
    world.addComponent(worker, Position, { x: 5, y: 5 });
    world.addComponent(worker, Villager, {
      name: 'Test',
      sex: 'male',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 40,
      home: null,
      homeTile: [5, 5],
      workplace: null,
    });
    expect(assignJobs(world, () => true).get(worker)?.workplace).toBe(place);
    expect(JOB_TITLES[id]).toBe(title);
    expect((simData.workLoads.products as Record<string, string>)[id]).toBe(good);
  });
});

/** A settled town of 30 with food, housing and every older civic building. */
function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  return {
    tick: 0,
    year: 3,
    month: 5,
    season: 1,
    population: 30,
    stocks: new Map([['food', 50000]]),
    consumptionPerMonth: new Map([['food', 100]]),
    productionPerMonth: new Map([['food', 400]]),
    housingCapacity: 60,
    housingOccupied: 30,
    children: 0,
    dead: 0,
    standing: SETTLED,
    underway: new Map(),
    bridgeSite: null,
    ...over,
  };
}
const SETTLED = new Map([
  ['woodenHouse', 8],
  ['hunterLodge', 1],
  ['woodcutter', 1],
  ['well', 1],
  ['townBoard', 1],
  ['chapel', 1],
  ['tradingPost', 1],
]);
const POURING = new Map([...SETTLED, ['tavern', 1]]);
const thirsty = (over: Partial<TownBoardKnowledge>): TownBoardKnowledge =>
  board({
    standing: POURING,
    stocks: new Map([
      ['food', 50000],
      ['ale', 0],
      ['grain', 500],
    ]),
    consumptionPerMonth: new Map([
      ['food', 100],
      ['ale', 30],
    ]),
    ...over,
  });
function orders(b: TownBoardKnowledge): string[] {
  const council = new Council(1);
  return council
    .act(b.tick, b, council.prioritise(council.assess(b), b))
    .filter((d) => d.type === 'project')
    .map((d) => d.projectId!);
}

describe('grain → malt → ale: the council builds the chain back from the tavern', () => {
  it('orders a tavern for a grown town, once, and none in a hungry one', () => {
    const min = simData.tavern.minPopulation;
    expect(orders(board({ population: min }))).toContain('tavern');
    expect(orders(board({ population: min - 1 }))).not.toContain('tavern');
    expect(orders(board({ standing: POURING }))).not.toContain('tavern');
    expect(orders(board({ underway: new Map([['tavern', 1]]) }))).not.toContain('tavern');
    const hungry = { stocks: new Map([['food', 10]]), productionPerMonth: new Map<string, number>() };
    expect(orders(board(hungry))).not.toContain('tavern');
  });

  it('orders the malthouse first, then the brewhouse, one of each', () => {
    expect(orders(thirsty({}))).toEqual(['malthouse']);
    expect(orders(thirsty({ underway: new Map([['malthouse', 1]]) }))).toEqual(['brewhouse']);
    expect(
      orders(thirsty({ standing: new Map([...POURING, ['malthouse', 1]]), underway: new Map([['brewhouse', 1]]) })),
    ).toEqual([]);
  });

  it('sows grain first when there is none at all', () => {
    expect(
      orders(
        thirsty({
          stocks: new Map([
            ['food', 50000],
            ['ale', 0],
          ]),
        }),
      ),
    ).toEqual(['sow-grain']);
  });

  it('ranks ale below everything the town lives on, and forgets it in a famine', () => {
    const short = thirsty({
      consumptionPerMonth: new Map([
        ['food', 100],
        ['ale', 30],
        ['tool', 1],
      ]),
      stocks: new Map([
        ['food', 50000],
        ['ale', 0],
        ['tool', 0],
        ['grain', 500],
      ]),
    });
    const council = new Council(1);
    const ids = council.prioritise(council.assess(short), short).map((p) => p.id);
    expect(ids.indexOf('tool-shortfall')).toBeLessThan(ids.indexOf('ale-shortfall'));
    const hungry = thirsty({
      stocks: new Map([
        ['food', 10],
        ['ale', 0],
        ['grain', 500],
      ]),
      productionPerMonth: new Map(),
    });
    expect(council.prioritise(council.assess(hungry), hungry).map((p) => p.id)).not.toContain('ale-shortfall');
  });
});
