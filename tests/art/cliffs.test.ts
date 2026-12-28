/**
 * The banks of terrace edges: PixelLab art cut from one picture
 * (scripts/cliff-tiles.js), transparent around the wall so it lies over the
 * ground of any season, and joining from tile to tile.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { banksUnder } from '../../src/renderer/banks';
import { BANK_COURSES, worldTerraces } from '../../src/renderer/terraces';
import { generateWorld } from '../../src/sim/worldgen';
import { REPO } from './manifest-fixture';

interface Entry {
  file: string;
  anchor: [number, number];
  standIn?: boolean;
  pixellab: { id: string; chargedGenerations: number };
}
const assets = readManifest(REPO).manifest!.assets as unknown as Record<string, Entry>;
/** Masks whose bank faces the viewer; 1, 3, 5 and 7 fall away. */
const MASKS = [2, 4, 6, 8, 9, 10, 11, 12, 13, 14];
/** Masks whose wall ends on the tile, by the half it stands on. */
const LEFT_ONLY = [2, 13];
const RIGHT_ONLY = [4, 11];
const SEASONS = ['Summer', 'Winter'];
type Heights = readonly [left: number, right: number];
/** Every [left, right] height in courses a bank can have on a tile. */
function heightsOf(mask: number): Heights[] {
  if (LEFT_ONLY.includes(mask)) return [[1, 0]];
  if (RIGHT_ONLY.includes(mask)) return [[0, 1]];
  const courses = Array.from({ length: BANK_COURSES + 1 }, (_, c) => c);
  return courses
    .flatMap((l) => courses.map((r): Heights => [l, r]))
    .filter(([l, r]) => l + r > 0 && Math.abs(l - r) <= 1);
}
const keyOf = (mask: number, [left, right]: Heights, season = 'Summer') =>
  `terrain-cliff/${season}/${mask}${left + right === 2 * BANK_COURSES ? '' : `/${left}${right}`}`;
const png = (mask: number, heights: Heights, season = 'Summer'): DecodedPng =>
  decodePng(readFileSync(join(REPO, assets[keyOf(mask, heights, season)].file)));

/** Opaque rows of a column, as [first, last + 1]; null when it is empty. */
function column(img: DecodedPng, x: number): [number, number] | null {
  let first = -1;
  let end = -1;
  for (let y = 0; y < img.height; y++) {
    if (img.rgba[(y * img.width + x) * 4 + 3] === 0) continue;
    if (first < 0) first = y;
    end = y + 1;
  }
  return first < 0 ? null : [first, end];
}

describe('terrace banks', () => {
  it.each(['cliff-tiles', 'cliff-guide'])('the files are what scripts/%s.js writes', (script) => {
    const run = spawnSync(process.execPath, [`scripts/${script}.js`, '--check'], { cwd: REPO, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('every bank facing the viewer has paid art in every height, on the tile foot', () => {
    const keys = SEASONS.flatMap((s) => MASKS.flatMap((mask) => heightsOf(mask).map((h) => keyOf(mask, h, s))));
    for (const key of keys) {
      const e = assets[key];
      expect(e, key).toBeDefined();
      expect(e.standIn).toBeUndefined();
      expect(e.anchor).toEqual([32, 16]);
    }
    const set = Object.keys(assets).filter((k) => k.startsWith('terrain-cliff/'));
    expect(set.sort()).toEqual(keys.sort());
    expect(set.reduce((n, k) => n + assets[k].pixellab.chargedGenerations, 0)).toBeGreaterThan(0);
  });

  it('every tile the banks of real maps ask for has its art', () => {
    for (const seed of [1, 7, 14, 42, 45]) {
      const terraces = worldTerraces(generateWorld(seed));
      for (const [i, heights] of banksUnder(terraces)) {
        const key = keyOf(terraces.walls[i], heights);
        expect(assets[key], `seed ${seed}: ${key}`).toBeDefined();
      }
    }
  });

  it('a tile holds the bank only: no meadow colour, nothing beside the wall', () => {
    for (const mask of MASKS) {
      const img = png(mask, heightsOf(mask).at(-1)!);
      let opaque = 0;
      for (let i = 0; i < img.width * img.height; i++) {
        const [r, g, , a] = img.rgba.subarray(i * 4, i * 4 + 4);
        if (a === 0) continue;
        opaque++;
        expect(g > r && g > 0x2a, `meadow in mask ${mask}`).toBe(false);
        const x = i % img.width;
        expect(x >= 16 && x < 48, `mask ${mask} at column ${x}`).toBe(true);
      }
      // The smallest is the triangle of wall over a notch in the terrace.
      expect(opaque).toBeGreaterThan(60);
    }
  });

  it('straight banks join: the wall leaves a tile at the height it enters the next, to a few ragged pixels', () => {
    for (let courses = 1; courses <= BANK_COURSES; courses++) {
      // Mask 12 runs on into the tile 16 rows down, mask 10 into the one 16 up.
      for (const [mask, down] of [
        [12, 16],
        [10, -16],
      ]) {
        const img = png(mask, [courses, courses]);
        const leaves = column(img, 47)!;
        const enters = column(img, 16)!;
        expect(Math.abs(enters[0] + down - leaves[0]), `top of ${mask}/${courses}`).toBeLessThanOrEqual(6);
        expect(Math.abs(enters[1] + down - leaves[1]), `foot of ${mask}/${courses}`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('a bank that ends on a tile runs down to the ground there, with no square end', () => {
    const rows = (img: DecodedPng, x: number) => {
      const c = column(img, x);
      return c ? c[1] - c[0] : 0;
    };
    for (const season of SEASONS) {
      for (const mask of [10, 12]) {
        const starts = png(mask, [0, 1], season);
        expect(rows(starts, 16), `start of ${mask}`).toBeLessThanOrEqual(4);
        expect(rows(starts, 47)).toBeGreaterThanOrEqual(10);
        const ends = png(mask, [1, 0], season);
        expect(rows(ends, 47), `end of ${mask}`).toBeLessThanOrEqual(4);
        expect(rows(ends, 16)).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it('high and low read apart: a light edge above the wall, a shadow under it, snow on it in winter', () => {
    const pixel = (img: DecodedPng, x: number, y: number) => [
      ...img.rgba.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4),
    ];
    for (const mask of [10, 12]) {
      for (const season of SEASONS) {
        const img = png(mask, [3, 3], season);
        const [top, end] = column(img, 32)!;
        const [r, g, , lip] = pixel(img, 32, top);
        expect(Math.min(r, g), `lip of ${mask}`).toBeGreaterThan(200);
        expect(lip === 255).toBe(season === 'Winter');
        const [sr, sg, sb, shade] = pixel(img, 32, end - 1);
        expect([sr, sg, sb]).toEqual([0, 0, 0]);
        expect(shade).toBeGreaterThan(0);
        expect(shade).toBeLessThan(255);
      }
    }
  });

  it('each course makes the wall higher', () => {
    const heights = [1, 2, 3].map((courses) => {
      const img = png(12, [courses, courses]);
      const [top, end] = column(img, 32)!;
      return end - top;
    });
    expect(heights[1]).toBeGreaterThan(heights[0] + 4);
    expect(heights[2]).toBeGreaterThan(heights[1] + 4);
  });
});
