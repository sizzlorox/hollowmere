import { describe, it, expect } from 'vitest';
import { buildSiteContext } from '../../src/sim/site-context.js';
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

describe('buildSiteContext', () => {
  it('offers only dry, unoccupied tiles as candidates', () => {
    const tiles = [
      tile(0, 0),
      tile(1, 0, { terrain: 'water' as Tile['terrain'] }),
      tile(2, 0, { river: true }),
      tile(3, 0, { lake: true }),
      tile(4, 0),
      tile(5, 0),
    ];
    const settlement = {
      getBuildings: () => [{ x: 4, y: 0, typeId: 'woodenHouse' }],
      getRoadTiles: () => new Set(['0,0']),
      getCamp: () => ({ x: 0, y: 0 }),
    };
    const ctx = buildSiteContext(settlement, world(tiles));
    expect(ctx.candidates.map((t) => t.x)).toEqual([0, 5]);
    expect(ctx.roads.has('0,0')).toBe(true);
  });

  it('sorts placed buildings into homes and storage by category', () => {
    const settlement = {
      getBuildings: () => [
        { x: 1, y: 1, typeId: 'woodenHouse' },
        { x: 2, y: 2, typeId: 'storehouse' },
        { x: 3, y: 3, typeId: 'smithy' },
      ],
      getRoadTiles: () => new Set<string>(),
      getCamp: () => ({ x: 9, y: 9 }),
    };
    const ctx = buildSiteContext(settlement, world([tile(0, 0)]));
    expect(ctx.homes).toEqual([{ x: 1, y: 1 }]);
    expect(ctx.storage).toEqual([{ x: 2, y: 2 }]);
    expect(ctx.buildings).toHaveLength(3);
  });

  it('treats the founders camp as home until the town has a house', () => {
    const settlement = {
      getBuildings: () => [{ x: 2, y: 2, typeId: 'storehouse' }],
      getRoadTiles: () => new Set<string>(),
      getCamp: () => ({ x: 7, y: 3 }),
    };
    const ctx = buildSiteContext(settlement, world([tile(0, 0)]));
    expect(ctx.homes).toEqual([{ x: 7, y: 3 }]);
  });
});
