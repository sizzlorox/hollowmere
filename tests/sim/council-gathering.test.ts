/** The council orders a fisher's and a forager's hut when there is water or
 *  meadow near and the town is short of food or eats a dull diet. */
import { describe, expect, it } from 'vitest';
import { Council, type CouncilDecision, type SiteContext, type TownBoardKnowledge } from '../../src/sim/council.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const BANK = { x: 118, y: 114 };
const MEADOW = { x: 111, y: 128 };
/** The board's answer to "where would this hut stand?", from a table. */
const sites = (at: Record<string, { x: number; y: number }>) => (hut: string) => at[hut] ?? null;
const SITES = sites({ fisherHut: BANK, foragerHut: MEADOW });
/** Grain and milk only: two food groups of seven. */
const DULL: ReadonlyArray<[string, number]> = [
  ['food', 5000],
  ['bread', 40],
  ['cheese', 40],
  ['log', 500],
  ['firewood', 900],
];
const VARIED: ReadonlyArray<[string, number]> = [...DULL, ['fish', 5], ['game', 5]];

/** A settled town of twenty with food for years. */
function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  return {
    tick: 0,
    year: 1,
    month: 1,
    season: 0,
    population: 20,
    stocks: new Map(DULL),
    consumptionPerMonth: new Map([['food', 60]]),
    productionPerMonth: new Map([['food', 80]]),
    housingCapacity: 40,
    housingOccupied: 20,
    children: 0,
    dead: 0,
    bridgeSite: null,
    standing: new Map([
      ['woodenHouse', 8],
      ['hunterLodge', 1],
      ['woodcutter', 1],
      ['well', 1],
    ]),
    underway: new Map(),
    gatheringSite: SITES,
    ...over,
  };
}

const HUNGRY: Partial<TownBoardKnowledge> = {
  stocks: new Map([...VARIED, ['food', 20]]),
  consumptionPerMonth: new Map([['food', 120]]),
  productionPerMonth: new Map([['food', 0]]),
};

const context: SiteContext = {
  homes: [{ x: 124, y: 128 }],
  storage: [],
  resources: [],
  roads: new Set(),
  buildings: [{ x: 124, y: 128 }],
  canPave: () => true,
  purpose: 'workshop',
  candidates: generateWorld(42).tiles.filter((t) => t.terrain !== 'water'),
};

function hutOrders(b: TownBoardKnowledge): CouncilDecision[] {
  const council = new Council(42);
  const huts = new Set(['build-fisherHut', 'build-foragerHut']);
  return council
    .act(b.tick, b, council.prioritise(council.assess(b), b), context)
    .filter((d) => huts.has(d.projectId ?? ''));
}
const ids = (over: Partial<TownBoardKnowledge>): string[] => hutOrders(board(over)).map((d) => d.projectId!);

describe('the council orders huts for wild food', () => {
  it('for a dull diet, the fisher first and then the forager, each where the board says its ground is, and says why', () => {
    const [fisher] = hutOrders(board());
    const [forager] = hutOrders(board({ standing: new Map([...board().standing!, ['fisherHut', 1]]) }));
    expect(fisher).toMatchObject({ projectId: 'build-fisherHut', buildingTypeId: 'fisherHut', site: BANK });
    expect(forager).toMatchObject({ projectId: 'build-foragerHut', buildingTypeId: 'foragerHut', site: MEADOW });
    expect(fisher.reasons.join(' ')).toMatch(/fishing water in reach and nobody works it.*only 2 of 7 food groups/);
    expect(forager.reasons.join(' ')).toMatch(/wild food in reach/);
  });

  it('none while the table is varied and the store lasts, one when the store will not', () => {
    expect(ids({ stocks: new Map(VARIED) })).toEqual([]);
    const [first] = hutOrders(board(HUNGRY));
    expect(first.projectId).toBe('build-fisherHut');
    expect(first.reasons.join(' ')).toMatch(/store will not last/);
  });

  it('a last crumb of a food that a cellar keeps is no varied table: it takes a meal for everyone', () => {
    const kept = (fishKg: number) => ids({ stocks: new Map([...DULL, ['fish', fishKg], ['game', 5]]) });
    expect(kept(0.02)).toContain('build-fisherHut');
    expect(kept(1.9)).toContain('build-fisherHut');
    expect(kept(2)).toEqual([]); // twenty people eat 0.1 kg a day each
  });

  it('only the hut whose ground is in reach', () => {
    expect(ids({ gatheringSite: sites({ foragerHut: MEADOW }) })).toEqual(['build-foragerHut']);
    expect(ids({ gatheringSite: sites({}) })).toEqual([]);
    expect(ids({ gatheringSite: undefined })).toEqual([]);
  });

  it('one of each: not while one stands or is being built', () => {
    const standing = new Map(board().standing);
    expect(ids({ standing: standing.set('fisherHut', 1) })).toEqual(['build-foragerHut']);
    expect(ids({ underway: new Map([['foragerHut', 1]]) })).toEqual(['build-fisherHut']);
  });

  it('for a dull diet only once there are hands to spare', () => {
    expect(ids({ population: 11 })).toEqual([]);
    expect(ids({ population: 0 })).toEqual([]);
  });

  it('never two huts on one tile: the second waits a month', () => {
    expect(ids({ gatheringSite: sites({ fisherHut: BANK, foragerHut: BANK }) })).toEqual(['build-fisherHut']);
  });
});
