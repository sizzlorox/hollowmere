/** The council orders a storehouse before the stores are full, and a cellar
 *  once food rots faster than it should. */
import { describe, expect, it } from 'vitest';
import {
  Council,
  type CouncilDecision,
  type SiteContext,
  type StorageKnowledge,
  type TownBoardKnowledge,
} from '../../src/sim/council.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const HOME = { x: 124, y: 128 };
const ROOMY: StorageKnowledge = {
  storedKg: 1000,
  capacityKg: 5000,
  orderedKg: 0,
  expectedKg: 1500,
  cellarSavesKgPerMonth: 0,
};

/** A settled town of thirty with nothing else to want. */
function board(storage: Partial<StorageKnowledge> | null, over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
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
    season: 1,
    population: 30,
    stocks: new Map([
      ['food', 5000],
      ['log', 500],
    ]),
    consumptionPerMonth: new Map([['food', 90]]),
    productionPerMonth: new Map([['food', 200]]),
    housingCapacity: 60,
    housingOccupied: 30,
    children: 0,
    dead: 0,
    bridgeSite: null,
    standing: new Map([['woodenHouse', 12], ...stands.map((id): [string, number] => [id, 1])]),
    underway: new Map(),
    ...(storage ? { storage: { ...ROOMY, ...storage } } : {}),
    ...over,
  };
}

const context: SiteContext = {
  homes: [HOME],
  storage: [],
  resources: [],
  roads: new Set(),
  buildings: [HOME],
  canPave: () => true,
  purpose: 'workshop',
  candidates: generateWorld(42).tiles.filter((t) => t.terrain !== 'water'),
};

function orders(b: TownBoardKnowledge): CouncilDecision[] {
  const council = new Council(42);
  return council.act(b.tick, b, council.prioritise(council.assess(b), b), context).filter((d) => d.type === 'project');
}
const ids = (b: TownBoardKnowledge): string[] => orders(b).map((d) => d.projectId!);

describe('a storehouse', () => {
  it('is ordered on a site of its own when the harvest is expected to fill the stores', () => {
    const order = orders(board({ expectedKg: 4600 })).find((d) => d.projectId === 'storehouse')!;
    expect(order).toMatchObject({ buildingTypeId: 'storehouse' });
    expect(order.site).toBeDefined();
    expect(order.reasons.join(' ')).toMatch(
      /1000 kg of goods and room for 5000 kg; 4600 kg expected by the next harvest/,
    );
  });

  it('is not ordered while there is room, counting the room being built', () => {
    expect(ids(board({}))).not.toContain('storehouse');
    expect(ids(board({ expectedKg: 4600, orderedKg: 3000 }))).not.toContain('storehouse');
    expect(ids(board({ storedKg: 4000, expectedKg: 4200 }))).not.toContain('storehouse');
    expect(ids(board(null))).not.toContain('storehouse');
  });

  it('goes before a workshop once the stores are full, and after it while they only fill', () => {
    const noCloth = {
      stocks: new Map([
        ['food', 5000],
        ['log', 500],
        ['pottery', 0],
      ]),
      consumptionPerMonth: new Map([
        ['food', 90],
        ['pottery', 1],
      ]),
    };
    const rank = (storage: Partial<StorageKnowledge>): string[] => {
      const council = new Council(42);
      const b = board(storage, noCloth);
      return council
        .prioritise(council.assess(b), b)
        .map((p) => p.id)
        .filter((id) => id === 'pottery-shortfall' || id === 'storage-full');
    };
    expect(rank({ storedKg: 4900, expectedKg: 4900 })).toEqual(['storage-full', 'pottery-shortfall']);
    expect(rank({ storedKg: 4000, expectedKg: 4600 })).toEqual(['pottery-shortfall', 'storage-full']);
  });
});

describe('a cellar', () => {
  it('is ordered once it would save a fifth of the meals, with the reason', () => {
    const order = orders(board({ cellarSavesKgPerMonth: 20 })).find((d) => d.projectId === 'cellar')!;
    expect(order.buildingTypeId).toBe('cellar');
    expect(order.reasons.join(' ')).toMatch(/food is spoiling: a cellar would keep 20 kg a month from rotting/);
  });

  it('is not ordered for a little rot, in a small camp, or before the town is fed', () => {
    expect(ids(board({ cellarSavesKgPerMonth: 10 }))).not.toContain('cellar');
    expect(ids(board({ cellarSavesKgPerMonth: 20 }, { population: 8 }))).not.toContain('cellar');
    expect(ids(board({ cellarSavesKgPerMonth: 0 }, { consumptionPerMonth: new Map() }))).not.toContain('cellar');
  });
});
