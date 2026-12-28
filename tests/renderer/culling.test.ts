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
import {
  computeVisibleFrame,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
} from '../../src/renderer/frame.js';
import { FrameCache } from '../../src/renderer/frame-cache.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import type { AssetEntry } from '../../src/renderer/art.js';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The real composed manifest as an art lookup; `lookups` counts entry() calls. */
function manifestArt(): { entry: (k: string) => AssetEntry | null; lookups: number } {
  const fragDir = join(__dirname, '..', '..', 'assets', 'manifest.d');
  const root: unknown = JSON.parse(readFileSync(join(__dirname, '..', '..', 'assets', 'manifest.json'), 'utf8'));
  const fragments = readdirSync(fragDir)
    .filter((f) => f.endsWith('.json'))
    .map((name) => ({ name, data: JSON.parse(readFileSync(join(fragDir, name), 'utf8')) as unknown }));
  const assets = (composeManifest(root, fragments).manifest as { assets: Record<string, AssetEntry> }).assets;
  const art = {
    lookups: 0,
    entry(k: string): AssetEntry | null {
      art.lookups++;
      return assets[k] ?? null;
    },
  };
  return art;
}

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
      minCx: 0,
      maxCx: 256 / CHUNK_SIZE - 1,
      minCy: 0,
      maxCy: 0,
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
    for (const [ox, oy] of [
      [-TILE_WIDTH / 2, 0],
      [TILE_WIDTH / 2, 0],
      [0, -TILE_HEIGHT / 2],
      [0, TILE_HEIGHT / 2],
    ]) {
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
          const x = Math.round((tx - ty - (128 - 128)) * (TILE_WIDTH / 2) * zoom) + sw / 2;
          const y = Math.round((tx + ty - (128 + 128)) * (TILE_HEIGHT / 2) * zoom) + sh / 2;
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
    expect(
      index
        .within({ minTx: 100, maxTx: 100, minTy: 100, maxTy: 100 })
        .map((e) => e.id)
        .slice(-20),
    ).toEqual(Array.from({ length: 20 }, (_, i) => 5000 + i));
  });

  it('handles an empty list and entities off the map edge (negative tiles)', () => {
    expect(new EntityChunks([]).within({ minTx: -50, maxTx: 50, minTy: -50, maxTy: 50 })).toEqual([]);
    const next = rng(5);
    const entities = Array.from({ length: 500 }, (_, id) => ({ id, tx: next(120) - 60, ty: next(120) - 60 }));
    const index = new EntityChunks(entities);
    for (let i = 0; i < 100; i++) {
      const minTx = next(200) - 100;
      const minTy = next(200) - 100;
      const range: TileRange = { minTx, minTy, maxTx: minTx + next(60), maxTy: minTy + next(60) };
      const expected = entities.filter(
        (e) => e.tx >= range.minTx && e.tx <= range.maxTx && e.ty >= range.minTy && e.ty <= range.maxTy,
      );
      expect(index.within(range)).toEqual(expected);
    }
  });

  it('keeps one index per entity list', () => {
    const list = [{ tx: 1, ty: 1 }];
    expect(EntityChunks.of(list)).toBe(EntityChunks.of(list));
    expect(EntityChunks.of([...list])).not.toBe(EntityChunks.of(list));
  });

  it('hands back the same list while the camera range holds, a new one when it moves', () => {
    const next = rng(7);
    const entities = Array.from({ length: 400 }, (_, id) => ({ id, tx: next(64), ty: next(64) }));
    const index = new EntityChunks(entities);
    const range: TileRange = { minTx: 10, maxTx: 40, minTy: 5, maxTy: 30 };
    const first = index.within(range);
    // A still camera asks again every frame, with a new but equal range object.
    expect(index.within({ ...range })).toBe(first);
    const moved = index.within({ ...range, maxTx: 41 });
    expect(moved).not.toBe(first);
    expect(moved).toEqual(entities.filter((e) => e.tx >= 10 && e.tx <= 41 && e.ty >= 5 && e.ty <= 30));
    // Back to the first range: the entities of that range again.
    expect(index.within(range)).toEqual(first);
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
    entities.push({
      id: i,
      kind: 'tree',
      tx: next(256),
      ty: next(256),
      season: 'Spring',
      direction: 0,
      action: '',
      stage: 'mature',
    });
  }
  for (let i = 0; i < 500; i++) {
    entities.push({
      id: i,
      kind: 'villager',
      tx: 120 + next(16),
      ty: 120 + next(16),
      season: 'Spring',
      direction: next(8),
      action: 'idle',
    });
  }
  const base = (over: Partial<FrameOptions> = {}): FrameOptions => ({
    cameraX: 128,
    cameraY: 128,
    zoom: 2,
    world,
    entities,
    seasonIndex: 0,
    artReady: false,
    screenW: 1280,
    screenH: 720,
    selected: null,
    renderTime: 0,
    ...over,
  });

  it('draws every on-screen tile and every entity in the camera range, and nothing far off screen', () => {
    const { commands } = computeVisibleFrame(base());
    const floors = commands.filter((c) => c.kind === 'floor');
    for (const c of floors) expect(tileOnScreen(c.x, c.y, 2, 1280, 720)).toBe(true);
    const range = visibleTileRange(128, 128, 1280, 720, 2);
    const drawn = new Set(commands.filter((c) => c.kind === 'entity').map((c) => c.key));
    for (const e of entities) {
      const inRange =
        e.tx >= range.minTx - 1 && e.tx <= range.maxTx + 1 && e.ty >= range.minTy - 1 && e.ty <= range.maxTy + 1;
      expect(drawn.has(`1:${e.kind}:${e.id}`)).toBe(inRange);
    }
    // Every tile of the range whose sprite can show is drawn.
    let onScreen = 0;
    for (let ty = range.minTy; ty <= range.maxTy; ty++) {
      for (let tx = range.minTx; tx <= range.maxTx; tx++) {
        if (!world.getTile(tx, ty)) continue;
        const x = Math.round((tx - ty) * (TILE_WIDTH / 2) * 2) + 640;
        const y =
          Math.round((tx + ty - 256) * (TILE_HEIGHT / 2) * 2 - world.getTile(tx, ty)!.elevation * TILE_HEIGHT * 2) +
          360;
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

  describe('floor commands under a still camera', () => {
    const art = manifestArt();
    /** The camera on the world's biggest lake, so open water is on screen. */
    const lake = (() => {
      let best = { x: 128, y: 128, n: -1 };
      for (let cy = 16; cy < world.height - 16; cy += 8) {
        for (let cx = 16; cx < world.width - 16; cx += 8) {
          let n = 0;
          for (let dy = -6; dy <= 6; dy++)
            for (let dx = -6; dx <= 6; dx++) if (world.getTile(cx + dx, cy + dy)?.terrain === 'water') n++;
          if (n > best.n) best = { x: cx, y: cy, n };
        }
      }
      return best;
    })();
    const artFrame = (over: Partial<FrameOptions> = {}): FrameOptions =>
      base({ artReady: true, art, cameraX: lake.x, cameraY: lake.y, ...over });
    const floorOf = (f: { commands: DrawCommand[] }): DrawCommand[] => f.commands.filter((c) => c.layer === 0);

    it('are the same objects frame to frame, with the water ripple still moving', () => {
      const cache = new FrameCache();
      const first = computeVisibleFrame(artFrame({ cache, renderTime: 0 }));
      const firstTints = floorOf(first).map((c) => c.tint);
      const second = computeVisibleFrame(artFrame({ cache, renderTime: 700, entities: [...entities] }));
      const a = floorOf(first);
      const b = floorOf(second);
      expect(b.length).toBe(a.length);
      expect(b.every((c, i) => c === a[i])).toBe(true);
      // Water ripples with time: the reused water commands got this frame's tint...
      const fresh = computeVisibleFrame(artFrame({ renderTime: 700 }));
      expect(second.commands).toEqual(fresh.commands);
      // ...which differs from the first frame's on some water tile.
      expect(lake.n).toBeGreaterThan(20);
      expect(b.some((c, i) => c.tint !== firstTints[i])).toBe(true);
    });

    it('are kept when only the selected tile changes: selecting does not recolour the ground', () => {
      const cache = new FrameCache();
      const ref = floorOf(computeVisibleFrame(artFrame({ cache })));
      const refTints = ref.map((c) => c.tint);
      const got = floorOf(computeVisibleFrame(artFrame({ cache, selected: { tx: lake.x, ty: lake.y } })));
      expect(got.some((c) => c.tx === lake.x && c.ty === lake.y)).toBe(true);
      expect(got.every((c, i) => c === ref[i])).toBe(true);
      expect(got.map((c) => c.tint)).toEqual(refTints);
    });

    it('are rebuilt when the camera or the ground changes', () => {
      const cache = new FrameCache();
      const ref = floorOf(computeVisibleFrame(artFrame({ cache })));
      const cases: Partial<FrameOptions>[] = [
        { cameraX: lake.x + 1 },
        { zoom: 3 },
        { screenW: 1000 },
        { seasonIndex: 2 },
      ];
      for (const over of cases) {
        const got = computeVisibleFrame(artFrame({ cache, ...over }));
        expect(floorOf(got)[0]).not.toBe(ref[0]);
        expect(got.commands).toEqual(computeVisibleFrame(artFrame(over)).commands);
      }
    });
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
    const field: PlaceEntity = {
      id: 1,
      kind: 'field',
      tx: 128,
      ty: 129,
      season: 'Spring',
      direction: 0,
      action: '',
      stage: 'fallow',
    };
    computeVisibleFrame(
      base({ cache, roads: new Set(['128,128', '129,128', '130,128']), entities: [...entities, field] }),
    );
    expect(cache.floor.builds).toBeGreaterThan(withRoad);
  });

  describe('entity work kept per sim state', () => {
    // A town in art: still pines and a crowd of villagers, idle and walking.
    const town: PlaceEntity[] = [];
    const pick = rng(21);
    for (let i = 0; i < 300; i++) {
      town.push({
        id: i,
        kind: 'tree',
        tx: 110 + pick(40),
        ty: 110 + pick(40),
        season: 'Summer',
        direction: 0,
        action: '',
        species: 'pine',
        stage: 'mature',
      });
    }
    for (let i = 0; i < 200; i++) {
      const tx = 120 + pick(16);
      const ty = 120 + pick(16);
      const walking = i % 2 === 0;
      town.push({
        id: 1000 + i,
        kind: 'villager',
        tx,
        ty,
        season: 'Summer',
        direction: pick(8),
        action: 'idle',
        ...(walking ? { prevTx: tx - 1, prevTy: ty } : {}),
      });
    }
    const trees = town.filter((e) => e.kind === 'tree');
    const artFrame = (art: ReturnType<typeof manifestArt>, over: Partial<FrameOptions> = {}): FrameOptions =>
      base({ artReady: true, art, entities: town, seasonIndex: 1, ...over });

    it("resolves a still tree's art once per sim state, not every frame", () => {
      const art = manifestArt();
      const cache = new FrameCache();
      // The floor's art first, at every camera position used below: only
      // the entities' lookups are counted.
      for (let t = 0; t <= 5; t++) computeVisibleFrame(artFrame(art, { cache, entities: [], cameraX: 128 + t }));
      const floorOnly = art.lookups;
      // One pass over the camera positions resolves every tree that comes into view...
      for (let t = 0; t <= 5; t++) computeVisibleFrame(artFrame(art, { cache, entities: trees, cameraX: 128 + t }));
      expect(art.lookups).toBeGreaterThan(floorOnly);
      const after = art.lookups;
      // ...and later frames of the same state, anywhere on that path, resolve none.
      for (let t = 5; t >= 0; t--)
        computeVisibleFrame(artFrame(art, { cache, entities: trees, renderTime: 1000 + t * 100, cameraX: 128 + t }));
      expect(art.lookups).toBe(after);
      // A new sim state brings new entity objects: their art is resolved again.
      computeVisibleFrame(artFrame(art, { cache, entities: trees.map((e) => ({ ...e })), renderTime: 600 }));
      expect(art.lookups).toBeGreaterThan(after);
    });

    it('draws what a cold frame draws, villager animation and selection included, frame after frame', () => {
      const art = manifestArt();
      const cache = new FrameCache();
      const frames: Partial<FrameOptions>[] = [
        { renderTime: 0 },
        { renderTime: 130 },
        { renderTime: 260, selected: { tx: town[350].tx, ty: town[350].ty } },
        { renderTime: 390, cameraX: 125, cameraY: 131 },
        { renderTime: 520, entities: town.map((e) => (e.kind === 'villager' ? { ...e, tx: e.tx + 1 } : e)) },
        { renderTime: 650, seasonIndex: 2 },
        { renderTime: 780, artReady: false },
        { renderTime: 910 },
      ];
      const villagerFrames = new Set<string>();
      for (const over of frames) {
        const warm = computeVisibleFrame(artFrame(art, { cache, ...over }));
        const cold = computeVisibleFrame(artFrame(art, over));
        expect(warm.commands).toEqual(cold.commands);
        for (const c of warm.commands)
          if (c.entityKind === 'villager' && c.id === 1000) villagerFrames.add(JSON.stringify(c.frame));
      }
      // The walk cycle moved on between frames: the cache did not freeze it.
      expect(villagerFrames.size).toBeGreaterThan(2);
    });
  });
});
