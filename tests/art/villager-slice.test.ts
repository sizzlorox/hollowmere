/**
 * The vertical-slice villager: one PixelLab base character (8 directions)
 * plus its walk, idle and chop sheets, checked in under
 * assets/characters/villager/ and traced in assets/manifest.json.
 *
 * These tests read the REAL checked-in manifest and PNGs (no fixtures), so
 * they fail if the art is missing, blank, mislaid out, drawn off-palette at
 * creation, or its provenance does not tie the animations to the base
 * character. The validator's general rules are covered by
 * tests/manifest-validate.test.ts; this file pins what the slice promises.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';

/** Renderer convention (src/renderer/art.ts): row 0 = south, then clockwise. */
const DIRECTION_ORDER = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = 'character/villager_base';
/** Animation keys follow the game-id.ts convention: animation/<variant>/<action>. */
const ANIM = 'animation/villager_base';
const ACTIONS = ['walk', 'idle', 'chop'] as const;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const manifest: Json = readManifest(REPO).manifest!; // manifest.json composed with assets/manifest.d/*.json
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const entry = (key: string): Json => manifest.assets[key];
const sheet = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, entry(key).file)));

/** Opaque-pixel bounding box of one frame cell, or null if the cell is blank. */
function cellBox(img: DecodedPng, fw: number, fh: number, col: number, row: number) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const px = col * fw + x,
        py = row * fh + y;
      if (img.rgba[(py * img.width + px) * 4 + 3] > 0) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/** Raw RGBA bytes of one frame cell, for comparing rows. */
function cellBytes(img: DecodedPng, fw: number, fh: number, col: number, row: number): string {
  const parts: number[] = [];
  for (let y = 0; y < fh; y++) {
    const start = ((row * fh + y) * img.width + col * fw) * 4;
    parts.push(...img.rgba.subarray(start, start + fw * 4));
  }
  return Buffer.from(parts).toString('base64');
}

describe('vertical-slice villager art', () => {
  it('passes npm run validate-art with the villager entries in it', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
    for (const key of [BASE, ...ACTIONS.map((a) => `${ANIM}/${a}`)])
      expect(Object.keys(manifest.assets)).toContain(key);
  });

  it('base villager is a create_character from the locked style: high top-down, 8 directions, locked palette', () => {
    const e = entry(BASE);
    expect(e.pixellab.tool).toBe('create_character');
    expect(e.pixellab.id).toMatch(UUID);
    expect(e.pixellab.params.view).toBe('high top-down');
    expect(e.pixellab.params.palette).toEqual(palette);
    expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
    expect(e.frameData).toMatchObject({ directions: 8, frameCount: 8, seasons: 1, directionOrder: DIRECTION_ORDER });
    expect(e.frameData.frameWidth).toBeGreaterThanOrEqual(40);
    expect(e.frameData.frameWidth).toBeLessThanOrEqual(64);
  });

  it.each(ACTIONS)('%s is an animate_character of the base villager with per-direction frame data', (action) => {
    const e = entry(`${ANIM}/${action}`);
    expect(e.pixellab.tool).toBe('animate_character');
    expect(e.pixellab.id).toMatch(UUID); // animation group id
    expect(e.pixellab.characterId).toBe(entry(BASE).pixellab.id);
    const anim = e.frameData.animations[action];
    expect(anim.framesPerDirection).toBeGreaterThanOrEqual(4);
    expect(anim.fps).toBeGreaterThan(0);
    expect(anim.directionRows).toBe(true);
    expect(e.frameData).toMatchObject({ directions: 8, seasons: 1, directionOrder: DIRECTION_ORDER });
    expect(e.frameData.frameCount).toBe(anim.framesPerDirection * 8);
    // Every direction is either generated (a real job id) or mirrored (free) from its opposite.
    for (const dir of DIRECTION_ORDER) {
      const job = e.pixellab.jobs[dir];
      expect(job, `${action} ${dir}`).toBeDefined();
      if (typeof job === 'string') expect(job).toMatch(UUID);
      else expect(job.mirroredFrom).toMatch(/east|west/);
    }
  });

  it.each([BASE, ...ACTIONS.map((a) => `${ANIM}/${a}`)])(
    '%s sheet: declared size, every frame drawn, directions distinct',
    (key) => {
      const { frameWidth: fw, frameHeight: fh, frameCount, directions } = entry(key).frameData;
      const cols = frameCount / directions;
      const img = sheet(key);
      expect([img.width, img.height]).toEqual([cols * fw, directions * fh]);
      for (let row = 0; row < directions; row++) {
        for (let col = 0; col < cols; col++)
          expect(cellBox(img, fw, fh, col, row), `${key} row ${row} col ${col}`).not.toBeNull();
      }
      // East and west (rows 6 and 2) must differ: a copied row would be a wrong facing.
      expect(cellBytes(img, fw, fh, 0, 6)).not.toBe(cellBytes(img, fw, fh, 0, 2));
      // An animation must actually move: its first and middle frames differ.
      if (cols > 1) expect(cellBytes(img, fw, fh, 0, 0)).not.toBe(cellBytes(img, fw, fh, Math.floor(cols / 2), 0));
    },
  );

  it.each([BASE, ...ACTIONS.map((a) => `${ANIM}/${a}`)])('%s draws only locked-palette colours', (key) => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = sheet(key);
    const strays = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) {
      if (img.rgba[i + 3] === 0) continue;
      const hex = '#' + [0, 1, 2].map((k) => img.rgba[i + k].toString(16).padStart(2, '0')).join('');
      if (!allowed.has(hex)) strays.add(hex);
    }
    expect([...strays].slice(0, 5)).toEqual([]);
  });

  it.each([BASE, ...ACTIONS.map((a) => `${ANIM}/${a}`)])(
    '%s foot anchor sits at the feet of the south-facing frame',
    (key) => {
      const { frameWidth: fw, frameHeight: fh } = entry(key).frameData;
      const [ax, ay] = entry(key).anchor;
      const box = cellBox(sheet(key), fw, fh, 0, 0)!;
      expect(Math.abs(ay - box.maxY)).toBeLessThanOrEqual(2);
      expect(Math.abs(ax - (box.minX + box.maxX) / 2)).toBeLessThanOrEqual(4);
    },
  );
});
