import { describe, it, expect } from 'vitest';
import {
  CHUNK_SIZE,
  ChunkCache,
  EntityChunks,
  chunkRange,
  tileOnScreen,
  type TileRange,
} from '../../src/renderer/culling.js';
import { TILE_HEIGHT, TILE_WIDTH, visibleTileRange } from '../../src/renderer/iso.js';
import { computeVisibleFrame, type FrameOptions, type PlaceEntity } from '../../src/renderer/frame.js';
import { FrameCache } from '../../src/renderer/frame-cache.js';
import { generateWorld } from '../../src/sim/worldgen.js';

/** Fixed LCG so every sweep is reproducible. */
function rng(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

describe('chunkRange', () => {
  it('covers every tile of the range with whole chunks, clamped to the map', () => {
    const r = chunkRange({ minTx: 5, maxTx: 40, minTy: 17, maxTy: 31 }, 256, 256);
    expect(r).toEqual({ minCx: 0, maxCx: 2, minCy: 1, maxCy: 1 });
    expect(chunkRange({ minTx: -30, maxTx: 300, minTy: -1, maxTy: 0 }, 256, 256)).toEqual({
      minCx: 0, maxCx: 256 / CHUNK_SIZE - 1, minCy: 0, maxCy: 0,
    });
  });

  it('is empty when the camera looks past the map', () => {
    const r = chunkRange({ minTx: 300, maxTx: 340, minTy: 0, maxTy: 10 }, 256, 256);
    expect(r.minCx).toBeGreaterThan(r.maxCx);
  });
});

describe('tileOnScreen', () => {
  /** Screen boxes (x, y, w, h) the floor sprites of a tile whose foot (as
   *  frame.ts computes it, already lifted for placeholder elevation) is at
   *  (x, y) can cover: terrain art (64x32, anchor [32,16]), a placeholder floor
   *  (64x32 from the foot) and its cliff sides (10x16 from the foot, offset by
   *  half a tile and lifted by up to one more tile, in unzoomed pixels as
   *  frame.ts draws them). */
  function spriteBoxes(x: number, y: number, zoom: number, elevation: number): number[][] {
    const w = TILE_WIDTH * zoom;
    const h = TILE_HEIGHT * zoom;
    const boxes = [
      [x - w / 2, y - h / 2, w, h],
      [x, y, w, h],
    ];
    for (const [ox, oy] of [[-TILE_WIDTH / 2, 0], [TILE_WIDTH / 2, 0], [0, -TILE_HEIGHT / 2], [0, TILE_HEIGHT / 2]]) {
      boxes.push([x + ox, y + oy - elevation * TILE_HEIGHT, 10 * zoom, 16 * zoom]);
    }
    return boxes;
  }
  const overlaps = ([bx, by, bw, bh]: number[], sw: number, sh: number): boolean =>
    bx < sw && bx + bw > 0 && by < sh && by + bh > 0;

  it('never culls a floor sprite that reaches the screen', () => {
    const next = rng(7);
    let checked = 0;
    let culled = 0;
    for (let i = 0; i < 20000; i++) {
      const zoom = 1 + next(4);
      const sw = 320 + next(1600);
      const sh = 240 + next(900);
      const x = next(sw + 1000) - 500;
      const y = next(sh + 1000) - 500;
      const elevation = next(101) / 100;
      if (spriteBoxes(x, y, zoom, elevation).some((b) => overlaps(b, sw, sh))) {
        checked++;
        expect(tileOnScreen(x, y, zoom, sw, sh), `foot ${x},${y} zoom ${zoom} on ${sw}x${sh}`).toBe(true);
      } else if (!tileOnScreen(x, y, zoom, sw, sh)) {
        culled++;
      }
    }
    expect(checked).toBeGreaterThan(5000);
    expect(culled).toBeGreaterThan(1000);
  });

  it('drops a large share of the camera tile range, which is a box around a diamond', () => {
    const sw = 1280;
    const sh = 720;
    for (const zoom of [1, 2, 3]) {
      const range = visibleTileRange(128, 128, sw, sh, zoom);
      let total = 0;
      let kept = 0;
      for (let ty = range.minTy; ty <= range.maxTy; ty++) {
        for (let tx = range.minTx; tx <= range.maxTx; tx++) {
          total++;
          const x = Math.round(((tx - ty) - (128 - 128)) * (TILE_WIDTH / 2) * zoom) + sw / 2;
          const y = Math.round(((tx + ty) - (128 + 128)) * (TILE_HEIGHT / 2) * zoom) + sh / 2;
          if (tileOnScreen(x, y, zoom, sw, sh)) kept++;
        }
      }
      expect(kept).toBeGreaterThan(0);
      expect(kept / total).toBeLessThan(0.65);
    }
  });
});

describe('EntityChunks', () => {
  it('returns exactly the entities a linear scan finds, in list order', () => {
    const next = rng(11);
    const entities = Array.from({ length: 3000 }, (_, id) => ({ id, tx: next(256), ty: next(256) }));
    // Several entities on one tile, to pin the tie order.
    for (let i = 0; i < 20; i++) entities.push({ id: 5000 + i, tx: 100, ty: 100 });
    const index = new EntityChunks(entities);
    for (let i = 0; i < 300; i++) {
      const minTx = next(300) - 30;
      const minTy = next(300) - 30;
      const range: TileRange = { minTx, minTy, maxTx: minTx + next(80), maxTy: minTy + next(80) };
      const expected = entities.filter(
        (e) => e.tx >= range.minTx && e.tx <= range.maxTx && e.ty >= range.minTy && e.ty <= range.maxTy,
      );
      expect(index.within(range)).toEqual(expected);
    }
    expect(index.within({ minTx: 100, maxTx: 100, minTy: 100, maxTy: 100 }).map((e) => e.id).slice(-20)).toEqual(
      Array.from({ length: 20 }, (_, i) => 5000 + i),
    );
  });

  it('keeps one index per entity list', () => {
    const list = [{ tx: 1, ty: 1 }];
    expect(EntityChunks.of(list)).toBe(EntityChunks.of(list));
    expect(EntityChunks.of([...list])).not.toBe(EntityChunks.of(list));
  });
});

describe('ChunkCache', () => {
  it('builds a chunk once while the signature holds, again after it changes', () => {
    const cache = new ChunkCache<string>();
    const world = {};
    let calls = 0;
    const build = (): string => `built ${++calls}`;
    cache.use([world, 'Spring', 1]);
    expect(cache.get(2, 3, build)).toBe('built 1');
    cache.use([world, 'Spring', 1]);
    expect(cache.get(2, 3, build)).toBe('built 1');
    expect(cache.get(3, 3, build)).toBe('built 2');
    cache.use([world, 'Summer', 1]);
    expect(cache.get(2, 3, build)).toBe('built 3');
    cache.use([{}, 'Summer', 1]);
    expect(cache.get(2, 3, build)).toBe('built 4');
    expect(cache.builds).toBe(4);
  });
});

describe('computeVisibleFrame with chunk culling', () => {
  const world = generateWorld(42);
  const next = rng(3);
  const entities: PlaceEntity[] = [];
  for (let i = 0; i < 2000; i++) {
    entities.push({ id: i, kind: 'tree', tx: next(256), ty: next(256), season: 'Spring', direction: 0, action: '', stage: 'mature' });
  }
  for (let i = 0; i < 500; i++) {
    entities.push({ id: i, kind: 'villager', tx: 120 + next(16), ty: 120 + next(16), season: 'Spring', direction: next(8), action: 'idle' });
  }
  const base = (over: Partial<FrameOptions> = {}): FrameOptions => ({
    cameraX: 128, cameraY: 128, zoom: 2, world, entities, seasonIndex: 0, artReady: false,
    screenW: 1280, screenH: 720, selected: null, renderTime: 0, ...over,
  });

  it('draws every on-screen tile and every entity in the camera range, and nothing far off screen', () => {
    const { commands } = computeVisibleFrame(base());
    const floors = commands.filter((c) => c.kind === 'floor');
    for (const c of floors) expect(tileOnScreen(c.x, c.y, 2, 1280, 720)).toBe(true);
    const range = visibleTileRange(128, 128, 1280, 720, 2);
    const drawn = new Set(commands.filter((c) => c.kind === 'entity').map((c) => c.key));
    for (const e of entities) {
      const inRange = e.tx >= range.minTx - 1 && e.tx <= range.maxTx + 1 && e.ty >= range.minTy - 1 && e.ty <= range.maxTy + 1;
      expect(drawn.has(`1:${e.kind}:${e.id}`)).toBe(inRange);
    }
    // Every tile of the range whose sprite can show is drawn.
    let onScreen = 0;
    for (let ty = range.minTy; ty <= range.maxTy; ty++) {
      for (let tx = range.minTx; tx <= range.maxTx; tx++) {
        if (!world.getTile(tx, ty)) continue;
        const x = Math.round((tx - ty) * (TILE_WIDTH / 2) * 2) + 640;
        const y = Math.round((tx + ty - 256) * (TILE_HEIGHT / 2) * 2 - world.getTile(tx, ty)!.elevation * TILE_HEIGHT * 2) + 360;
        if (tileOnScreen(x, y, 2, 1280, 720)) onScreen++;
      }
    }
    expect(floors.length).toBe(onScreen);
  });

  it('gives the same commands from a warm cache as from a cold one', () => {
    const cache = new FrameCache();
    const cold = computeVisibleFrame(base());
    computeVisibleFrame(base({ cache }));
    const warm = computeVisibleFrame(base({ cache, cameraX: 128, renderTime: 0 }));
    expect(warm.commands).toEqual(cold.commands);
    // A moved camera and a new season from the same cache match fresh frames.
    const moved = computeVisibleFrame(base({ cache, cameraX: 140, cameraY: 110, seasonIndex: 3 }));
    expect(moved.commands).toEqual(computeVisibleFrame(base({ cameraX: 140, cameraY: 110, seasonIndex: 3 })).commands);
  });

  it('reuses floor chunks across frames instead of recomputing them', () => {
    const cache = new FrameCache();
    computeVisibleFrame(base({ cache }));
    const after1 = cache.floor.builds;
    expect(after1).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) computeVisibleFrame(base({ cache, renderTime: i * 16 }));
    expect(cache.floor.builds).toBe(after1);
    computeVisibleFrame(base({ cache, seasonIndex: 2 }));
    expect(cache.floor.builds).toBeGreaterThan(after1);
  });

  it('keeps chunks when a new sim state repeats the roads and fields, rebuilds when they change', () => {
    const cache = new FrameCache();
    const roads = (): Set<string> => new Set(['128,128', '129,128']);
    computeVisibleFrame(base({ cache, roads: roads() }));
    const warm = cache.floor.builds;
    // Every sim state brings a new road set and a new entity list.
    for (let i = 0; i < 3; i++) computeVisibleFrame(base({ cache, roads: roads(), entities: [...entities] }));
    expect(cache.floor.builds).toBe(warm);
    computeVisibleFrame(base({ cache, roads: new Set(['128,128', '129,128', '130,128']) }));
    expect(cache.floor.builds).toBeGreaterThan(warm);
    const withRoad = cache.floor.builds;
    const field: PlaceEntity = { id: 1, kind: 'field', tx: 128, ty: 129, season: 'Spring', direction: 0, action: '', stage: 'fallow' };
    computeVisibleFrame(base({ cache, roads: new Set(['128,128', '129,128', '130,128']), entities: [...entities, field] }));
    expect(cache.floor.builds).toBeGreaterThan(withRoad);
  });
});
