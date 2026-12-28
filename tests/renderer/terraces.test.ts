/**
 * Terraces: the rolling heightmap as stepped ground (terraces.ts), and the
 * banks as the frame draws them over the floor, with feet and depth unchanged.
 */
import { describe, it, expect } from 'vitest';
import {
  BANK_COURSES,
  CLIFF_GRADE,
  LEVEL_STEP,
  cliffMask,
  levelledPlots,
  terraceMask,
  terraceRelief,
  worldTerraces,
} from '../../src/renderer/terraces';
import { MIN_RUN, NO_BANK, bankShade, banksUnder } from '../../src/renderer/banks';
import { computeVisibleFrame, type FrameOptions, type PlaceEntity } from '../../src/renderer/frame';
import { FrameCache } from '../../src/renderer/frame-cache';
import { pickTerrain, worldGroundGrid } from '../../src/renderer/terrain-tiles';
import { TILE_HEIGHT } from '../../src/renderer/iso';
import { campOrigin } from '../../src/sim/camp';
import { generateWorld } from '../../src/sim/worldgen';
import { readManifest } from '../../scripts/manifest-read.js';
import type { AssetEntry } from '../../src/renderer/art';

const SIZE = 40;
/** A hillside falling `grade` a tile along x, toward the viewer (screen down
 *  and right), its middle on a terrace edge. A negative grade falls away. */
function hillside(grade: number): number[] {
  return Array.from({ length: SIZE * SIZE }, (_, i) => 4 * LEVEL_STEP - ((i % SIZE) - SIZE / 2 + 0.5) * grade);
}

describe('terraceRelief', () => {
  /** Courses of bank along the middle row of a hillside, where it has a cliff. */
  function banks(grade: number): number[] {
    const t = terraceRelief(hillside(grade), SIZE, SIZE);
    const at = (v: ArrayLike<number>) => (x: number, y: number) =>
      x < 0 || y < 0 || x >= SIZE || y >= SIZE ? null : v[y * SIZE + x];
    const y = SIZE / 2;
    const drawn = banksUnder(t);
    const out: number[] = [];
    // The smoothing flattens the hillside at the map edge: look at the middle.
    for (let x = 10; x < SIZE - 10; x++) {
      if (cliffMask(at(t.level), at(t.elevation), x, y)) out.push(Math.max(...(drawn.get(y * SIZE + x) ?? NO_BANK)));
    }
    return out;
  }

  it('a hillside gentler than CLIFF_GRADE is a slope, a steeper one breaks into a bank', () => {
    expect(banks(CLIFF_GRADE * 0.8)).toEqual([]);
    expect(banks(CLIFF_GRADE * 1.05)).toEqual([1]);
  });

  it('the steeper the hill the higher the bank, up to BANK_COURSES', () => {
    expect(banks(0.009)).toEqual([2]);
    expect(banks(0.011)).toEqual([BANK_COURSES]);
    // 0.015 a tile over 20 tiles crosses more than one level.
    expect(new Set(banks(0.015))).toEqual(new Set([BANK_COURSES]));
  });

  it('a hillside falling away from the viewer shows no bank, however steep', () => {
    expect(banks(-0.011)).toEqual([0]);
  });

  it('a one-tile knoll is no terrace: the ground is averaged first', () => {
    const map = hillside(0);
    map[20 * SIZE + 20] += LEVEL_STEP;
    map[20 * SIZE + 20] -= 0.01;
    const t = terraceRelief(
      map.map((e) => e + 0.02),
      SIZE,
      SIZE,
    );
    expect(new Set(t.level)).toEqual(new Set([4]));
  });

  it('no bank on the front edges of the map, where it would hang off the world', () => {
    const world = generateWorld(42);
    const t = terraceRelief(
      world.tiles.map((tile) => tile.elevation),
      world.width,
      world.height,
    );
    const drawn = [...banksUnder(t).keys()];
    expect(drawn.length).toBeGreaterThan(100);
    const { width, height } = world;
    expect(drawn.filter((i) => i % width === width - 1 || i >= (height - 1) * width)).toEqual([]);
  });

  it('a single tooth of bank is dropped, a longer run stays', () => {
    const world = generateWorld(7);
    const t = terraceRelief(
      world.tiles.map((tile) => tile.elevation),
      world.width,
      world.height,
    );
    const at = (v: ArrayLike<number>) => (x: number, y: number) =>
      world.getTile(x, y) ? v[y * world.width + x] : null;
    const drawn = banksUnder(t);
    let dropped = 0;
    let lone = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const mask = cliffMask(at(t.level), at(t.elevation), x, y);
        if (mask === 0) continue;
        if (!drawn.has(y * world.width + x)) {
          dropped++;
          continue;
        }
        const kept = (dx: number, dy: number) =>
          cliffMask(at(t.level), at(t.elevation), x + dx, y + dy) !== 0 && drawn.has((y + dy) * world.width + x + dx);
        if (!kept(-1, 0) && !kept(1, 0) && !kept(0, -1) && !kept(0, 1)) lone++;
      }
    }
    expect(dropped).toBeGreaterThan(0);
    expect(lone).toBe(0);
  });
});

