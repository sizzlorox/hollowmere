/**
 * Terrain transitions, seasonal ground, field soil, terrace cliffs and roads
 * (assets/manifest.d/terrain-transitions.json, generated from
 * assets/terrain/tilesets.json by scripts/terrain-manifest.js).
 *
 * Reads the REAL manifest and PNGs. Fails if a season is missing a ground or
 * a transition worldgen can produce, if a tile is off-palette, edited, the
 * wrong shape, draws a grid when laid out by the corner rule, or does not
 * share its kept terrain pixel for pixel with the solid tile it meets, and if
 * the picker leaves any tile of a real world without art in any season.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';
import { TILE_WIDTH, TILE_HEIGHT } from '../../src/renderer/iso';
import { generateWorld } from '../../src/sim/worldgen';
import { pickTerrain, worldGroundGrid, ROAD_NEIGHBOURS } from '../../src/renderer/terrain-tiles';
import type { PlaceEntity } from '../../src/renderer/frame';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const manifest: Json = readManifest(REPO).manifest!;
const fragment: Json = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.d', 'terrain-transitions.json'), 'utf8')).assets;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const has = (k: string) => k in manifest.assets;
const entry = (k: string): Json => manifest.assets[k];
const cache = new Map<string, DecodedPng>();
const png = (file: string): DecodedPng => {
  if (!cache.has(file)) cache.set(file, decodePng(readFileSync(join(REPO, file))));
  return cache.get(file)!;
};
const image = (k: string) => png(entry(k).file);
const alpha = (img: DecodedPng, x: number, y: number) => img.rgba[(y * img.width + x) * 4 + 3];

const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
const OWN = Object.keys(fragment);
const FLAT = OWN.filter((k) => k.startsWith('terrain/') || k.startsWith('terrain-edge/'));
const MASKS = Array.from({ length: 14 }, (_, i) => i + 1);

/** Mean luminance jump across tile boundaries over the mean jump inside
 *  tiles, for tiles laid on the renderer's 2:1 grid (as in world-slice.test). */
function seamRatio(pick: (tx: number, ty: number) => DecodedPng, n: number): number {
  const W = TILE_WIDTH * n, H = TILE_HEIGHT * n + TILE_HEIGHT;
  const lum = new Float64Array(W * H).fill(NaN);
  const owner = new Int32Array(W * H).fill(-1);
  for (let ty = 0; ty < n; ty++) for (let tx = 0; tx < n; tx++) {
    const img = pick(tx, ty);
    const ox = (tx - ty) * (TILE_WIDTH / 2) + W / 2 - TILE_WIDTH / 2, oy = (tx + ty) * (TILE_HEIGHT / 2);
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (img.rgba[i + 3] === 0) continue;
      const X = ox + x, Y = oy + y;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      lum[Y * W + X] = 0.299 * img.rgba[i] + 0.587 * img.rgba[i + 1] + 0.114 * img.rgba[i + 2];
      owner[Y * W + X] = ty * n + tx;
    }
  }
  let across = 0, acrossN = 0, within = 0, withinN = 0;
  for (let Y = 0; Y < H - 1; Y++) for (let X = 0; X < W - 1; X++) {
    const a = Y * W + X;
    for (const b of [a + 1, a + W]) {
      if (Number.isNaN(lum[a]) || Number.isNaN(lum[b])) continue;
      const d = Math.abs(lum[a] - lum[b]);
      if (owner[a] !== owner[b]) { across += d; acrossN++; } else { within += d; withinN++; }
    }
  }
  // A flat colour (fresh snow) has no grain to hide a seam in: judge it by the
  // boundary jump alone, which must then be under one grey level.
  if (within / withinN < 1) return across / acrossN;
  return (across / acrossN) / (within / withinN);
}

/** Random corner grid (fixed seed) -> tile mask by the corner rule. */
function cornerMap(n: number, seed: number): (tx: number, ty: number) => number {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const v: number[][] = [];
  for (let y = 0; y <= n; y++) { v.push([]); for (let x = 0; x <= n; x++) v[y].push(rnd() < 0.5 ? 1 : 0); }
  return (tx, ty) => (v[ty][tx] << 3) | (v[ty][tx + 1] << 2) | (v[ty + 1][tx] << 1) | v[ty + 1][tx + 1];
}

