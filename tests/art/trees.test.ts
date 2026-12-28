/**
 * Tree art: every species the sim models x every age stage x every season,
 * registered in assets/manifest.d/trees.json and checked in under
 * assets/trees. tree/pine/mature/Summer is the vertical slice's tree
 * (world-slice.json); this fragment registers everything else.
 *
 * Reads the REAL fragment and PNGs: fails if a key is missing or invented, an
 * image is off-palette or the wrong size, the anchor is not on the trunk base,
 * a season is the Summer picture again, or a season does not read as itself
 * (winter snow, spring fresh growth, autumn yellowing needles).
 *
 * Species: the sim tracks no tree species (src/sim/ecology-trees.ts tracks
 * stage only) and the renderer draws every tree as DEFAULT_TREE_SPECIES.
 * Stumps: logging clears the tile (ecology.ts sets TREE_NONE), so none.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';
import { DEFAULT_TREE_SPECIES } from '../../src/renderer/game-id';
import { TREE_STAGE_NAMES } from '../../src/renderer/sim-feed';
import { SEASONS } from '../../src/renderer/frame';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fragment: Json = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.d', 'trees.json'), 'utf8')).assets;
const manifest: Json = readManifest(REPO).manifest!;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const SPECIES = DEFAULT_TREE_SPECIES;
const SLICE_KEY = `tree/${SPECIES}/mature/Summer`;

const key = (stage: string, season: string) => `tree/${SPECIES}/${stage}/${season}`;
const entry = (k: string): Json => manifest.assets[k];
const cache = new Map<string, DecodedPng>();
function image(k: string): DecodedPng {
  const file = entry(k).file;
  if (!cache.has(file)) cache.set(file, decodePng(readFileSync(join(REPO, file))));
  return cache.get(file)!;
}

const ALL = TREE_STAGE_NAMES.flatMap((stage) => SEASONS.map((season) => ({ stage, season, k: key(stage, season) })));
const OWN = ALL.filter((c) => c.k !== SLICE_KEY);
const NON_SUMMER = ALL.filter((c) => c.season !== 'Summer');

const alpha = (img: DecodedPng, x: number, y: number) => img.rgba[(y * img.width + x) * 4 + 3];
function opaqueBox(img: DecodedPng) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (alpha(img, x, y) === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}
function rowSpan(img: DecodedPng, y: number) {
  let min = Infinity,
    max = -1;
  for (let x = 0; x < img.width; x++)
    if (alpha(img, x, y) > 0) {
      min = Math.min(min, x);
      max = Math.max(max, x);
    }
  return max < 0 ? null : { min, max };
}
const hexAt = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((c) => img.rgba[i + c].toString(16).padStart(2, '0')).join('');
/** Share of the opaque pixels drawn in one of `colours`. */
function share(img: DecodedPng, colours: string[]): number {
  let hit = 0,
    n = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] === 0) continue;
    n++;
    if (colours.includes(hexAt(img, i))) hit++;
  }
  return hit / n;
}

// Locked-palette colour groups (assets/style/palette.json).
const SNOW = ['#e6eae6', '#ece2cc', '#a9bfc8'];
const FRESH_GREEN = ['#7a8f55', '#9aa86c'];
const YELLOWING = ['#b8862f', '#a3562a', '#c79f6e', '#988470'];

