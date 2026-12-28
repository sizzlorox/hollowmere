import { describe, it, expect } from 'vitest';
import {
  choosePasture,
  choosePen,
  herdAnimals,
  herdGrounds,
  isLivestockId,
  LIVESTOCK_ID_BASE,
  PASTURE_H,
  PASTURE_W,
  PEN_H,
  PEN_W,
  type Pen,
  type PenGround,
} from '../../src/worker/render-livestock.js';
import { tileKey } from '../../src/sim/position.js';
import type { Tile, World } from '../../src/sim/worldgen.js';

/** A 40x40 grass world with water where `wet` says so. */
function world(wet: (x: number, y: number) => boolean): World {
  const size = 40;
  const tiles: Tile[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({
        x,
        y,
        elevation: 0.3,
        terrain: wet(x, y) ? 'water' : 'grass',
        river: false,
        lake: false,
        fertility: 0.5,
        moisture: 0.5,
        forestDensity: 0,
        forestAge: 0,
        deposit: 'none',
        meadow: false,
        wildFood: false,
      } as Tile);
    }
  }
  return {
    seed: 1,
    width: size,
    height: size,
    tiles,
    getTile: (x, y) => (x >= 0 && y >= 0 && x < size && y < size ? tiles[y * size + x] : undefined),
  };
}

describe('choosePen', () => {
  it('picks dry, unoccupied land near the anchor, in the open when it can', () => {
    const occupied = new Set<number>();
    for (let y = 18; y <= 22; y++) for (let x = 18; x <= 22; x++) occupied.add(tileKey(x, y));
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
        expect(occupied.has(tileKey(x, y)), `${x},${y}`).toBe(false);
        expect(ground.tree(x, y), `${x},${y}`).toBe(false);
      }
    }
    expect(Math.max(Math.abs(pen.x + pen.w / 2 - 20), Math.abs(pen.y + pen.h / 2 - 20))).toBeLessThanOrEqual(6);
  });

  it('finds nothing on a world of water', () => {
    expect(
      choosePen({ x: 20, y: 20 }, { world: world(() => true), occupied: new Set(), tree: () => false }),
    ).toBeNull();
  });
});