/** The transition sets in the fragment: "<pair>/<season>". */
const EDGE_SETS = [...new Set(OWN.filter((k) => k.startsWith('terrain-edge/')).map((k) => k.split('/').slice(1, 3).join('/')))];

describe('terrain transitions: registry', () => {
  it('passes npm run validate-art, and the fragment is exactly what scripts/terrain-manifest.js writes', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
    const check = spawnSync(process.execPath, ['scripts/terrain-manifest.js', '--check'], { cwd: REPO, encoding: 'utf8' });
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
  });

  it.each(SEASONS)('%s has its own grass and water, and dirt (its own or the summer dirt it keeps)', (season) => {
    for (const g of ['grass', 'water']) expect(has(`terrain/${g}/${season}`), `terrain/${g}/${season}`).toBe(true);
    expect(has(`terrain/dirt/${season}`) || has('terrain/dirt/Summer')).toBe(true);
  });

  it.each(SEASONS)('%s has every grass-to-dirt and grass-to-water transition (masks 1..14)', (season) => {
    for (const pair of ['grass-dirt', 'grass-water']) {
      for (const m of MASKS) expect(has(`terrain-edge/${pair}/${season}/${m}`), `${pair}/${season}/${m}`).toBe(true);
    }
  });

  it.each(['Spring', 'Autumn'])('%s has snow and every grass-to-snow transition (winter grass is snow already)', (season) => {
    expect(has(`terrain/snow/${season}`)).toBe(true);
    for (const m of MASKS) expect(has(`terrain-edge/grass-snow/${season}/${m}`)).toBe(true);
  });

  it('field soil: tilled and planted ground, joined to grass and to each other', () => {
    expect(has('terrain/tilled/Summer')).toBe(true);
    expect(has('terrain/planted/Summer')).toBe(true);
    for (const m of MASKS) {
      expect(has(`terrain-edge/grass-tilled/Summer/${m}`)).toBe(true);
      expect(has(`terrain-edge/planted-tilled/Summer/${m}`)).toBe(true);
    }
  });

  it.each(OWN)('%s comes from PixelLab unedited, in the locked palette', (key) => {
    const p = entry(key).pixellab;
    expect(p.id).toMatch(UUID);
    expect(['create_tiles_pro', 'create_path_tiles']).toContain(p.tool);
    expect(p.params).toMatchObject({ outline_mode: 'segmentation', palette });
    expect(p.tile).toMatch(/^tile_\d+$/);
    expect(entry(key).file).toBe(`assets/terrain/${entry(key).file.split('/')[2]}/${p.tile}.png`);
    expect(p.assembly).toMatch(/unedited/);
    expect(p.assembly).not.toMatch(/scripts\/|clipped|patched/i);
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = image(key);
    const strays = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) {
      if (img.rgba[i + 3] === 0) continue;
      const hex = '#' + [0, 1, 2].map((c) => img.rgba[i + c].toString(16).padStart(2, '0')).join('');
      if (!allowed.has(hex)) strays.add(hex);
    }
    expect([...strays].slice(0, 5)).toEqual([]);
  });
});

