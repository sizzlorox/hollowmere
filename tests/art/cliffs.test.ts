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
import { BANK_COURSES } from '../../src/renderer/terraces';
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
const keyOf = (mask: number, courses: number) =>
  `terrain-cliff/Summer/${mask}${courses === BANK_COURSES ? '' : `/${courses}`}`;
const png = (mask: number, courses: number): DecodedPng =>
  decodePng(readFileSync(join(REPO, assets[keyOf(mask, courses)].file)));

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
    for (const mask of MASKS) {
      for (let courses = 1; courses <= BANK_COURSES; courses++) {
        const e = assets[keyOf(mask, courses)];
        expect(e, keyOf(mask, courses)).toBeDefined();
        expect(e.standIn).toBeUndefined();
        expect(e.anchor).toEqual([32, 16]);
      }
    }
    const set = Object.keys(assets).filter((k) => k.startsWith('terrain-cliff/'));
    expect(set).toHaveLength(MASKS.length * BANK_COURSES);
    expect(set.reduce((n, k) => n + assets[k].pixellab.chargedGenerations, 0)).toBeGreaterThan(0);
  });

  it('a tile holds the wall only: no meadow colour, nothing beside the wall', () => {
    for (const mask of MASKS) {
      const img = png(mask, BANK_COURSES);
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
        const img = png(mask, courses);
        const leaves = column(img, 47)!;
        const enters = column(img, 16)!;
        expect(Math.abs(enters[0] + down - leaves[0]), `top of ${mask}/${courses}`).toBeLessThanOrEqual(6);
        expect(Math.abs(enters[1] + down - leaves[1]), `foot of ${mask}/${courses}`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('each course makes the wall higher', () => {
    const heights = [1, 2, 3].map((courses) => {
      const img = png(12, courses);
      const [top, end] = column(img, 32)!;
      return end - top;
    });
    expect(heights[1]).toBeGreaterThan(heights[0] + 4);
    expect(heights[2]).toBeGreaterThan(heights[1] + 4);
  });
});
