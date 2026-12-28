import { describe, expect, it } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { builtTiles, takenTiles, tilesUnder } from '../../src/sim/built-tiles.js';
import { World } from '../../src/sim/ecs.js';
import { Position, tileKey } from '../../src/sim/position.js';

const SQUARE = [
  { dx: 0, dy: 0 },
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 1, dy: 1 },
];

function build(world: World, x: number, y: number, state = 'active'): number {
  const e = world.createEntity();
  world.addComponent(e, Building, { typeId: 'woodenHouse', footprint: SQUARE, state });
  world.addComponent(e, Position, { x, y });
  return e;
}

const keys = (tiles: Array<[number, number]>): number[] => tiles.map(([x, y]) => tileKey(x, y)).sort((a, b) => a - b);
const sorted = (set: ReadonlySet<number>): number[] => [...set].sort((a, b) => a - b);

describe('tiles under buildings', () => {
  it('covers every footprint tile, or the one tile of a thing without a footprint', () => {
    expect(
      sorted(
        tilesUnder([
          { x: 3, y: 4, footprint: SQUARE },
          { x: 9, y: 9 },
        ]),
      ),
    ).toEqual(
      keys([
        [3, 4],
        [4, 4],
        [3, 5],
        [4, 5],
        [9, 9],
      ]),
    );
  });

  it('follows the buildings of the world, planned and ruined ones too, as they come and go', () => {
    const world = new World();
    const first = build(world, 1, 1);
    expect(sorted(builtTiles(world))).toEqual(
      keys([
        [1, 1],
        [2, 1],
        [1, 2],
        [2, 2],
      ]),
    );
    build(world, 5, 5, 'planned');
    build(world, 8, 8, 'ruin');
    world.destroyEntity(first);
    expect(sorted(builtTiles(world))).toEqual(
      keys([
        [5, 5],
        [6, 5],
        [5, 6],
        [6, 6],
        [8, 8],
        [9, 8],
        [8, 9],
        [9, 9],
      ]),
    );
  });

  it('follows a building replaced by another on the same entity', () => {
    const world = new World();
    const e = build(world, 1, 1);
    expect(builtTiles(world).size).toBe(4);
    world.addComponent(e, Building, { typeId: 'stoneHouse', footprint: [{ dx: 0, dy: 0 }] });
    expect(sorted(builtTiles(world))).toEqual(keys([[1, 1]]));
  });

  it('is worked out once while nothing comes or goes', () => {
    const world = new World();
    build(world, 1, 1);
    expect(builtTiles(world)).toBe(builtTiles(world));
  });

  it('adds the camp ground for a town with a camp, and leaves the buildings alone', () => {
    const world = new World();
    build(world, 1, 1);
    const camp = {
      fire: { x: 20, y: 20 },
      stockpile: { x: 22, y: 20 },
      tents: [{ x: 18, y: 20 }],
      spots: [{ x: 21, y: 21 }],
    };
    const taken = takenTiles(world, camp);
    for (const { x, y } of [camp.fire, camp.stockpile, ...camp.tents, ...camp.spots])
      expect(taken.has(tileKey(x, y)), `${x},${y}`).toBe(true);
    expect(taken.has(tileKey(2, 2))).toBe(true);
    expect(takenTiles(world, null)).toBe(builtTiles(world));
    expect(builtTiles(world).size).toBe(4);
  });
});