describe('banksUnder', () => {
  // A wall straight along row 1: high ground behind it, low ground before it.
  const straight = (length: number, steep: number) => ({
    width: length,
    walls: Uint8Array.from({ length: 3 * length }, (_, i) => (Math.floor(i / length) === 1 ? 12 : 0)),
    steepness: new Int8Array(3 * length).fill(steep),
  });
  const along = (length: number, banks: ReadonlyMap<number, readonly [number, number]>) =>
    Array.from({ length }, (_, x) => (banks.get(length + x) ?? NO_BANK).join(''));

  it('a bank runs out into the ground at both ends, a course a tile, and meets itself in between', () => {
    expect(along(8, banksUnder(straight(8, BANK_COURSES)))).toEqual(['01', '12', '23', '33', '33', '32', '21', '10']);
    expect(along(6, banksUnder(straight(6, 1)))).toEqual(['01', '11', '11', '11', '11', '10']);
  });

  it('a wall shorter than MIN_RUN is no bank', () => {
    expect(banksUnder(straight(MIN_RUN, 1)).size).toBe(MIN_RUN);
    expect(banksUnder(straight(MIN_RUN - 1, 1)).size).toBe(0);
  });

  it('a plot cutting a bank leaves finished ends on both sides, and nothing of a piece too short', () => {
    const cut = banksUnder(straight(16, 2), new Map([['6,1', 0]]));
    expect(along(16, cut)).toEqual(
      ['01', '12', '22', '22', '21', '10', '00', '01'].concat(['12', '22', '22', '22', '22', '22', '21', '10']),
    );
    expect(along(9, banksUnder(straight(9, 2), new Map([['2,1', 0]]))).slice(0, 3)).toEqual(['00', '00', '00']);
  });

  it('on real maps every bank has two ends, and every height goes on into the next tile', () => {
    const world = generateWorld(42);
    const t = worldTerraces(world);
    const drawn = banksUnder(t);
    let ends = 0;
    for (const [i, heights] of drawn) {
      for (const [side, height] of heights.entries()) {
        if (height === 0) ends++;
        else {
          const beside = side === 0 ? [i - 1, i + world.width] : [i + 1, i - world.width];
          expect(beside.some((n) => drawn.get(n)?.[1 - side] === height)).toBe(true);
        }
      }
    }
    expect(ends).toBeGreaterThan(20);
    expect(ends % 2).toBe(0);
    expect(drawn.size / (ends / 2)).toBeGreaterThanOrEqual(MIN_RUN);
  });
});

describe('bankShade: the low ground lies in the shade of the bank', () => {
  const row = (tx: number, ty: number) => (ty === 0 && tx >= 0 && tx < 9 ? ([3, 3] as const) : NO_BANK);

  it('darkest at the foot, fading out, and none on the high ground', () => {
    const down = [-1, 0, 1, 2, 3, 4, 5].map((ty) => bankShade(row, 4, ty));
    expect(down).toEqual([0, 0, 1, 0.75, 0.5, 0.25, 0]);
  });

  it('a bank lies in the shade of another one behind it, not in its own', () => {
    const two = (tx: number, ty: number) => (ty === 2 ? row(tx, 0) : row(tx, ty));
    expect(bankShade(two, 4, 0)).toBe(0);
    expect(bankShade(two, 4, 2)).toBe(0.75);
  });

  it('a lower bank throws less shade', () => {
    const low = (tx: number, ty: number) => (row(tx, ty) === NO_BANK ? NO_BANK : ([1, 1] as const));
    expect(bankShade(low, 4, 1)).toBeCloseTo(1 / 3);
  });
});