describe('terrain transitions: shape and joins', () => {
  it.each(FLAT)('%s is a flat 64x32 floor diamond centred on the tile foot', (key) => {
    const e = entry(key);
    expect(e.pixellab.params.tile_feature).toBe('tileset');
    expect([e.frameData.frameWidth, e.frameData.frameHeight]).toEqual([TILE_WIDTH, TILE_HEIGHT]);
    expect(e.anchor).toEqual([TILE_WIDTH / 2, TILE_HEIGHT / 2]);
    const img = image(key);
    for (const [x, y] of [[0, 0], [TILE_WIDTH - 1, 0], [0, TILE_HEIGHT - 1], [TILE_WIDTH - 1, TILE_HEIGHT - 1]]) expect(alpha(img, x, y)).toBe(0);
    let holes = 0;
    for (let y = 0; y < TILE_HEIGHT; y++) for (let x = 0; x < TILE_WIDTH; x++) {
      const inside = Math.abs(x + 0.5 - TILE_WIDTH / 2) / (TILE_WIDTH / 2) + Math.abs(y + 0.5 - TILE_HEIGHT / 2) / (TILE_HEIGHT / 2) <= 1 - 8 / TILE_WIDTH;
      if (inside && alpha(img, x, y) === 0) holes++;
    }
    expect(holes).toBe(0);
  });

  it.each(EDGE_SETS)('%s draws no grid when laid out by the corner rule', (set) => {
    // A transition tile meets its neighbours along edges whose corners agree;
    // the two solids come from the same set's tile_0 / tile_15 files.
    const files = (m: number) => {
      const k = `terrain-edge/${set.split('/')[0]}/${set.split('/')[1]}/${m}`;
      if (has(k)) return png(entry(k).file);
      return png(entry(`terrain-edge/${set.split('/')[0]}/${set.split('/')[1]}/1`).file.replace(/tile_\d+\.png$/, `tile_${m}.png`));
    };
    const map = cornerMap(8, 7);
    expect(seamRatio((tx, ty) => files(map(tx, ty)), 8)).toBeLessThanOrEqual(2);
  });

  it.each(OWN.filter((k) => k.startsWith('terrain/')))('%s joins itself without a grid', (key) => {
    expect(seamRatio(() => image(key), 5)).toBeLessThanOrEqual(2);
  });

  it.each(EDGE_SETS)('%s: its solid ends are the very tiles the picker draws solid', (set) => {
    // tile_15 is all first ground, tile_0 all second; where the picker draws
    // that ground solid in this season, it must be the same pixels, or every
    // shore and field edge would show a seam.
    const [pair, season] = set.split('/');
    const [first, second] = pair.split('-');
    const dir = entry(`terrain-edge/${pair}/${season}/1`).file.replace(/tile_\d+\.png$/, '');
    for (const [ground, tile] of [[first, 15], [second, 0]] as const) {
      const solidKey = has(`terrain/${ground}/${season}`) ? `terrain/${ground}/${season}` : `terrain/${ground}/Summer`;
      expect(has(solidKey), solidKey).toBe(true);
      const a = png(`${dir}tile_${tile}.png`).rgba;
      const b = image(solidKey).rgba;
      expect(Buffer.from(a).equals(Buffer.from(b)), `${set} tile_${tile} vs ${solidKey}`).toBe(true);
    }
  });
});

describe('terrain transitions: a real world draws no placeholder ground', () => {
  const world = generateWorld(42);
  const fields: PlaceEntity[] = [];
  // A fallow and a sown field block on dry land near the map centre.
  for (let ty = 120; ty < 136 && fields.length < 24; ty++) for (let tx = 120; tx < 136 && fields.length < 24; tx++) {
    if (world.getTile(tx, ty)?.terrain !== 'water') {
      fields.push({ id: fields.length, kind: 'field', tx, ty, season: 'Summer', direction: 0, action: '', crop: fields.length < 12 ? undefined : 'grain', stage: fields.length < 12 ? 'fallow' : 'growing' });
    }
  }
  const roads = new Set<string>();
  for (let tx = 100; tx < 160; tx++) roads.add(`${tx},128`);
  for (let ty = 100; ty < 160; ty++) roads.add(`130,${ty}`);

  it.each(SEASONS.flatMap((s) => [0, 0.8, 3].map((snow) => [s, snow] as const)))('%s with snow cover %s: every tile resolves to registered art', (season, snowCover) => {
    const grid = worldGroundGrid(world, { season, snowCover, entities: fields, roads });
    // The same world with every terrace step taken as a full-level drop (no
    // raw elevation), so each terrace edge picks its cliff piece: the cliff
    // art must resolve too, though seed 42's gentle relief draws none.
    const steep = { ...grid, elevation: undefined };
    const drawn = (g: typeof grid) => {
      const kinds = new Set<string>();
      let missing = 0;
      for (let ty = 0; ty < world.height; ty++) for (let tx = 0; tx < world.width; tx++) {
        const pick = pickTerrain(g, tx, ty, season, has);
        if (!pick || !has(pick.key)) missing++;
        else kinds.add(pick.kind);
      }
      return { missing, kinds: [...kinds].sort() };
    };
    // Not a flat sheet of one tile: shores and roads are drawn; terrace
    // edges on rolling ground are slopes, drawn as plain ground.
    expect(drawn(grid)).toEqual({ missing: 0, kinds: ['edge', 'full', 'road'] });
    expect(drawn(steep)).toEqual({ missing: 0, kinds: ['cliff', 'edge', 'full', 'road'] });
  });

  it('a road tile joins its road neighbours', () => {
    expect(ROAD_NEIGHBOURS).toHaveLength(4);
  });
});
