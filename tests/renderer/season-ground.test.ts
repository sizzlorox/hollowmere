/**
 * The autumn ground as it reaches the screen: the floor tile the renderer
 * picks (season-ground pickSeasonGround) under the world's noon light
 * (lighting lightTint), measured on the REAL
 * manifest PNGs. The generated autumn tilesets are a flat saturated orange
 * that swallows roads and banks (app-follow-selected-t30s, Y1 M7), so the
 * autumn grass must read green-ochre, keep its texture, and the roads and
 * terrace banks must stand out of it about as well as they do in summer.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO } from '../art/manifest-fixture';
import { pickSeasonGround } from '../../src/renderer/season-ground';
import { lightTint } from '../../src/renderer/systems/lighting';
import type { Ground, GroundGrid } from '../../src/renderer/terrain-tiles';
import type { RenderClimate } from '../../src/worker/render-state';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const manifest: Json = readManifest(REPO).manifest!;
const has = (k: string) => k in manifest.assets;
const png = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, manifest.assets[key].file)));

const SEASON_INDEX: Record<string, number> = { Spring: 0, Summer: 1, Autumn: 2, Winter: 3 };
const CLEAR_NOON: RenderClimate = { sunrise: 360, sunset: 1080, temperature: 12, precipitation: 0, snowCover: 0 };

/** Grid from rows: g grass, d dirt, w water, s snow; R a road on grass. */
function grid(rows: string[], levels?: number[][]): GroundGrid {
  const G: Record<string, Ground> = { g: 'grass', d: 'dirt', w: 'water', s: 'snow', R: 'grass' };
  return {
    width: rows[0].length,
    height: rows.length,
    ground: (x, y) => (rows[y]?.[x] === undefined ? null : G[rows[y][x]]),
    level: (x, y) => levels?.[y]?.[x] ?? 0,
    road: (x, y) => rows[y]?.[x] === 'R',
  };
}

type Rgb = [number, number, number];

/** The opaque pixels of the tile picked at (tx, ty), as drawn on screen at
 *  a clear noon in `season`: art x world light (frame-floor.ts draws art
 *  floor tiles untinted). */
function onScreen(g: GroundGrid, tx: number, ty: number, season: string): Rgb[] {
  const pick = pickSeasonGround(g, tx, ty, season, has);
  expect(pick, `no art for ${season} (${tx},${ty})`).not.toBeNull();
  const img = png(pick!.key);
  const light = lightTint(720, CLEAR_NOON, SEASON_INDEX[season]);
  const k = (s: number) => ((light >> s) & 0xff) / 255;
  const mul: Rgb = [k(16), k(8), k(0)];
  const out: Rgb[] = [];
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] < 200) continue;
    out.push([img.rgba[i] * mul[0], img.rgba[i + 1] * mul[1], img.rgba[i + 2] * mul[2]]);
  }
  return out;
}

function hsv([r, g, b]: Rgb): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : d / max, v: max / 255 };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));
const meanRgb = (px: Rgb[]): Rgb => [0, 1, 2].map((i) => mean(px.map((p) => p[i]))) as Rgb;
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far the pixels of a road or bank tile that are least like the plain
 *  grass sit from it: the mean of the quarter of pixels farthest from the
 *  grass colour, measured from that colour. */
function standOut(piece: Rgb[], grass: Rgb[]): number {
  const g = meanRgb(grass);
  const far = piece.map((p) => dist(p, g)).sort((a, b) => b - a);
  return mean(far.slice(0, Math.ceil(far.length / 4)));
}

const MEADOW = grid(['ggg', 'ggg', 'ggg']);
// A straight north-south road through the middle tile.
const ROAD = grid(['gRg', 'gRg', 'gRg']);
// The middle tile is a terrace edge: its north corners are high.
const BANK = grid(
  ['ggg', 'ggg', 'ggg'],
  [
    [1, 1, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
);

describe('autumn ground on screen', () => {
  const grass = onScreen(MEADOW, 1, 1, 'Autumn');
  const hues = grass.map((p) => hsv(p));

  it('grass reads green-ochre, not orange', () => {
    const h = hsv(meanRgb(grass)).h;
    // Orange sits near 30 degrees; summer grass near 80. Green-ochre between.
    expect(h).toBeGreaterThanOrEqual(48);
    expect(h).toBeLessThanOrEqual(78);
  });

  it('grass stays earthy: no more saturated than summer grass, give or take', () => {
    const summer = mean(onScreen(MEADOW, 1, 1, 'Summer').map((p) => hsv(p).s));
    expect(mean(hues.map((x) => x.s))).toBeLessThanOrEqual(summer + 0.1);
  });

  it('grass stays varied: its texture is not flattened', () => {
    const summer = sd(onScreen(MEADOW, 1, 1, 'Summer').map((p) => hsv(p).v));
    expect(sd(hues.map((x) => x.v))).toBeGreaterThanOrEqual(0.8 * summer);
  });

  it('roads stand out of the autumn grass about as well as in summer', () => {
    const summer = standOut(onScreen(ROAD, 1, 1, 'Summer'), onScreen(MEADOW, 1, 1, 'Summer'));
    expect(standOut(onScreen(ROAD, 1, 1, 'Autumn'), grass)).toBeGreaterThanOrEqual(0.8 * summer);
  });

  it('terrace banks stand out of the autumn grass about as well as in summer', () => {
    const summer = standOut(onScreen(BANK, 1, 1, 'Summer'), onScreen(MEADOW, 1, 1, 'Summer'));
    expect(standOut(onScreen(BANK, 1, 1, 'Autumn'), grass)).toBeGreaterThanOrEqual(0.8 * summer);
  });

  it('snow lying in autumn still draws as snow, ringed by green-ochre grass, not orange', () => {
    const g = grid(['ggg', 'gss', 'gss']);
    expect(pickSeasonGround(g, 1, 1, 'Autumn', has)?.key).toMatch(/^terrain\/snow\//);
    expect(pickSeasonGround(g, 0, 0, 'Autumn', has)?.key).toMatch(/^terrain-edge\/grass-snow\//);
    // The grass half of the grass-to-snow edge: its coloured, non-white pixels.
    const grassy = onScreen(g, 0, 0, 'Autumn').filter((p) => hsv(p).s > 0.25 && hsv(p).v < 0.9);
    expect(grassy.length).toBeGreaterThan(50);
    const h = hsv(meanRgb(grassy)).h;
    expect(h).toBeGreaterThanOrEqual(48);
    expect(h).toBeLessThanOrEqual(78);
  });
});

describe('other seasons keep their own ground art', () => {
  it.each(['Spring', 'Summer', 'Winter'])('%s', (season) => {
    expect(pickSeasonGround(MEADOW, 1, 1, season, has)!.key).toBe(`terrain/grass/${season}`);
  });
});
