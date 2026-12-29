/** The council digs the town's well early, once, where people can stand round it. */
import { describe, expect, it } from 'vitest';
import { Council, type CouncilDecision, type SiteContext, type TownBoardKnowledge } from '../../src/sim/council.js';
import { generateWorld } from '../../src/sim/worldgen.js';

/** A camp in its second month: plenty of food, a house and a lodge under way. */
function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  return {
    tick: 0,
    year: 0,
    month: 1,
    season: 0,
    population: 8,
    stocks: new Map([
      ['food', 2000],
      ['bread', 0],
      ['cheese', 0],
    ]),
    consumptionPerMonth: new Map([
      ['food', 24],
      ['bread', 2],
      ['cheese', 2],
    ]),
    productionPerMonth: new Map([['food', 66]]),
    housingCapacity: 12,
    housingOccupied: 8,
    children: 0,
    dead: 0,
    bridgeSite: null,
    standing: new Map(),
    underway: new Map([
      ['woodenHouse', 1],
      ['hunterLodge', 1],
    ]),
    ...over,
  };
}
function orders(b: TownBoardKnowledge, context: SiteContext | null = null): CouncilDecision[] {
  const council = new Council(42);
  return council.act(b.tick, b, council.prioritise(council.assess(b), b), context).filter((d) => d.type === 'project');
}

describe('the council orders a well', () => {
  it('with the woodcutter in the second month, before any craft, and says why', () => {
    const decisions = orders(board());
    expect(decisions.map((d) => d.projectId)).toEqual(['woodcutter', 'well']);
    expect(decisions[1].reasons.join(' ')).toMatch(/river to drink/);
  });

  it('once: not while one stands or is being dug, again when it is lost, never for an empty town', () => {
    const settled: ReadonlyArray<[string, number]> = [
      ['woodenHouse', 1],
      ['hunterLodge', 1],
      ['woodcutter', 1],
    ];
    const wells = (over: Partial<TownBoardKnowledge>): number =>
      orders(board({ standing: new Map(settled), underway: new Map(), ...over })).filter((d) => d.projectId === 'well')
        .length;
    expect(wells({ standing: new Map([...settled, ['well', 1]]) })).toBe(0);
    expect(wells({ underway: new Map([['well', 1]]) })).toBe(0);
    expect(wells({})).toBe(1);
    expect(wells({ population: 0 })).toBe(0);
  });

  it('on the nearest ground to the homes with room to stand all round it', () => {
    const house = { x: 124, y: 128 };
    const lodge = { x: 128, y: 124 };
    const context: SiteContext = {
      homes: [house],
      storage: [],
      resources: [],
      roads: new Set(),
      buildings: [house, lodge],
      canPave: () => true,
      purpose: 'workshop',
      candidates: generateWorld(42).tiles.filter((t) => t.terrain !== 'water'),
    };
    const well = orders(board(), context).find((d) => d.projectId === 'well')!;
    const gap = (b: { x: number; y: number }): number =>
      Math.max(Math.abs(b.x - well.site!.x), Math.abs(b.y - well.site!.y));
    expect(well.buildingTypeId).toBe('well');
    expect(gap(house)).toBe(3);
    expect(gap(lodge)).toBeGreaterThanOrEqual(3);
  });
});