describe('herdAnimals', () => {
  const pen = { x: 10, y: 10, w: PEN_W, h: PEN_H };

  it('one animal per head inside the pen; a newborn adds an id, keeping the others', () => {
    const small = herdAnimals(
      new Map([
        ['sheep', 2],
        ['chicken', 3],
      ]),
      { pen, pasture: null },
      12 * 60,
    );
    const grown = herdAnimals(
      new Map([
        ['sheep', 3],
        ['chicken', 3],
      ]),
      { pen, pasture: null },
      12 * 60,
    );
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

describe('the herd goes out to pasture by day and home to its pen at night', () => {
  const pen = { x: 10, y: 10, w: PEN_W, h: PEN_H };
  const pasture = { x: 17, y: 9, w: PASTURE_W, h: PASTURE_H };
  const grounds = { pen, pasture };
  const herd = new Map([
    ['cattle', 3],
    ['sheep', 4],
    ['chicken', 5],
  ]);
  const inside = (r: Pen, a: { x: number; y: number }) =>
    a.x >= r.x && a.x < r.x + r.w && a.y >= r.y && a.y < r.y + r.h;
  const DAY = 1440;

  it.each([1, 2, 3, 40])('day %i: in the pen resting before dawn and by 22:00, on the pasture at noon', (day) => {
    for (const minute of [2 * 60, 5 * 60, 22 * 60, 23 * 60 + 59]) {
      for (const a of herdAnimals(herd, grounds, day * DAY + minute)) {
        expect(inside(pen, a), `${a.species} ${a.id} at ${minute}`).toBe(true);
        expect(a.state, `${a.species} ${a.id} at ${minute}`).toBe('rest');
      }
    }
    for (const minute of [10 * 60, 12 * 60, 15 * 60]) {
      for (const a of herdAnimals(herd, grounds, day * DAY + minute)) {
        expect(inside(pasture, a), `${a.species} ${a.id} at ${minute}`).toBe(true);
      }
    }
  });

  it('walks between pen and pasture one tile at a time, drawn walking whenever it moves', () => {
    let last = new Map(herdAnimals(herd, grounds, DAY).map((a) => [a.id, a]));
    const walked = new Set<number>();
    for (let t = DAY + 1; t <= 4 * DAY; t++) {
      const now = herdAnimals(herd, grounds, t);
      for (const a of now) {
        const b = last.get(a.id)!;
        const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        expect(d, `${a.species} ${a.id} at tick ${t}`).toBeLessThanOrEqual(1);
        if (d === 1) {
          expect(a.state, `${a.species} ${a.id} at tick ${t}`).toBe('wander');
          walked.add(a.id);
        }
      }
      last = new Map(now.map((a) => [a.id, a]));
    }
    expect(walked.size).toBe(12);
  });

  it('drawn walking, it stands somewhere else than half an hour before: no step straight back', () => {
    // tests/sim/motion-and-work.test.ts samples a wild animal's behaviour step (30 game minutes).
    const WINDOW = 30;
    for (let t = DAY + WINDOW; t <= 4 * DAY; t++) {
      const before = new Map(herdAnimals(herd, grounds, t - WINDOW).map((a) => [a.id, a]));
      for (const a of herdAnimals(herd, grounds, t)) {
        if (a.state !== 'wander') continue;
        const b = before.get(a.id)!;
        expect([a.x, a.y], `${a.species} ${a.id} at tick ${t}`).not.toEqual([b.x, b.y]);
      }
    }
  });

  it('without a pasture the herd grazes in its pen all day', () => {
    for (const minute of [3 * 60, 12 * 60, 22 * 60]) {
      for (const a of herdAnimals(herd, { pen, pasture: null }, 2 * DAY + minute)) expect(inside(pen, a)).toBe(true);
    }
  });
});

describe('herdGrounds', () => {
  const anchor = { x: 20, y: 20 };
  const grass = world(() => false);
  const groundWith = (built: readonly Pen[]): PenGround => {
    const occupied = new Set<number>();
    for (const { x, y, w, h } of built)
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) occupied.add(tileKey(x + dx, y + dy));
    return { world: grass, occupied, tree: () => false };
  };
  /** The one tile at the corner of `pen`, built on. */
  const cornerOf = ({ x, y }: Pen): Pen => ({ x, y, w: 1, h: 1 });

  it('stay where they are while clear, though better ground opens up', () => {
    const inTheWay = choosePen(anchor, groundWith([]))!;
    const kept = herdGrounds(null, anchor, groundWith([cornerOf(inTheWay)]))!;
    expect(kept.pen).not.toEqual(inTheWay);
    expect(herdGrounds(kept, anchor, groundWith([]))).toBe(kept);
    expect(herdGrounds(null, anchor, groundWith([]))!.pen).toEqual(inTheWay);
  });

  it('keep the pen when only the pasture is built over, and move whole when the pen is', () => {
    const kept = herdGrounds(null, anchor, groundWith([]))!;
    const beside = herdGrounds(kept, anchor, groundWith([cornerOf(kept.pasture!)]))!;
    expect(beside.pen).toEqual(kept.pen);
    expect(beside.pasture).not.toBeNull();
    expect(beside.pasture).not.toEqual(kept.pasture);
    expect(herdGrounds(kept, anchor, groundWith([cornerOf(kept.pen)]))!.pen).not.toEqual(kept.pen);
  });
});

describe('choosePasture', () => {
  it('lies on clear open land beside the pen, apart from it, never on buildings, water or trees', () => {
    const occupied = new Set<number>();
    for (let y = 18; y <= 22; y++) for (let x = 18; x <= 22; x++) occupied.add(tileKey(x, y));
    const ground: PenGround = { world: world((x) => x < 15), occupied, tree: (x, y) => x > 26 && y > 26 };
    const pen = choosePen({ x: 20, y: 20 }, ground)!;
    const pasture = choosePasture({ x: 20, y: 20 }, pen, ground)!;
    expect(pasture).not.toBeNull();
    expect([pasture.w, pasture.h]).toEqual([PASTURE_W, PASTURE_H]);
    // A visible gap of one or two tiles between pen and pasture.
    const gapX = Math.max(pasture.x - (pen.x + pen.w), pen.x - (pasture.x + pasture.w));
    const gapY = Math.max(pasture.y - (pen.y + pen.h), pen.y - (pasture.y + pasture.h));
    expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(1);
    expect(Math.max(gapX, gapY)).toBeLessThanOrEqual(2);
    for (let y = pasture.y; y < pasture.y + pasture.h; y++) {
      for (let x = pasture.x; x < pasture.x + pasture.w; x++) {
        expect(x, `${x},${y}`).toBeGreaterThanOrEqual(15);
        expect(occupied.has(tileKey(x, y)), `${x},${y}`).toBe(false);
        expect(ground.tree(x, y), `${x},${y}`).toBe(false);
      }
    }
  });

  it('is null when the land around the pen is all built over', () => {
    const occupied = new Set<number>();
    for (let y = 0; y < 40; y++)
      for (let x = 0; x < 40; x++) if (x < 10 || x > 14 || y < 10 || y > 13) occupied.add(tileKey(x, y));
    const pen = { x: 10, y: 10, w: PEN_W, h: PEN_H };
    expect(choosePasture({ x: 12, y: 12 }, pen, { world: world(() => false), occupied, tree: () => false })).toBeNull();
  });
});