describe(`tree art: ${SPECIES}, ${TREE_STAGE_NAMES.length} stages x ${SEASONS.length} seasons`, () => {
  it('passes npm run validate-art with every tree key in it', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
    for (const { k } of ALL) expect(Object.keys(manifest.assets)).toContain(k);
  });

  it('trees.json registers exactly the matrix minus the slice tree, nothing invented', () => {
    expect(Object.keys(fragment).sort()).toEqual(OWN.map((c) => c.k).sort());
  });

  it.each(OWN)('$k: one frame of the declared size, labelled with its stage and season', ({ stage, season, k }) => {
    const e = entry(k);
    expect(e).toMatchObject({ category: 'tree', stage, season });
    expect(e.file).toMatch(/^assets\/trees\/[a-z0-9_]+\.png$/);
    expect(e.frameData).toMatchObject({ frameCount: 1, directions: 1, seasons: 1 });
    const img = image(k);
    expect([img.width, img.height]).toEqual([e.frameData.frameWidth, e.frameData.frameHeight]);
  });

  it.each(OWN)('$k draws only locked-palette colours', ({ k }) => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = image(k);
    const strays = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4)
      if (img.rgba[i + 3] !== 0 && !allowed.has(hexAt(img, i))) strays.add(hexAt(img, i));
    expect([...strays].slice(0, 5)).toEqual([]);
  });

  it.each(OWN)('$k anchor stands on the trunk base', ({ k }) => {
    const img = image(k);
    const box = opaqueBox(img)!;
    expect(box).not.toBeNull();
    const [ax, ay] = entry(k).anchor;
    expect(Math.abs(ay - box.maxY)).toBeLessThanOrEqual(3);
    const span = rowSpan(img, Math.max(0, Math.round(ay) - 2))!;
    expect(ax).toBeGreaterThanOrEqual(span.min - 1);
    expect(ax).toBeLessThanOrEqual(span.max + 1);
  });

  describe('provenance', () => {
    const summerBases = TREE_STAGE_NAMES.filter((s) => key(s, 'Summer') !== SLICE_KEY);

    it.each(summerBases)('%s Summer is a high top-down create_map_object, put on the locked palette', (stage) => {
      const p = entry(key(stage, 'Summer')).pixellab;
      expect(p.tool).toBe('create_map_object');
      expect(p.id).toMatch(UUID);
      expect(p.params.view).toBe('high top-down');
      expect(p.paletteLock).toMatchObject({ tool: 'reduce_colors' });
      expect(p.paletteLock.jobId).toMatch(UUID);
    });

    it.each(NON_SUMMER)("$k is a create_object_state of the same stage's Summer tree", ({ stage, k }) => {
      const p = entry(k).pixellab;
      expect(p.tool).toBe('create_object_state');
      expect(p.id).toMatch(UUID);
      expect(p.sourceId).toBe(entry(key(stage, 'Summer')).pixellab.id);
      expect(p.params.palette).toEqual(palette);
    });
  });

  describe('growth', () => {
    it.each(SEASONS)('in %s each stage is drawn at least as tall as the one before, ancient tallest', (season) => {
      const heights = TREE_STAGE_NAMES.map((s) => {
        const b = opaqueBox(image(key(s, season)))!;
        return b.maxY - b.minY + 1;
      });
      for (let i = 1; i < heights.length; i++)
        expect(heights[i], `${TREE_STAGE_NAMES[i]} vs ${TREE_STAGE_NAMES[i - 1]}: ${heights}`).toBeGreaterThanOrEqual(
          heights[i - 1] - 2,
        );
      expect(heights[heights.length - 1]).toBeGreaterThan(heights[0] * 2);
    });
  });

  describe('seasons read as themselves', () => {
    it.each(NON_SUMMER)('$k is a different picture from its Summer tree', ({ stage, k }) => {
      expect(Buffer.from(image(k).rgba).equals(Buffer.from(image(key(stage, 'Summer')).rgba))).toBe(false);
    });

    it.each(TREE_STAGE_NAMES)('%s Winter is snow-laden: far more snow white than Summer', (stage) => {
      expect(share(image(key(stage, 'Winter')), SNOW)).toBeGreaterThan(share(image(key(stage, 'Summer')), SNOW) + 0.08);
    });

    it.each(TREE_STAGE_NAMES)('%s Spring has more fresh light green than Summer', (stage) => {
      expect(share(image(key(stage, 'Spring')), FRESH_GREEN)).toBeGreaterThan(
        share(image(key(stage, 'Summer')), FRESH_GREEN) + 0.03,
      );
    });

    it.each(TREE_STAGE_NAMES)('%s Autumn shows yellowing needles: more ochre than Summer', (stage) => {
      expect(share(image(key(stage, 'Autumn')), YELLOWING)).toBeGreaterThan(
        share(image(key(stage, 'Summer')), YELLOWING) + 0.03,
      );
    });
  });
});
