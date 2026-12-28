/**
 * Animal art: every wild species the sim moves around (src/sim/animals.ts
 * ANIMAL_SPECIES) and every livestock species it keeps (data/sim.json
 * livestock.species), each a PixelLab quadruped with walk and idle sheets,
 * registered in assets/manifest.d/animals.json as animal/<species>/<action>.
 *
 * Reads the REAL checked-in manifest and PNGs (no fixtures), so it fails if
 * a species is missing, a sheet is blank or mislaid out, a facing is a copy
 * of another, a colour is off the locked palette, or the provenance does not
 * tie each animation to its own quadruped character.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { ANIMAL_SPECIES } from '../../src/sim/animals.js';
import { REPO, validate } from './manifest-fixture';

/** Renderer convention (src/renderer/art.ts): row 0 = south, then clockwise. */
const DIRECTION_ORDER = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ['walk', 'idle'] as const;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));
const LIVESTOCK: string[] = sim.livestock.species.map((s: Json) => s.id);
const SPECIES: string[] = [...ANIMAL_SPECIES, ...LIVESTOCK];
/** Animals far smaller than a person; drawn smaller than every other animal. */
const SMALL = ['rabbit', 'chicken'];
/** Two-legged: made from a drawn reference, not a quadruped template. */
const BIRDS = ['chicken'];

const manifest: Json = readManifest(REPO).manifest!;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const entry = (key: string): Json => manifest.assets[key];
const sheet = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, entry(key).file)));
const KEYS = SPECIES.flatMap((s) => ACTIONS.map((a) => `animal/${s}/${a}`));

function cellBox(img: DecodedPng, fw: number, fh: number, col: number, row: number) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (img.rgba[((row * fh + y) * img.width + col * fw + x) * 4 + 3] > 0) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

function cellBytes(img: DecodedPng, fw: number, fh: number, col: number, row: number): string {
  const parts: number[] = [];
  for (let y = 0; y < fh; y++) {
    const start = ((row * fh + y) * img.width + col * fw) * 4;
    parts.push(...img.rgba.subarray(start, start + fw * 4));
  }
  return Buffer.from(parts).toString('base64');
}