describe('no broken bank fragments on screen', () => {
  const assets = readManifest(process.cwd()).manifest!.assets as unknown as Record<string, AssetEntry>;

  /** Drawn bank tiles in touching groups of fewer than MIN_RUN. */
  function fragments(seed: number, roads: ReadonlySet<string>, entities: PlaceEntity[]): string[] {
    const world = generateWorld(seed);
    const g = worldGroundGrid(world, { season: 'Summer', snowCover: 0, entities, roads });
    const drawn = new Set<string>();
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (pickTerrain(g, x, y, 'Summer', (k) => k in assets)?.kind === 'cliff') drawn.add(`${x},${y}`);
      }
    }
    expect(drawn.size).toBeGreaterThan(100);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const start of drawn) {
      if (seen.has(start)) continue;
      seen.add(start);
      const run = [start];
      for (const key of run) {
        const [x, y] = key.split(',').map(Number);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const next = `${x + dx},${y + dy}`;
            if (drawn.has(next) && !seen.has(next)) {
              seen.add(next);
              run.push(next);
            }
          }
        }
      }
      if (run.length < MIN_RUN) out.push(run.join(' '));
    }
    return out;
  }

  it.each([0, 1, 7, 45, 123])('seed %i: water and edges with no wall leave no stubs', (seed) => {
    expect(fragments(seed, new Set(), [])).toEqual([]);
  });

  it('roads and houses cutting through banks leave no stubs', () => {
    const roads = new Set<string>();
    const houses: PlaceEntity[] = [];
    for (let x = 0; x < 256; x += 1) {
      for (let y = 3; y < 256; y += 9) roads.add(`${x},${y}`);
    }
    for (let x = 5; x < 256; x += 13) {
      for (let y = 7; y < 256; y += 13) {
        houses.push({ id: x * 256 + y, kind: 'building', tx: x, ty: y, season: 'Summer', direction: 0, action: '' });
      }
    }
    expect(fragments(7, roads, [])).toEqual([]);
    expect(fragments(7, new Set(), houses)).toEqual([]);
  });
});

describe('terraceMask: NW<<3 | NE<<2 | SW<<1 | SE, set bit = high corner', () => {
  it('marks the corners no lower tile shares', () => {
    const levels = [
      [1, 1, 1],
      [1, 1, 1],
      [0, 0, 0],
    ];
    const at = (x: number, y: number) => levels[y]?.[x] ?? null;
    expect(terraceMask(at, 1, 1)).toBe(12); // falls toward the bottom left
    expect(terraceMask(at, 1, 0)).toBe(15);
    expect(terraceMask(at, 1, 2)).toBe(15); // the low ground is no edge
  });
});

describe('levelledPlots', () => {
  it('no bank on a plot, then one course more per tile away from it', () => {
    const e: PlaceEntity = {
      id: 1,
      kind: 'building',
      tx: 10,
      ty: 10,
      season: 'Summer',
      direction: 0,
      action: '',
    };
    const caps = levelledPlots([e]);
    const along = [0, 1, 2, 3, 4, 5].map((d) => caps.get(`${10 + d},10`));
    expect(along).toEqual([0, 0, 0, 1, 2, undefined]);
    expect(levelledPlots([{ ...e, kind: 'field' }])).toEqual(caps);
    expect(levelledPlots([{ ...e, kind: 'tree' }]).size).toBe(0);
  });
});

