/**
 * The grass-to-worn-earth tiles of natural dirt: PixelLab art cut from one
 * picture per season (scripts/worn-earth-tiles.js), frayed, with no rim
 * between the grounds and no seam between tiles.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO } from './manifest-fixture';
import { cornerMap, seamRatio } from './tile-seams';

interface Entry {
  file: string;
  standIn?: boolean;
  derivation?: unknown;
  pixellab: { tool: string; id: string; mask: number; chargedGenerations: number; params: Record<string, unknown> };
}

const assets = readManifest(REPO).manifest!.assets as unknown as Record<string, Entry>;
const palette = new Set<string>(
  (JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors as string[]).map((c) =>
    c.toLowerCase(),
  ),
);
const png = (file: string): DecodedPng => decodePng(readFileSync(join(REPO, file)));
const SEASONS = ['Spring', 'Summer', 'Winter'];
const MASKS = Array.from({ length: 14 }, (_, i) => i + 1);
const edge = (season: string, mask: number) => assets[`terrain-edge/grass-dirt/${season}/${mask}`];
const grass = (season: string) => png(assets[`terrain/grass/${season}`].file);
const earth = png(assets['terrain/dirt/Summer'].file);

/** The tile drawn for a corner mask, solids included. */
function tile(season: string, mask: number): DecodedPng {
  if (mask === 15) return grass(season);
  return mask === 0 ? earth : png(edge(season, mask).file);
}

type Pixel = { lum: number; earth: boolean } | null;

/** Pixels of a tile, null where transparent. Earth is the brown between the
 *  greens and the pale snow: red over green over blue, not bright. */
