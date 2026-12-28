/**
 * The vertical-slice world art: 4 floor tiles (grass, dirt, water, snow),
 * the 3 buildings the camp has (tent, wooden house, storehouse) and one tree
 * (pine, mature, summer), checked in under assets/terrain, assets/buildings
 * and assets/trees and traced in assets/manifest.json.
 *
 * Like villager-slice.test.ts these read the REAL manifest and PNGs: they
 * fail if an entry is missing, uses an invented building id, is off-palette,
 * the wrong size for the renderer's 64x32 floor diamond, or has a foot anchor
 * that is not where the renderer will stand it on the map.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';
import { TILE_WIDTH, TILE_HEIGHT } from '../../src/renderer/iso';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const manifest: Json = readManifest(REPO).manifest!; // manifest.json composed with assets/manifest.d/*.json
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));
const entry = (key: string): Json => manifest.assets[key];
const image = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, entry(key).file)));

// game-id.ts convention: terrain/<type>/<season>; the snow tile is winter grass.
const TERRAIN = ['grass/Summer', 'dirt/Summer', 'water/Summer', 'grass/Winter'].map((t) => `terrain/${t}`);
const BUILDINGS = ['tent', 'woodenHouse', 'storehouse'];
const BUILDING_KEYS = BUILDINGS.map((b) => `building/${b}/active/Summer`);
const TREE = 'tree/pine/mature/Summer';
const ALL = [...TERRAIN, ...BUILDING_KEYS, TREE];

const alpha = (img: DecodedPng, x: number, y: number) => img.rgba[(y * img.width + x) * 4 + 3];

function opaqueBox(img: DecodedPng) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (alpha(img, x, y) === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/** Opaque x-range of one image row, or null if the row is empty. */
function rowSpan(img: DecodedPng, y: number) {
  let min = Infinity,
    max = -1;
  for (let x = 0; x < img.width; x++)
    if (alpha(img, x, y) > 0) {
      min = Math.min(min, x);
      max = Math.max(max, x);
    }
  return max < 0 ? null : { min, max };
}

