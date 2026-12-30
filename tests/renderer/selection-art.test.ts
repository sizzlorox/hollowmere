/**
 * What selecting something does to the real art. The mark is the ring and the
 * pointer (systems/selection.ts); sprites and ground keep their own colours,
 * and a building in front of the watched villager fades only when its opaque
 * pixels, read from the PNGs, hide that villager.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import type { ArtLookup, AssetEntry } from '../../src/renderer/art.js';
import {
  computeVisibleFrame,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
} from '../../src/renderer/frame.js';
import { FrameCache } from '../../src/renderer/frame-cache.js';
import { selectionMarker } from '../../src/renderer/systems/selection.js';
import type { Tile, World } from '../../src/sim/worldgen.js';
import simData from '../../data/tuning.js';

const ROOT = join(__dirname, '..', '..');
const readJson = (...path: string[]): unknown => JSON.parse(readFileSync(join(ROOT, ...path), 'utf8'));

const fragments = readdirSync(join(ROOT, 'assets', 'manifest.d'))
  .filter((f) => f.endsWith('.json'))
  .map((name) => ({ name, data: readJson('assets', 'manifest.d', name) }));
const assets = (
  composeManifest(readJson('assets', 'manifest.json'), fragments).manifest as { assets: Record<string, AssetEntry> }
).assets;
const art: ArtLookup = { entry: (key) => assets[key] ?? null };

const SIZE = 24;
const AT = 12;
const tiles: Tile[] = Array.from({ length: SIZE * SIZE }, (_, i) => ({
  x: i % SIZE,
  y: Math.floor(i / SIZE),
  elevation: 0,
  terrain: 'grass',
  river: false,
  lake: false,
  fertility: 0.5,
  moisture: 0.5,
  forestDensity: 0,
  forestAge: 0,
  deposit: 'none',
  meadow: false,
  wildFood: false,
}));
const world: World = {
  seed: 1,
  width: SIZE,
  height: SIZE,
  tiles,
  getTile: (x, y) => (x >= 0 && y >= 0 && x < SIZE && y < SIZE ? tiles[y * SIZE + x] : undefined),
};

const villager = (tx: number, ty: number): PlaceEntity => ({
  id: 2,
  kind: 'villager',
  tx,
  ty,
  season: 'Summer',
  direction: 0,
  action: 'idle',
});
const building = (buildingType: string, stage = 'active'): PlaceEntity => ({
  id: 100001,
  kind: 'building',
  tx: AT,
  ty: AT,
  season: 'Summer',
  direction: 0,
  action: '',
  buildingType,
  stage,
});

/** One ground for the whole sweep: the floor chunks are built once. */
const cache = new FrameCache();
function draw(entities: PlaceEntity[], selected: FrameOptions['selected']): DrawCommand[] {
  return computeVisibleFrame({
    cameraX: AT,
    cameraY: AT,
    zoom: 1,
    world,
    entities,
    seasonIndex: 1,
    artReady: true,
    art,
    screenW: 400,
    screenH: 300,
    selected,
    renderTime: 0,
    cache,
  }).commands;
}

const pngs = new Map<string, DecodedPng>();
function pixels(key: string): DecodedPng {
  const file = join(ROOT, assets[key].file);
  let png = pngs.get(file);
  if (!png) pngs.set(file, (png = decodePng(readFileSync(file))));
  return png;
}

/** Is command `c` opaque at screen pixel (sx, sy)? Zoom 1. */
function opaqueAt(c: DrawCommand, sx: number, sy: number): boolean {
  const png = pixels(c.texture);
  const frame = c.frame ?? { x: 0, y: 0, w: png.width, h: png.height };
  const x = Math.round(sx - c.x + c.anchor[0]);
  const y = Math.round(sy - c.y + c.anchor[1]);
  if (x < 0 || y < 0 || x >= frame.w || y >= frame.h) return false;
  return png.rgba[((frame.y + y) * png.width + frame.x + x) * 4 + 3] > 127;
}

/** Share (0..1) of `body`'s opaque pixels that `over` paints on. */
function hiddenPixels(body: DrawCommand, over: DrawCommand): number {
  let all = 0;
  let hidden = 0;
  for (let y = body.y - body.anchor[1]; y < body.y - body.anchor[1] + body.frame!.h; y++) {
    for (let x = body.x - body.anchor[0]; x < body.x - body.anchor[0] + body.frame!.w; x++) {
      if (!opaqueAt(body, x, y)) continue;
      all++;
      if (opaqueAt(over, x, y)) hidden++;
    }
  }
  return hidden / all;
}

