import { describe, it, expect } from 'vitest';
import {
  choosePen,
  herdAnimals,
  isLivestockId,
  LIVESTOCK_ID_BASE,
  PEN_H,
  PEN_W,
  type PenGround,
} from '../../src/worker/render-livestock.js';
import type { Tile, World } from '../../src/sim/worldgen.js';

/** A 40x40 grass world with water where `wet` says so. */
function world(wet: (x: number, y: number) => boolean): World {
  const size = 40;
  const tiles: Tile[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({
        x, y, elevation: 0.3, terrain: wet(x, y) ? 'water' : 'grass', river: false, lake: false, fertility: 0.5,
        moisture: 0.5, forestDensity: 0, forestAge: 0, deposit: 'none', meadow: false, wildFood: false,
      } as Tile);
    }
  }
  return { seed: 1, width: size, height: size, tiles, getTile: (x, y) => (x >= 0 && y >= 0 && x < size && y < size ? tiles[y * size + x] : undefined) };
}

describe('choosePen', () => {
  it('picks dry, unoccupied land near the anchor, in the open when it can', () => {
    const occupied = new Set<string>();
    for (let y = 18; y <= 22; y++) for (let x = 18; x <= 22; x++) occupied.add(`${x},${y}`);
    // Water west of x = 15; a wood covers the south-east quarter.
    const ground: PenGround = {
      world: world((x) => x < 15),
      occupied,
      tree: (x, y) => x > 20 && y > 20,
    };
    const pen = choosePen({ x: 20, y: 20 }, ground)!;
    expect(pen).not.toBeNull();
    expect([pen.w, pen.h]).toEqual([PEN_W, PEN_H]);
    for (let y = pen.y; y < pen.y + pen.h; y++) {
      for (let x = pen.x; x < pen.x + pen.w; x++) {
        expect(x, `${x},${y}`).toBeGreaterThanOrEqual(15);
        expect(occupied.has(`${x},${y}`), `${x},${y}`).toBe(false);
        expect(ground.tree(x, y), `${x},${y}`).toBe(false);
      }
    }
    expect(Math.max(Math.abs(pen.x + pen.w / 2 - 20), Math.abs(pen.y + pen.h / 2 - 20))).toBeLessThanOrEqual(6);
  });

  it('finds nothing on a world of water', () => {
    expect(choosePen({ x: 20, y: 20 }, { world: world(() => true), occupied: new Set(), tree: () => false })).toBeNull();
  });
});

describe('herdAnimals', () => {
  const pen = { x: 10, y: 10, w: PEN_W, h: PEN_H };

  it('one animal per head inside the pen; a newborn adds an id, keeping the others', () => {
    const small = herdAnimals(new Map([['sheep', 2], ['chicken', 3]]), pen, 12 * 60);
    const grown = herdAnimals(new Map([['sheep', 3], ['chicken', 3]]), pen, 12 * 60);
    expect(small.map((a) => a.species).sort()).toEqual(['chicken', 'chicken', 'chicken', 'sheep', 'sheep']);
    for (const a of grown) {
      expect(isLivestockId(a.id)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(pen.x);
      expect(a.x).toBeLessThan(pen.x + pen.w);
      expect(a.y).toBeGreaterThanOrEqual(pen.y);
      expect(a.y).toBeLessThan(pen.y + pen.h);
    }
    const before = new Map(small.map((a) => [a.id, a]));
    for (const a of grown.filter((g) => before.has(g.id))) expect(a).toEqual(before.get(a.id));
    expect(grown.filter((g) => !before.has(g.id)).map((a) => a.species)).toEqual(['sheep']);
    expect(new Set(grown.map((a) => a.id)).size).toBe(grown.length);
  });

  it('ids are disjoint from ecology animal ids', () => {
    expect(isLivestockId(0)).toBe(false);
    expect(isLivestockId(LIVESTOCK_ID_BASE - 1)).toBe(false);
    expect(isLivestockId(LIVESTOCK_ID_BASE)).toBe(true);
  });
});