describe('vertical-slice world art', () => {
  it('passes npm run validate-art with every slice entry in it', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
    for (const key of ALL) expect(Object.keys(manifest.assets)).toContain(key);
  });

  it.each(ALL)('%s is one frame, the declared size, single-season, with a real PixelLab id', (key) => {
    const e = entry(key);
    expect(e.pixellab.id).toMatch(UUID);
    expect(e.frameData).toMatchObject({ frameCount: 1, directions: 1, seasons: 1 });
    const img = image(key);
    expect([img.width, img.height]).toEqual([e.frameData.frameWidth, e.frameData.frameHeight]);
  });

  it.each(ALL)('%s draws only locked-palette colours', (key) => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = image(key);
    const strays = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) {
      if (img.rgba[i + 3] === 0) continue;
      const hex = '#' + [0, 1, 2].map((k) => img.rgba[i + k].toString(16).padStart(2, '0')).join('');
      if (!allowed.has(hex)) strays.add(hex);
    }
    expect([...strays].slice(0, 5)).toEqual([]);
  });

  describe('terrain', () => {
    it.each(TERRAIN)('%s is a flat 2:1 create_tiles_pro floor diamond from the locked palette', (key) => {
      const e = entry(key);
      expect(e.pixellab.tool).toBe('create_tiles_pro');
      expect(e.pixellab.params).toMatchObject({ outline_mode: 'segmentation', palette });
      // A kept-terrain set inherits shape from the set it keeps; follow the chain to the root.
      let root = e.pixellab.params;
      while (root.keep_terrain_from) {
        const parent = Object.values(manifest.assets as Record<string, Json>).find(
          (a) => a.pixellab?.id === root.keep_terrain_from,
        );
        expect(parent, `kept set ${root.keep_terrain_from} is in the manifest`).toBeDefined();
        root = parent!.pixellab.params;
      }
      expect(root).toMatchObject({
        tile_type: 'isometric',
        tile_size: TILE_WIDTH,
        tile_view_angle: 30,
        tile_depth_ratio: 0,
      });
      expect(e.category).toBe('terrain');
      expect([e.frameData.frameWidth, e.frameData.frameHeight]).toEqual([TILE_WIDTH, TILE_HEIGHT]);
      expect(e.anchor).toEqual([TILE_WIDTH / 2, TILE_HEIGHT / 2]); // diamond centre = tile foot
    });

    it.each(TERRAIN)('%s fills the diamond and leaves its corners clear', (key) => {
      const img = image(key);
      const w = img.width,
        h = img.height;
      for (const [x, y] of [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
      ])
        expect(alpha(img, x, y), `corner ${x},${y}`).toBe(0);
      // The middle row spans nearly the full width; the top row is only a narrow cap.
      const mid = rowSpan(img, h / 2)!;
      expect(mid.max - mid.min + 1).toBeGreaterThanOrEqual(w - 4);
      const top = rowSpan(img, 0);
      expect(top === null || top.max - top.min + 1 <= 8).toBe(true);
      // Inside the diamond (shrunk by 2 px for the rim) every pixel is opaque: no holes in the ground.
      let holes = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const inside = Math.abs(x + 0.5 - w / 2) / (w / 2) + Math.abs(y + 0.5 - h / 2) / (h / 2) <= 1 - (4 / w) * 2;
          if (inside && alpha(img, x, y) === 0) holes++;
        }
      }
      expect(holes).toBe(0);
    });

    // Human decision (2026-12-07): terrain comes straight from PixelLab, drawn to
    // connect, never post-processed by a script. A connectable tileset's solid
    // tile (corner mask 15 = all first terrain, 0 = all second) joins itself.
    it.each(TERRAIN)('%s is the solid tile of a connectable PixelLab tileset, unedited', (key) => {
      const p = entry(key).pixellab;
      expect(p.params.tile_feature).toBe('tileset');
      expect([0, 15]).toContain(p.mask);
      expect(p.tile).toMatch(/^tile_\d+$/);
      expect(p.assembly ?? '').not.toMatch(/scripts\/|seamless|clipped|replaced/i);
    });

    it.each(TERRAIN)('%s draws no grid when laid edge to edge on the iso map', (key) => {
      // Lay the tile on a 5x5 patch of the renderer's 2:1 grid and compare the
      // luminance jump between neighbouring pixels ACROSS a tile boundary with
      // the jump WITHIN a tile (the texture's own grain). A seam makes the
      // boundary jump stand out. Measured: the first slice sheet scored 7-10,
      // the script-patched tiles 2.5-5, a flat snow tile with an edge shading
      // band 16.6 (all visibly gridded); seamless grass and dirt score <= 1.9.
      const img = image(key);
      const N = 5,
        W = img.width * N,
        H = img.height * N;
      const lum = new Float64Array(W * H).fill(NaN);
      const owner = new Int32Array(W * H).fill(-1);
      for (let ty = 0; ty < N; ty++)
        for (let tx = 0; tx < N; tx++) {
          const ox = (tx - ty) * (TILE_WIDTH / 2) + W / 2 - img.width / 2,
            oy = (tx + ty) * (TILE_HEIGHT / 2);
          for (let y = 0; y < img.height; y++)
            for (let x = 0; x < img.width; x++) {
              if (alpha(img, x, y) === 0) continue;
              const X = ox + x,
                Y = oy + y;
              if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
              const i = (y * img.width + x) * 4;
              lum[Y * W + X] = 0.299 * img.rgba[i] + 0.587 * img.rgba[i + 1] + 0.114 * img.rgba[i + 2];
              owner[Y * W + X] = ty * N + tx;
            }
        }
      let across = 0,
        acrossN = 0,
        within = 0,
        withinN = 0;
      for (let Y = 0; Y < H - 1; Y++)
        for (let X = 0; X < W - 1; X++) {
          const a = Y * W + X;
          for (const b of [a + 1, a + W]) {
            if (Number.isNaN(lum[a]) || Number.isNaN(lum[b])) continue;
            const d = Math.abs(lum[a] - lum[b]);
            if (owner[a] !== owner[b]) {
              across += d;
              acrossN++;
            } else {
              within += d;
              withinN++;
            }
          }
        }
      expect(acrossN).toBeGreaterThan(0);
      expect(across / acrossN / (within / withinN)).toBeLessThanOrEqual(2);
    });

    it('the four tiles are four different pictures, and shared terrain is one tile', () => {
      const pixels = new Set(TERRAIN.map((k) => Buffer.from(image(k).rgba).toString('base64')));
      expect(pixels.size).toBe(4);
    });
  });

  describe('buildings', () => {
    const simBuildings: Json[] = sim.buildings;

    it.each(BUILDINGS)('%s is a real building id in data/sim.json', (id) => {
      expect(simBuildings.map((b) => b.id)).toContain(id);
    });

    it.each(BUILDINGS)('%s is a high top-down object in the shared style', (id) => {
      const e = entry(`building/${id}/active/Summer`);
      expect(['create_map_object', 'create_object_pro_flash']).toContain(e.pixellab.tool);
      expect(e.pixellab.params.view).toBe('high top-down');
      expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
      expect(e).toMatchObject({ category: 'building', stage: 'active', season: 'Summer' });
    });

    it.each(BUILDINGS)('%s is wide enough for its footprint and anchored on its front corner', (id) => {
      const key = `building/${id}/active/Summer`;
      const footprint: Json[] = simBuildings.find((b) => b.id === id)!.footprint;
      const tilesAcross = Math.max(...footprint.map((f) => f.dx)) + 1;
      const footW = tilesAcross * TILE_WIDTH;
      const img = image(key);
      const box = opaqueBox(img)!;
      expect(box).not.toBeNull();
      // The drawing covers most of the footprint diamond's width, and never more than the canvas.
      expect(box.maxX - box.minX + 1).toBeGreaterThanOrEqual(footW * 0.6);
      expect(img.width).toBeGreaterThanOrEqual(footW);
      // Front corner of the footprint: horizontally centred under the drawing, at its lowest drawn row.
      const [ax, ay] = entry(key).anchor;
      expect(Math.abs(ax - (box.minX + box.maxX) / 2)).toBeLessThanOrEqual(footW / 8);
      expect(Math.abs(ay - box.maxY)).toBeLessThanOrEqual(3);
    });

    it('a 2x2 house is drawn bigger than a 1x1 tent', () => {
      const w = (id: string) => {
        const b = opaqueBox(image(`building/${id}/active/Summer`))!;
        return b.maxX - b.minX;
      };
      expect(w('woodenHouse')).toBeGreaterThan(w('tent'));
      expect(w('storehouse')).toBeGreaterThan(w('tent'));
    });
  });

  describe('tree', () => {
    it('pine, mature, summer: a high top-down object in the shared style, taller than wide', () => {
      const e = entry(TREE);
      expect(['create_map_object', 'create_object_pro_flash']).toContain(e.pixellab.tool);
      expect(e.pixellab.params.view).toBe('high top-down');
      expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
      expect(e).toMatchObject({ category: 'tree', stage: 'mature', season: 'Summer' });
      const box = opaqueBox(image(TREE))!;
      expect(box.maxY - box.minY).toBeGreaterThan(box.maxX - box.minX);
    });

    it('anchor stands on the trunk base: bottom of the drawing, under the trunk', () => {
      const img = image(TREE);
      const box = opaqueBox(img)!;
      const [ax, ay] = entry(TREE).anchor;
      expect(Math.abs(ay - box.maxY)).toBeLessThanOrEqual(3);
      // The anchor column is drawn just above the anchor: it is under the trunk, not beside it.
      const span = rowSpan(img, Math.max(0, Math.round(ay) - 4))!;
      expect(ax).toBeGreaterThanOrEqual(span.min - 1);
      expect(ax).toBeLessThanOrEqual(span.max + 1);
    });
  });
});
