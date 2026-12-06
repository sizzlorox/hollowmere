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
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (alpha(img, x, y) === 0) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/** Opaque x-range of one image row, or null if the row is empty. */
function rowSpan(img: DecodedPng, y: number) {
  let min = Infinity, max = -1;
  for (let x = 0; x < img.width; x++) if (alpha(img, x, y) > 0) { min = Math.min(min, x); max = Math.max(max, x); }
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
      expect(e.pixellab.params).toMatchObject({
        tile_type: 'isometric', tile_view_angle: 30, tile_depth_ratio: 0, outline_mode: 'segmentation', palette,
      });
      expect(e.pixellab.params.description).toMatch(/1\)\..*2\)\..*3\)\..*4\)\./s);
      expect(e.category).toBe('terrain');
      expect([e.frameData.frameWidth, e.frameData.frameHeight]).toEqual([TILE_WIDTH, TILE_HEIGHT]);
      expect(e.anchor).toEqual([TILE_WIDTH / 2, TILE_HEIGHT / 2]); // diamond centre = tile foot
    });

    it.each(TERRAIN)('%s fills the diamond and leaves its corners clear', (key) => {
      const img = image(key);
      const w = img.width, h = img.height;
      for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) expect(alpha(img, x, y), `corner ${x},${y}`).toBe(0);
      // The middle row spans nearly the full width; the top row is only a narrow cap.
      const mid = rowSpan(img, h / 2)!;
      expect(mid.max - mid.min + 1).toBeGreaterThanOrEqual(w - 4);
      const top = rowSpan(img, 0);
      expect(top === null || top.max - top.min + 1 <= 8).toBe(true);
      // Inside the diamond (shrunk by 2 px for the rim) every pixel is opaque: no holes in the ground.
      let holes = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const inside = Math.abs(x + 0.5 - w / 2) / (w / 2) + Math.abs(y + 0.5 - h / 2) / (h / 2) <= 1 - 4 / w * 2;
          if (inside && alpha(img, x, y) === 0) holes++;
        }
      }
      expect(holes).toBe(0);
    });

    it('the four tiles all come from one create_tiles_pro sheet and are four different pictures', () => {
      const ids = new Set(TERRAIN.map((k) => entry(k).pixellab.id));
      expect(ids.size).toBe(1);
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
      const w = (id: string) => { const b = opaqueBox(image(`building/${id}/active/Summer`))!; return b.maxX - b.minX; };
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
