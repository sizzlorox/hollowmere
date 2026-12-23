/**
 * The grass-to-worn-earth tiles of natural dirt (scripts/derive-worn-earth.js):
 * frayed, with no rim between the grounds, and no seam between tiles.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain .js script, no types
import { showsEarth } from '../../scripts/derive-worn-earth.js';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO } from './manifest-fixture';

const assets = readManifest(REPO).manifest!.assets as Record<string, { file: string }>;
const image = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, assets[key].file)));
const SEASONS = ['Spring', 'Summer', 'Winter'];
const MASKS = Array.from({ length: 16 }, (_, m) => m);
const STEPS = Array.from({ length: 65 }, (_, i) => i / 64);
const edgeKey = (season: string, mask: number) => `terrain-edge/grass-dirt/${season}/${mask}`;

/** Per pixel of a tile: true earth, false grass, null transparent or alike. */
function grounds(season: string, mask: number): (boolean | null)[] {
  const [tile, grass, earth] = [edgeKey(season, mask), `terrain/grass/${season}`, 'terrain/dirt/Summer'].map(image);
  const same = (a: DecodedPng, b: DecodedPng, i: number) => [0, 1, 2, 3].every((c) => a.rgba[i + c] === b.rgba[i + c]);
  return Array.from({ length: tile.width * tile.height }, (_, p) => {
    const [g, e] = [same(tile, grass, p * 4), same(tile, earth, p * 4)];
    expect(g || e, `${season} ${mask} pixel ${p} is neither ground`).toBe(true);
    return g === e ? null : e;
  });
}

describe('worn earth tiles', () => {
  it('the files and the fragment are what the script writes', () => {
    const run = spawnSync(process.execPath, ['scripts/derive-worn-earth.js', '--check'], { cwd: REPO, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('neighbouring tiles agree along the edge they share, whatever their corners', () => {
    for (const a of MASKS) for (const b of MASKS) {
      // b is the +tx neighbour: a's NE, SE corners are b's NW, SW.
      if (((a >> 2) & 1) === ((b >> 3) & 1) && (a & 1) === ((b >> 1) & 1)) {
        for (const v of STEPS) expect(showsEarth(a, 1, v)).toBe(showsEarth(b, 0, v));
      }
      // b is the +ty neighbour: a's SW, SE corners are b's NW, NE.
      if (((a >> 1) & 1) === ((b >> 3) & 1) && (a & 1) === ((b >> 2) & 1)) {
        for (const u of STEPS) expect(showsEarth(a, u, 1)).toBe(showsEarth(b, u, 0));
      }
    }
  });

  it('ground with no bare corner is all grass, and with only bare corners all earth', () => {
    for (const u of STEPS) for (const v of STEPS) {
      expect(showsEarth(15, u, v)).toBe(false);
      expect(showsEarth(0, u, v)).toBe(true);
    }
  });

  it.each(SEASONS)('%s: every tile is the two grounds only (no rim), earth and grass both showing', (season) => {
    for (const mask of MASKS.slice(1, 15)) {
      const shown = grounds(season, mask);
      // One corner of the other ground may show as little as a tuft.
      expect(shown.filter((g) => g === true).length, `${season} ${mask} earth`).toBeGreaterThan(5);
      expect(shown.filter((g) => g === false).length, `${season} ${mask} grass`).toBeGreaterThan(5);
    }
  });

  it.each(SEASONS)('%s: the edge frays: a row across a half-bare tile changes ground many times', (season) => {
    // Mask 10: grass on NW and SW, earth on NE and SE. A clean edge crosses once a row.
    const shown = grounds(season, 10);
    let changes = 0;
    let rows = 0;
    for (let y = 8; y < 24; y++) {
      const row = shown.slice(y * 64, (y + 1) * 64).filter((g) => g !== null);
      changes += row.filter((g, i) => i > 0 && g !== row[i - 1]).length;
      rows++;
    }
    expect(changes / rows).toBeGreaterThan(3);
  });
});