function pixels(img: DecodedPng): Pixel[] {
  return Array.from({ length: img.width * img.height }, (_, p) => {
    const [r, g, b, a] = img.rgba.subarray(p * 4, p * 4 + 4);
    if (a === 0) return null;
    return { lum: 0.299 * r + 0.587 * g + 0.114 * b, earth: r > g && g > b && r < 0xc0 };
  });
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const groundLum = (img: DecodedPng) => mean(pixels(img).flatMap((p) => (p ? [p.lum] : [])));

/** How much lighter or darker each ground gets right where it meets the
 *  other, over a whole set: a rim is a strip of its own shade. */
function rim(tiles: DecodedPng[], first: DecodedPng, second: DecodedPng): number {
  const met: Record<'first' | 'second', number[]> = { first: [], second: [] };
  for (const img of tiles) {
    const px = pixels(img);
    px.forEach((p, i) => {
      if (!p) return;
      const x = i % img.width;
      const around = [
        x > 0 ? px[i - 1] : null,
        x < img.width - 1 ? px[i + 1] : null,
        px[i - img.width],
        px[i + img.width],
      ];
      if (around.some((q) => q && q.earth !== p.earth)) met[p.earth ? 'second' : 'first'].push(p.lum);
    });
  }
  return Math.max(Math.abs(mean(met.first) - groundLum(first)), Math.abs(mean(met.second) - groundLum(second)));
}

/** Small patches (2 to 24 px) of one ground wholly surrounded by the other;
 *  a patch cut by the tile's outline does not count. */
function loosePatches(img: DecodedPng, earthPatches: boolean): number {
  const px = pixels(img);
  const seen = new Set<number>();
  let count = 0;
  px.forEach((p, start) => {
    if (!p || p.earth !== earthPatches || seen.has(start)) return;
    seen.add(start);
    const patch = [start];
    let cut = false;
    for (const i of patch) {
      const x = i % img.width;
      for (const j of [x > 0 ? i - 1 : -1, x < img.width - 1 ? i + 1 : -1, i - img.width, i + img.width]) {
        const q = px[j];
        if (!q) cut = true;
        else if (q.earth === earthPatches && !seen.has(j)) {
          seen.add(j);
          patch.push(j);
        }
      }
    }
    if (!cut && patch.length >= 2 && patch.length <= 24) count++;
  });
  return count;
}

/** Largest rim, in grey levels, that still reads as none. */
const MAX_RIM = 5;

describe('worn earth tiles', () => {
  it('the files and the fragment are what the script cuts from the PixelLab pictures', () => {
    const run = spawnSync(process.execPath, ['scripts/worn-earth-tiles.js', '--check'], {
      cwd: REPO,
      encoding: 'utf8',
    });
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('43 files');
    expect(run.status).toBe(0);
  });

  it('the guides and mask PixelLab painted from are what their script draws', () => {
    const run = spawnSync(process.execPath, ['scripts/worn-earth-guides.js', '--check'], {
      cwd: REPO,
      encoding: 'utf8',
    });
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('3 files');
    expect(run.status).toBe(0);
  });

  it('every tile is paid PixelLab art, not a stand-in, and names its picture and guides', () => {
    for (const season of SEASONS) {
      const set = MASKS.map((m) => edge(season, m));
      for (const [i, e] of set.entries()) {
        expect(e.standIn, `${season} ${i + 1}`).toBeUndefined();
        expect(e.derivation, `${season} ${i + 1}`).toBeUndefined();
        expect(['inpaint_image', 'edit_image']).toContain(e.pixellab.tool);
        expect(e.pixellab.mask).toBe(i + 1);
      }
      expect(new Set(set.map((e) => e.pixellab.id)).size).toBe(1);
      expect(set.reduce((n, e) => n + e.pixellab.chargedGenerations, 0)).toBeGreaterThan(0);
      for (const guide of [set[0].pixellab.params.image, set[0].pixellab.params.mask]) {
        if (String(guide).endsWith('.png')) expect(existsSync(join(REPO, String(guide))), String(guide)).toBe(true);
      }
    }
    expect(new Set(SEASONS.map((s) => edge(s, 1).pixellab.id)).size).toBe(3);
  });

  it.each(SEASONS)('%s: on the locked palette', (season) => {
    for (const mask of MASKS) {
      const { rgba } = tile(season, mask);
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] === 0) continue;
        const hex = `#${Buffer.from(rgba.subarray(i, i + 3)).toString('hex')}`;
        if (!palette.has(hex)) expect.fail(`${season} ${mask}: ${hex}`);
      }
    }
  });

  it.each(SEASONS)('%s: each corner shows the ground its mask bit says', (season) => {
    const corners: [number, number, number][] = [
      [8, 32, 4],
      [4, 54, 16],
      [2, 9, 16],
      [1, 32, 27],
    ];
    for (const mask of MASKS) {
      const img = tile(season, mask);
      const px = pixels(img);
      for (const [bit, cx, cy] of corners) {
        const near: number[] = [];
        for (let y = cy - 2; y <= cy + 2; y++)
          for (let x = cx - 4; x <= cx + 4; x++) {
            const p = px[y * img.width + x];
            if (p) near.push(p.earth ? 1 : 0);
          }
        expect(mean(near) > 0.5, `${season} ${mask} corner ${bit}`).toBe((mask & bit) === 0);
      }
    }
  });

  it.each(SEASONS)('%s: no rim, neither ground changes shade where they meet', (season) => {
    expect(
      rim(
        MASKS.map((m) => tile(season, m)),
        grass(season),
        earth,
      ),
    ).toBeLessThanOrEqual(MAX_RIM);
  });

  it('that measure sees a rim: the field soil set, drawn with a firm edge, fails it', () => {
    const field = MASKS.map((m) => png(assets[`terrain-edge/grass-tilled/Summer/${m}`].file));
    expect(rim(field, grass('Summer'), png(assets['terrain/tilled/Summer'].file))).toBeGreaterThan(MAX_RIM * 3);
  });

  it.each(SEASONS)('%s: the edge frays: a row across a tile changes ground many times', (season) => {
    // A clean edge crosses a row about once.
    let changes = 0;
    let rows = 0;
    for (const mask of MASKS) {
      const img = tile(season, mask);
      const px = pixels(img);
      for (let y = 8; y < 24; y++, rows++) {
        const row = px.slice(y * img.width, (y + 1) * img.width).flatMap((p) => (p ? [p.earth] : []));
        changes += row.filter((e, i) => i > 0 && e !== row[i - 1]).length;
      }
    }
    expect(changes / rows).toBeGreaterThan(3);
  });

  it.each(SEASONS)('%s: bare specks lie loose in the grass and tufts loose on the earth', (season) => {
    // The first PixelLab set frayed along its line but had 2 loose specks in
    // all of summer, and read as a crisp two-colour cut.
    const sets = MASKS.map((m) => tile(season, m));
    expect(sets.reduce((n, img) => n + loosePatches(img, true), 0)).toBeGreaterThanOrEqual(20);
    expect(sets.reduce((n, img) => n + loosePatches(img, false), 0)).toBeGreaterThanOrEqual(20);
  });

  it.each(SEASONS)('%s: no grid when laid out by the corner rule, solid ground included', (season) => {
    for (const seed of [7, 11, 23]) {
      const map = cornerMap(8, seed);
      expect(seamRatio((tx, ty) => tile(season, map(tx, ty)), 8)).toBeLessThanOrEqual(2);
    }
  });
});