describe('the banks in a frame', () => {
  const assets = readManifest(process.cwd()).manifest!.assets as unknown as Record<string, AssetEntry>;
  const world = generateWorld(7);
  const camp = campOrigin(world);
  const options = (entities: PlaceEntity[], over: Partial<FrameOptions> = {}): FrameOptions => ({
    cameraX: camp.x,
    cameraY: camp.y,
    zoom: 1,
    world,
    entities,
    seasonIndex: 1,
    artReady: true,
    art: { entry: (k) => assets[k] ?? null },
    screenW: 1600,
    screenH: 900,
    selected: null,
    renderTime: 0,
    ...over,
  });
  const banksOf = (o: FrameOptions) => computeVisibleFrame(o).commands.filter((c) => c.kind === 'cliff');
  const villager = (tx: number, ty: number): PlaceEntity => ({
    id: 1,
    kind: 'villager',
    tx,
    ty,
    season: 'Summer',
    direction: 0,
    action: 'idle',
  });

  it('a bank is laid over its tile: same foot, ground still drawn under it, real art', () => {
    const { commands } = computeVisibleFrame(options([]));
    const banks = commands.filter((c) => c.kind === 'cliff');
    expect(banks.length).toBeGreaterThan(10);
    for (const b of banks) {
      const floor = commands.find((c) => c.kind === 'floor' && c.tx === b.tx && c.ty === b.ty)!;
      expect([b.x, b.y, ...b.anchor]).toEqual([floor.x, floor.y, ...floor.anchor]);
      expect(floor.texture).toMatch(/^terrain(-edge)?\//);
      expect(b.texture).toMatch(/^terrain-cliff\/Summer\/\d+(\/[0-3][0-3])?$/);
      expect(assets[b.texture]).toBeDefined();
      expect(b.zIndex).toBeGreaterThan(floor.zIndex);
    }
  });

  it('the ground in front of a bank is drawn darker than the ground behind it', () => {
    const { commands } = computeVisibleFrame(options([]));
    const bank = commands.find((c) => c.texture === 'terrain-cliff/Summer/12')!;
    const tintAt = (dy: number) =>
      commands.find((c) => c.kind === 'floor' && c.tx === bank.tx && c.ty === bank.ty + dy)!.tint;
    expect(tintAt(-1)).toBe(0xffffff);
    expect(tintAt(1)).toBeLessThan(tintAt(3));
    expect(tintAt(3)).toBeLessThan(0xffffff);
  });

  it('whoever stands on or in front of a bank keeps their foot on their tile and is drawn over it', () => {
    const bare = banksOf(options([]));
    const bank = bare.find((c) => c.texture === 'terrain-cliff/Summer/12')!;
    for (const [dx, dy] of [
      [0, 0],
      [0, 1],
      [0, -1],
    ]) {
      const { commands } = computeVisibleFrame(options([villager(bank.tx + dx, bank.ty + dy)]));
      const floor = commands.find((c) => c.kind === 'floor' && c.tx === bank.tx + dx && c.ty === bank.ty + dy)!;
      const v = commands.find((c) => c.kind === 'entity')!;
      // The foot is on the tile centre, half a tile below the diamond's top.
      expect([v.x, v.y]).toEqual([floor.x, floor.y]);
      for (const b of commands.filter((c) => c.kind === 'cliff')) expect(v.zIndex).toBeGreaterThan(b.zIndex);
    }
  });

  it('the highest bank ends above the feet of whoever stands on the low tile in front of it', () => {
    // The bank hangs from the tile centre; the low tile's own centre lies one
    // whole tile height straight below that edge.
    const entry = assets['terrain-cliff/Summer/12'];
    const below = entry.frameData.frameHeight - entry.anchor[1]; // rows under the centre, at the tile's far side
    expect(below - TILE_HEIGHT / 4).toBeLessThanOrEqual(TILE_HEIGHT);
  });

  it('a house built on the terrace edge levels its plot in the very next frame, cache and all', () => {
    const cache = new FrameCache();
    const before = banksOf(options([], { cache }));
    const mid = before.find((c) => c.texture === 'terrain-cliff/Summer/12')!;
    const house: PlaceEntity = { ...villager(mid.tx, mid.ty), kind: 'building', buildingType: 'log_house' };
    const after = banksOf(options([house], { cache }));
    const at = (cs: typeof before) => cs.some((c) => c.tx === mid.tx && c.ty === mid.ty);
    expect(at(before)).toBe(true);
    expect(at(after)).toBe(false);
    expect(at(banksOf(options([], { cache })))).toBe(true);
  });
});