describe('animal art', () => {
  it('covers the wild species and the livestock the sim keeps', () => {
    expect(ANIMAL_SPECIES).toEqual(expect.arrayContaining(['wolf', 'deer', 'boar', 'rabbit']));
    expect(LIVESTOCK.length).toBeGreaterThan(0);
    for (const key of KEYS) expect(Object.keys(manifest.assets), key).toContain(key);
  });

  it('passes npm run validate-art', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it.each(SPECIES)('%s is its own create_character: high top-down, 8 directions, locked palette', (species) => {
    const ids = new Set<string>();
    for (const action of ACTIONS) {
      const c = entry(`animal/${species}/${action}`).pixellab.character;
      expect(c.tool).toBe('create_character');
      expect(c.id).toMatch(UUID);
      expect(c.params.view).toBe('high top-down');
      if (BIRDS.includes(species)) {
        // No quadruped template fits a bird: rotated from a south-facing
        // reference drawn in the locked palette (v3 takes no palette itself).
        expect(c.params.mode).toBe('v3');
        expect(c.params.reference_image).toMatch(/^https:\/\//);
        expect(c.params.reference_palette).toEqual(palette);
      } else {
        expect(c.params.body_type).toBe('quadruped');
        expect(c.params.template).toEqual(expect.any(String));
        expect(c.params.palette).toEqual(palette);
      }
      ids.add(c.id);
    }
    expect(ids.size).toBe(1); // walk and idle animate the same animal
  });

  it('wolves are made from the dog template; no two species share a character', () => {
    expect(entry('animal/wolf/walk').pixellab.character.params.template).toBe('dog');
    const ids = SPECIES.map((s) => entry(`animal/${s}/walk`).pixellab.character.id);
    expect(new Set(ids).size).toBe(SPECIES.length);
  });

  it.each(KEYS)('%s is an animate_character of its species with per-direction frame data', (key) => {
    const action = key.split('/')[2];
    const e = entry(key);
    expect(e.pixellab.tool).toBe('animate_character');
    expect(e.pixellab.id).toMatch(UUID);
    expect(e.pixellab.characterId).toBe(e.pixellab.character.id);
    const anim = e.frameData.animations[action];
    expect(anim.framesPerDirection).toBeGreaterThanOrEqual(4);
    expect(anim.fps).toBeGreaterThan(0);
    expect(anim.loop).toBe(true);
    expect(anim.directionRows).toBe(true);
    expect(e.frameData).toMatchObject({ directions: 8, seasons: 1, directionOrder: DIRECTION_ORDER });
    expect(e.frameData.frameCount).toBe(anim.framesPerDirection * 8);
    for (const dir of DIRECTION_ORDER) {
      const job = e.pixellab.jobs[dir];
      expect(job, `${key} ${dir}`).toBeDefined();
      if (typeof job === 'string') expect(job).toMatch(UUID);
      else expect(job.mirroredFrom).toMatch(/east|west/);
    }
  });

  it.each(KEYS)('%s sheet: declared size, every frame drawn, facings distinct, it moves', (key) => {
    const { frameWidth: fw, frameHeight: fh, frameCount, directions } = entry(key).frameData;
    const cols = frameCount / directions;
    const img = sheet(key);
    expect([img.width, img.height]).toEqual([cols * fw, directions * fh]);
    for (let row = 0; row < directions; row++) {
      for (let col = 0; col < cols; col++)
        expect(cellBox(img, fw, fh, col, row), `row ${row} col ${col}`).not.toBeNull();
    }
    expect(cellBytes(img, fw, fh, 0, 6)).not.toBe(cellBytes(img, fw, fh, 0, 2)); // east vs west
    expect(cellBytes(img, fw, fh, 0, 0)).not.toBe(cellBytes(img, fw, fh, 0, 4)); // south vs north
    expect(cellBytes(img, fw, fh, 0, 0)).not.toBe(cellBytes(img, fw, fh, Math.floor(cols / 2), 0));
  });

  it.each(KEYS)('%s draws only locked-palette colours', (key) => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = sheet(key);
    const strays = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) {
      if (img.rgba[i + 3] === 0) continue;
      if (img.rgba[i + 3] !== 255) strays.add(`alpha ${img.rgba[i + 3]}`);
      const hex = '#' + [0, 1, 2].map((k) => img.rgba[i + k].toString(16).padStart(2, '0')).join('');
      if (!allowed.has(hex)) strays.add(hex);
    }
    expect([...strays].slice(0, 5)).toEqual([]);
  });

  it.each(KEYS)('%s foot anchor sits at the feet of the south-facing frame', (key) => {
    const { frameWidth: fw, frameHeight: fh } = entry(key).frameData;
    const [ax, ay] = entry(key).anchor;
    const box = cellBox(sheet(key), fw, fh, 0, 0)!;
    expect(Math.abs(ay - box.maxY)).toBeLessThanOrEqual(2);
    expect(Math.abs(ax - (box.minX + box.maxX) / 2)).toBeLessThanOrEqual(4);
  });

  it('a rabbit or a chicken is drawn smaller than every other animal', () => {
    const size = (s: string) => {
      const { frameWidth: fw, frameHeight: fh } = entry(`animal/${s}/idle`).frameData;
      const img = sheet(`animal/${s}/idle`);
      // east-facing frame: the side view shows body length
      const b = cellBox(img, fw, fh, 0, 6)!;
      return (b.maxX - b.minX + 1) * (b.maxY - b.minY + 1);
    };
    const largestSmall = Math.max(...SMALL.map(size));
    for (const s of SPECIES.filter((x) => !SMALL.includes(x))) expect(size(s), s).toBeGreaterThan(largestSmall);
  });
});
