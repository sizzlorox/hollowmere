/**
 * Natural (worldgen) dirt reads as worn wild ground, never as a tilled field:
 * the patch breaks up into the grass (terrain-tiles.ts, bare-ground.ts) and
 * its art shares nothing with field soil. Real world, manifest and PNGs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateWorld } from '../../src/sim/worldgen';
import { vertexGround, worldGroundGrid, type GroundGrid } from '../../src/renderer/terrain-tiles';
import { pickSeasonGround } from '../../src/renderer/season-ground';
import type { PlaceEntity } from '../../src/renderer/frame';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';

const REPO = join(__dirname, '..', '..');
const assets = readManifest(REPO).manifest!.assets as Record<string, { file: string }>;
const has = (k: string) => k in assets;
const world = generateWorld(42);
const GREEN_SEASONS = ['Spring', 'Summer', 'Autumn'];

/** The patch south-east of the seed 42 camp the reports are about. */
const PATCH = { x0: 134, x1: 145, y0: 126, y1: 134 };

const gridOf = (season: string, entities: PlaceEntity[] = []) =>
  worldGroundGrid(world, { season, snowCover: 0, entities, roads: new Set() });

function dirtTiles(): [number, number][] {
  const out: [number, number][] = [];
  for (let y = PATCH.y0; y <= PATCH.y1; y++)
    for (let x = PATCH.x0; x <= PATCH.x1; x++) {
      if (world.getTile(x, y)?.terrain === 'dirt') out.push([x, y]);
    }
  return out;
}

const cache = new Map<string, DecodedPng>();
function image(key: string): DecodedPng {
  const { file } = assets[key];
  if (!cache.has(file)) cache.set(file, decodePng(readFileSync(join(REPO, file))));
  return cache.get(file)!;
}

/** Mean RGB of a tile picture's opaque pixels. */
function meanColour(img: DecodedPng): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] === 0) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c] += img.rgba[i + c];
  }
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

describe('natural dirt breaks up into the grass', () => {
  it('the seed 42 patch is there: a block of dirt tiles, still dirt to the sim', () => {
    expect(dirtTiles().length).toBeGreaterThanOrEqual(12);
  });

  it.each(GREEN_SEASONS)('%s: the patch is mottled, neither a solid block nor gone', (season) => {
    const g = gridOf(season);
    const keys = dirtTiles().map(([x, y]) => pickSeasonGround(g, x, y, season, has)!.key);
    const solid = keys.filter((k) => k.startsWith('terrain/dirt/')).length;
    const mixed = keys.filter((k) => k.startsWith('terrain-edge/grass-dirt/')).length;
    expect(solid / keys.length).toBeLessThan(0.25);
    expect(mixed / keys.length).toBeGreaterThan(0.5);
  });

  it('over the whole map, corners inside a patch show more earth than corners on its rim', () => {
    const g = gridOf('Summer');
    const shown = [0, 0, 0, 0, 0];
    const total = [0, 0, 0, 0, 0];
    for (let y = 1; y < world.height; y++)
      for (let x = 1; x < world.width; x++) {
        const around = [
          [x - 1, y - 1],
          [x, y - 1],
          [x - 1, y],
          [x, y],
        ].map(([tx, ty]) => g.ground(tx, ty));
        if (around.some((a) => a !== 'dirt' && a !== 'grass')) continue;
        const n = around.filter((a) => a === 'dirt').length;
        total[n]++;
        if (vertexGround(g, x, y) === 'dirt') shown[n]++;
      }
    const share = shown.map((s, i) => s / total[i]);
    expect(total[4]).toBeGreaterThan(50);
    expect(share[0]).toBe(0);
    for (let n = 1; n <= 4; n++) expect(share[n], `${share}`).toBeGreaterThan(share[n - 1]);
    expect(share[4]).toBeLessThan(1);
  });

  it('stays put: the same corners are bare in every season and on every rebuild', () => {
    const corners = (g: GroundGrid) => {
      const out: string[] = [];
      for (let y = PATCH.y0; y <= PATCH.y1 + 1; y++)
        for (let x = PATCH.x0; x <= PATCH.x1 + 1; x++) out.push(vertexGround(g, x, y));
      return out;
    };
    const summer = corners(gridOf('Summer'));
    expect(summer).toContain('dirt');
    expect(corners(gridOf('Summer'))).toEqual(summer);
    expect(corners(gridOf('Autumn'))).toEqual(summer);
  });

  it('a field ploughed on the patch is still drawn whole, with field soil', () => {
    const fields = dirtTiles().map(([tx, ty], id): PlaceEntity => ({
      id,
      kind: 'field',
      tx,
      ty,
      season: 'Summer',
      direction: 0,
      action: '',
      stage: 'fallow',
    }));
    const g = gridOf('Summer', fields);
    for (const { tx, ty } of fields)
      expect(pickSeasonGround(g, tx, ty, 'Summer', has)!.key).toBe('terrain/tilled/Summer');
  });
});

describe('natural dirt art is not field soil', () => {
  // Summer art also draws autumn (season-ground.ts).
  it('summer dirt is pale worn earth, far lighter than ploughed soil', () => {
    const lum = ([r, g, b]: number[]) => 0.299 * r + 0.587 * g + 0.114 * b;
    const dirt = lum(meanColour(image('terrain/dirt/Summer')));
    const tilled = lum(meanColour(image('terrain/tilled/Summer')));
    const grass = lum(meanColour(image('terrain/grass/Summer')));
    expect(dirt - tilled).toBeGreaterThan(60);
    // As bright as the grass around it: no dark hole in the meadow.
    expect(Math.abs(dirt - grass)).toBeLessThan(25);
  });
});
