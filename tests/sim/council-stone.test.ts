/** The council orders a quarry at a stone deposit once the town is settled,
 *  and replaces wooden houses with stone ones as the store allows. */
import { describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { Council, type CouncilDecision, type SiteContext, type TownBoardKnowledge } from '../../src/sim/council.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const DEPOSIT = { x: 100, y: 110 };
const OLD_HOUSE = { x: 124, y: 128 };
const HOUSE_STONE = simData.buildings.find((b) => b.id === 'stoneHouse')!.materials.stone!;
const [SPRING, SUMMER, AUTUMN, WINTER] = [0, 1, 2, 3];

/** A settled town of thirty with food for years and everything else built. */
function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  const stands = [
    'woodcutter',
    'well',
    'hunterLodge',
    'townBoard',
    'burialGround',
    'school',
    'chapel',
    'tradingPost',
    'tavern',
    'fisherHut',
    'foragerHut',
  ];
  return {
    tick: 0,
    year: 4,
    month: 1,
    season: SPRING,
    population: 30,
    stocks: new Map([
      ['food', 5000],
      ['log', 500],
      ['plank', 20],
      ['stone', 0],
    ]),
    consumptionPerMonth: new Map([['food', 60]]),
    productionPerMonth: new Map([['food', 200]]),
    housingCapacity: 60,
    housingOccupied: 30,
    children: 0,
    dead: 0,
    bridgeSite: null,
    standing: new Map([['woodenHouse', 12], ...stands.map((id): [string, number] => [id, 1])]),
    underway: new Map(),
    quarrySite: () => DEPOSIT,
    oldHouse: () => OLD_HOUSE,
    ...over,
  };
}
const withStone = (stone: number, plank = 20): Partial<TownBoardKnowledge> => ({
  stocks: new Map([...board().stocks, ['stone', stone], ['plank', plank]]),
  standing: new Map([...board().standing!, ['quarry', 1]]),
});

const context: SiteContext = {
  homes: [OLD_HOUSE],
  storage: [],
  resources: [],
  roads: new Set(),
  buildings: [OLD_HOUSE],
  canPave: () => true,
  purpose: 'workshop',
  candidates: generateWorld(42).tiles.filter((t) => t.terrain !== 'water'),
};

function orders(over: Partial<TownBoardKnowledge> = {}): CouncilDecision[] {
  const b = board(over);
  const council = new Council(42);
  return council.act(b.tick, b, council.prioritise(council.assess(b), b), context).filter((d) => d.type === 'project');
}
const ids = (over: Partial<TownBoardKnowledge>): string[] => orders(over).map((d) => d.projectId!);
const HUNGRY = {
  stocks: new Map([...board().stocks, ['food', 20]]),
  consumptionPerMonth: new Map([['food', 120]]),
  productionPerMonth: new Map([['food', 0]]),
};

describe('the council orders a quarry', () => {
  it('on the stone deposit the board names, with a road to it, and says why', () => {
    const [quarry] = orders();
    expect(quarry).toMatchObject({ projectId: 'build-quarry', buildingTypeId: 'quarry', site: DEPOSIT });
    const [x, y] = quarry.roadTiles!.at(-1)!.split(',').map(Number);
    expect(Math.abs(x - DEPOSIT.x) + Math.abs(y - DEPOSIT.y)).toBe(1);
    expect(quarry.reasons.join(' ')).toMatch(/stone in reach and nobody digs it/);
  });

  it('one is enough, standing or being built', () => {
    expect(ids({ standing: new Map([...board().standing!, ['quarry', 1]]) })).not.toContain('build-quarry');
    expect(ids({ underway: new Map([['quarry', 1]]) })).not.toContain('build-quarry');
  });

  it('none without a deposit in reach, in a small camp, or while food runs short', () => {
    expect(ids({ quarrySite: () => null })).not.toContain('build-quarry');
    expect(ids({ quarrySite: undefined })).not.toContain('build-quarry');
    expect(ids({ population: simData.stonework.minPopulation - 1 })).not.toContain('build-quarry');
    expect(ids(HUNGRY)).not.toContain('build-quarry');
  });
});

describe('the council replaces a wooden house with a stone one', () => {
  it('on the old house itself once the store holds the materials, laying no road', () => {
    const [upgrade] = orders(withStone(HOUSE_STONE));
    expect(upgrade).toMatchObject({ projectId: 'rebuild-stoneHouse', buildingTypeId: 'stoneHouse', site: OLD_HOUSE });
    expect(upgrade.roadTiles).toBeUndefined();
    expect(upgrade.reasons.join(' ')).toMatch(/30 stone and 10 planks in store.*burns less firewood/);
  });

  it('not one stone or plank short', () => {
    expect(ids(withStone(HOUSE_STONE - 1))).not.toContain('rebuild-stoneHouse');
    expect(ids(withStone(HOUSE_STONE, 9))).not.toContain('rebuild-stoneHouse');
  });

  it('in spring and summer only: autumn is too late to finish before the frost', () => {
    const inSeason = (season: number): string[] => ids({ ...withStone(HOUSE_STONE), season });
    expect([SPRING, SUMMER, AUTUMN, WINTER].map((s) => inSeason(s).includes('rebuild-stoneHouse'))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('keeps the site in the chronicle through a save, and refuses one that is no tile', () => {
    const council = new Council(42);
    const b = board(withStone(HOUSE_STONE));
    council.act(b.tick, b, council.prioritise(council.assess(b), b), context);
    const loaded = new Council(42);
    loaded.setState(JSON.parse(JSON.stringify(council.getState())));
    expect(loaded.chronicle().find((e) => e.projectId === 'rebuild-stoneHouse')?.site).toEqual(OLD_HOUSE);
    for (const site of [null, 3, { x: 1 }, { x: 1.5, y: 2 }]) {
      const state = council.getState();
      expect(
        () => loaded.setState({ ...state, entries: state.entries.map((e) => ({ ...e, site })) } as never),
        JSON.stringify(site),
      ).toThrow(RangeError);
    }
  });

  it('not a house it has repaired at the same meeting', () => {
    const damaged = { ...OLD_HOUSE, typeId: 'woodenHouse', condition: 0.3, repairOrdered: false };
    expect(ids({ ...withStone(HOUSE_STONE), damagedBuildings: [damaged] })).toEqual(['repair']);
    const elsewhere = { ...damaged, x: OLD_HOUSE.x + 9 };
    expect(ids({ ...withStone(HOUSE_STONE), damagedBuildings: [elsewhere] })).toEqual(['repair', 'rebuild-stoneHouse']);
  });

  it('one at a time, and never while people lack homes or food, the town burns, or no house is left to replace', () => {
    const stone = withStone(HOUSE_STONE);
    expect(ids(stone)).toContain('rebuild-stoneHouse');
    expect(ids({ ...stone, underway: new Map([['stoneHouse', 1]]) })).not.toContain('rebuild-stoneHouse');
    expect(ids({ ...stone, housingOccupied: 60, population: 60 })).not.toContain('rebuild-stoneHouse');
    expect(ids({ ...stone, ...HUNGRY, stocks: new Map([...stone.stocks!, ['food', 20]]) })).not.toContain(
      'rebuild-stoneHouse',
    );
    expect(ids({ ...stone, burning: true })).not.toContain('rebuild-stoneHouse');
    expect(ids({ ...stone, oldHouse: () => null })).not.toContain('rebuild-stoneHouse');
  });
});