describe('selecting a tile keeps the colours of what stands on it', () => {
  it.each(['active', 'damaged', 'abandoned'])(
    'a %s house, the villager on its tile and the ground keep their tint',
    (stage) => {
      const scene = [villager(AT, AT), building('woodenHouse', stage)];
      const plain = draw(scene, null);
      const picked = draw(scene, { tx: AT, ty: AT });
      const tints = (cs: DrawCommand[]): string[] => cs.map((c) => `${c.key} ${c.tint.toString(16)}`);
      expect(plain.filter((c) => c.kind === 'entity' && c.texture !== c.placeholder)).toHaveLength(2); // real art
      expect(plain.some((c) => c.kind === 'floor' && c.tx === AT && c.ty === AT)).toBe(true);
      expect(tints(picked)).toEqual(tints(plain));
    },
  );
});

describe('a selected building is drawn exactly as when it is not selected', () => {
  it('stays solid with a villager inside it, who alone would fade it when watched', () => {
    const scene = [villager(AT, AT), building('woodenHouse')];
    const house = (cs: DrawCommand[]): DrawCommand => cs.find((c) => c.entityKind === 'building')!;
    expect(house(draw(scene, { tx: AT, ty: AT, kind: 'villager' })).alpha).toBeLessThan(1);
    expect(house(draw(scene, { tx: AT, ty: AT, kind: 'building' }))).toEqual(house(draw(scene, null)));
  });
});

describe('the pointer over a selected building', () => {
  it.each(['dairy', 'woodenHouse', 'cellar', 'mill'])(
    "sits just over the roof of the %s, not up at the frame's empty top",
    (type) => {
      const scene = [building(type)];
      const cs = draw(scene, null);
      const c = cs.find((k) => k.entityKind === 'building')!;
      const { width, height } = pixels(c.texture);
      let roof = c.y - c.anchor[1];
      const rowIsEmpty = (y: number): boolean =>
        Array.from({ length: width }, (_, i) => c.x - c.anchor[0] + i).every((x) => !opaqueAt(c, x, y));
      while (rowIsEmpty(roof) && roof < c.y + height) roof++;
      const marker = selectionMarker({ kind: 'building', id: 1, x: null, y: null }, cs, scene, 1)!;
      const gap = roof - marker.pointer!.y;
      expect(gap).toBeGreaterThanOrEqual(-3);
      expect(gap).toBeLessThanOrEqual(18);
    },
  );
});

describe('a building fades over the watched villager by its pixels, not its empty margin', () => {
  const types = (simData as { buildings: { id: string }[] }).buildings.map((b) => b.id);

  /** Villager on every tile around and in each building type that draws over it. */
  const cases = types.flatMap((type) => {
    const found: { at: string; hidden: number; faded: boolean }[] = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const v = villager(AT + dx, AT + dy);
        const cs = draw([v, building(type)], { tx: v.tx, ty: v.ty });
        const body = cs.find((c) => c.entityKind === 'villager')!;
        const over = cs.find((c) => c.entityKind === 'building')!;
        if (over.zIndex < body.zIndex || !assets[over.texture] || !existsSync(join(ROOT, assets[over.texture].file)))
          continue;
        found.push({ at: `${type} ${dx},${dy}`, hidden: hiddenPixels(body, over), faded: over.alpha < 1 });
      }
    }
    return found;
  });

  it('keeps the wooden house solid for the villager standing clear behind its roof (day 200, the woodcutter)', () => {
    for (const at of ['woodenHouse -2,-1', 'woodenHouse -1,-2', 'woodenHouse -2,-2']) {
      const c = cases.find((k) => k.at === at)!;
      expect(c.hidden, at).toBeLessThan(0.2);
      expect(c.faded, at).toBe(false);
    }
  });

  it('fades every building that hides most of the villager', () => {
    const hiding = cases.filter((c) => c.hidden > 0.6);
    expect(hiding.length).toBeGreaterThan(50);
    expect(hiding.filter((c) => !c.faded)).toEqual([]);
  });

  it('hardly ever fades one that leaves most of the villager in view', () => {
    // The shapes are one fixed proportion for all buildings, so a few with an
    // unusual outline (a low storehouse, the mill's sails) still miss.
    const clear = cases.filter((c) => c.hidden < 1 / 3);
    const ghosted = clear.filter((c) => c.faded).map((c) => c.at);
    expect(clear.length).toBeGreaterThan(200);
    expect(ghosted.length, ghosted.join('; ')).toBeLessThanOrEqual(4);
  });
});
