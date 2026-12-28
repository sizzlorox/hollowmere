import { describe, it, expect } from 'vitest';
import { campOrigin } from '../../src/sim/camp.js';
import { generateWorld, type Tile, type World } from '../../src/sim/worldgen.js';
import { init, tick } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';

/** A tiny hand-built world: water everywhere except the listed land tiles. */
function fakeWorld(width: number, height: number, land: Array<[number, number]>): World {
  const isLand = new Set(land.map(([x, y]) => `${x},${y}`));
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles.push({
        x,
        y,
        elevation: 0.5,
        terrain: isLand.has(`${x},${y}`) ? 'grass' : 'water',
        river: false,
        lake: false,
        fertility: 0.5,
        moisture: 0.5,
        forestDensity: 0,
        forestAge: 0,
        deposit: 'none',
        meadow: false,
        wildFood: false,
      });
    }
  }
  return {
    seed: 0,
    width,
    height,
    tiles,
    getTile: (x, y) => (x >= 0 && y >= 0 && x < width && y < height ? tiles[y * width + x] : undefined),
  };
}

describe('campOrigin: the settlers camp sits near the map centre, on land', () => {
  it('picks the centre tile when it is land', () => {
    const land: Array<[number, number]> = [];
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) land.push([x, y]);
    expect(campOrigin(fakeWorld(10, 10, land))).toEqual({ x: 5, y: 5 });
  });

  it('walks out to the nearest land tile when the centre is water', () => {
    expect(
      campOrigin(
        fakeWorld(10, 10, [
          [7, 5],
          [0, 0],
        ]),
      ),
    ).toEqual({ x: 7, y: 5 });
  });

  it('is never on water, river or lake in a generated world', () => {
    const world = generateWorld(42);
    const o = campOrigin(world);
    const t = world.getTile(o.x, o.y)!;
    expect(t.terrain).not.toBe('water');
    expect(t.river || t.lake).toBe(false);
    expect(Math.abs(o.x - world.width / 2)).toBeLessThan(world.width / 4);
    expect(Math.abs(o.y - world.height / 2)).toBeLessThan(world.height / 4);
  });
});

describe('a new world: villagers and the first building start at the camp, not the map corner', () => {
  it('spawns settlers and places the first council building away from the map edge', () => {
    init(42);
    for (let i = 0; i < 5; i++) tick();
    const s = renderState();
    const margin = 32;
    expect(s.villagers.length).toBeGreaterThan(0);
    for (const v of s.villagers) {
      expect(v.x).toBeGreaterThan(margin);
      expect(v.y).toBeGreaterThan(margin);
    }
    expect(s.buildings.length).toBeGreaterThan(0);
    for (const b of s.buildings) {
      expect(b.x).toBeGreaterThan(margin);
      expect(b.y).toBeGreaterThan(margin);
    }
  });
});
