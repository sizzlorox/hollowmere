/** What the council builds in a real town stands on ground of its own: dry,
 *  under no other building and on no road, and no road is laid under it. */
import { describe, expect, it } from 'vitest';
import { coveredTiles } from '../../src/sim/built-tiles.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { placeBuilding } from '../../src/sim/town-projects.js';
import { init, load, save, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

/** Every building tile that is wet, off the map, shared, in the camp or a road. */
function misplaced(): string[] {
  const town = ww.settlement!;
  const map = ww.currentWorld!;
  const roads = town.getRoadTiles();
  const camp = new Set(town.getCampTiles().map((t) => `${t.x},${t.y}`));
  const builtBy = new Map<string, string>();
  const isWet = (x: number, y: number): boolean => {
    const tile = map.getTile(x, y);
    return !tile || tile.terrain === 'water' || tile.river || tile.lake;
  };
  const out: string[] = [];
  for (const site of town.getBuildingSites()) {
    const name = `${site.typeId} at ${site.x},${site.y}`;
    // A bridge spans the river wherever it can be crossed, beside the camp too.
    const isBridge = site.typeId === 'bridge';
    for (const { x, y } of coveredTiles(site)) {
      const at = `${x},${y}`;
      if (isWet(x, y) !== isBridge) out.push(`${name}: ${at} is ${isBridge ? 'dry' : 'water'}`);
      if (builtBy.has(at)) out.push(`${name}: ${at} is under ${builtBy.get(at)}`);
      if (camp.has(at) && !isBridge) out.push(`${name}: ${at} is in the camp`);
      if (roads.has(at)) out.push(`${name}: ${at} is a road`);
      builtBy.set(at, name);
    }
  }
  for (const road of roads) {
    const [x, y] = road.split(',').map(Number);
    if (isWet(x, y)) out.push(`road at ${road} is water`);
  }
  return out;
}

describe('building footprints in a town of three years', () => {
  // 42 had its town board inside the bakery, 45 a building in the water.
  it.each([7, 42, 45])('seed %i: every building has dry ground of its own, off the roads', (seed) => {
    init(seed);
    for (let t = 0; t < 3 * TICKS_PER_YEAR; t++) tick();
    expect(ww.settlement!.getBuildingSites().length).toBeGreaterThan(20);
    expect(ww.settlement!.getRoadTiles().size).toBeGreaterThan(20);
    expect(misplaced()).toEqual([]);
  });
});

describe('a save from before the council looked at whole footprints', () => {
  it('loads with its buildings and roads as they were, and builds on clear ground from then on', async () => {
    init(42);
    const days = (n: number): void => {
      for (let t = 0; t < n * TICKS_PER_DAY; t++) tick();
    };
    days(20);
    const house = ww.settlement!.getBuildingSites().find((b) => b.typeId === 'woodenHouse')!;
    placeBuilding(ww.settlement!, 'townBoard', { x: house.x + 1, y: house.y + 1 }, [`${house.x},${house.y + 1}`]);
    const old = misplaced();
    expect(old).toHaveLength(2);
    const count = ww.settlement!.getBuildingSites().length;

    const file = await save();
    init(7);
    await load(file);
    expect(misplaced()).toEqual(old);
    days(100);
    expect(ww.settlement!.getBuildingSites().length).toBeGreaterThan(count + 3);
    expect(misplaced()).toEqual(old);
  });
});
