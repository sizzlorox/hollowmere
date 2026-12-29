import { describe, it, expect } from 'vitest';
import { tilesUnder } from '../../src/sim/built-tiles.js';
import { buildSiteContext, type SiteSource } from '../../src/sim/site-context.js';
import type { Tile, World } from '../../src/sim/worldgen.js';

const tile = (x: number, y: number, over: Partial<Tile> = {}): Tile => ({
  x,
  y,
  elevation: 0.5,
  terrain: 'grass' as Tile['terrain'],
  river: false,
  lake: false,
  fertility: 0.5,
  moisture: 0.5,
  forestDensity: 0,
  forestAge: 0,
  deposit: 'none' as Tile['deposit'],
  meadow: false,
  wildFood: false,
  ...over,
});

const world = (tiles: Tile[]): World => ({
  seed: 1,
  width: tiles.length,
  height: 1,
  tiles,
  getTile: (x, y) => tiles.find((t) => t.x === x && t.y === y),
});

/** An empty town with its camp at 9,9, and what a test changes. */
const town = (over: Partial<SiteSource> = {}): SiteSource => ({
  getBuildings: () => [],
  getRoadTiles: () => new Set(),
  getCamp: () => ({ x: 9, y: 9 }),
  getBuiltTiles: () => new Set(),
  getTakenTiles: () => new Set(),
  ...over,
});

describe('buildSiteContext', () => {
  it('offers only dry tiles under no building, camp or road, and paves the camp but no building', () => {
    const tiles = [
      tile(0, 0),
      tile(1, 0, { terrain: 'water' as Tile['terrain'] }),
      tile(2, 0, { river: true }),
      tile(3, 0, { lake: true }),
      tile(4, 0),
      tile(5, 0),
      tile(6, 0),
      tile(7, 0),
    ];
    const house = [
      { x: 4, y: 0 },
      { x: 5, y: 0 },
    ];
    const settlement = town({
      getBuildings: () => [{ x: 4, y: 0, typeId: 'woodenHouse' }],
      getRoadTiles: () => new Set(['0,0']),
      getBuiltTiles: () => tilesUnder(house),
      getTakenTiles: () => tilesUnder([...house, { x: 6, y: 0 }]),
    });
    const ctx = buildSiteContext(settlement, world(tiles));
    expect(ctx.candidates.map((t) => t.x)).toEqual([7]);
    expect(ctx.roads.has('0,0')).toBe(true);
    expect([-1, 0, 1, 2, 3, 4, 5, 6, 7, 8].filter((x) => ctx.canPave(x, 0))).toEqual([0, 6, 7]);
  });

  it('sorts placed buildings into homes and storage by category', () => {
    const settlement = town({
      getBuildings: () => [
        { x: 1, y: 1, typeId: 'woodenHouse' },
        { x: 2, y: 2, typeId: 'storehouse' },
        { x: 3, y: 3, typeId: 'smithy' },
      ],
    });
    const ctx = buildSiteContext(settlement, world([tile(0, 0)]));
    expect(ctx.homes).toEqual([{ x: 1, y: 1 }]);
    expect(ctx.storage).toEqual([{ x: 2, y: 2 }]);
    expect(ctx.buildings).toHaveLength(3);
  });

  it('treats the founders camp as home until the town has a house', () => {
    const settlement = town({
      getBuildings: () => [{ x: 2, y: 2, typeId: 'storehouse' }],
      getCamp: () => ({ x: 7, y: 3 }),
    });
    const ctx = buildSiteContext(settlement, world([tile(0, 0)]));
    expect(ctx.homes).toEqual([{ x: 7, y: 3 }]);
  });
});
