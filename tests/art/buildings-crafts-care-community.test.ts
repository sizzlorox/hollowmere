/**
 * Building art, part B: crafts, care, community and every other building
 * type in data/sim.json that part A did not draw, every construction stage
 * plus winter.
 *
 * Like buildings-housing-storage-food.test.ts these read the REAL composed
 * manifest and PNGs. They fail when a listed building lacks an exact key for
 * a stage the renderer asks for, when a stage is not an edit of that
 * building's own PixelLab picture, when a winter entry carries no extra snow,
 * when a ruin stands as tall as the building, when a forge, kiln or hearth has
 * no smoke point, or when a drawing is off-palette or does not fit its sim
 * footprint.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';
import { TILE_WIDTH, TILE_HEIGHT } from '../../src/renderer/iso';
import { STAGE_ORDER } from '../../src/renderer/game-id';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRAGMENT = 'buildings-crafts-care-community.json'; // as readManifest names sources
const read = readManifest(REPO);
const manifest: Json = read.manifest!;
const sources: Record<string, string> = read.sources as Record<string, string>;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));

/** Every building here is a PixelLab object (create_object_pro_flash). The
 *  charcoal kiln and the field were drawn with the free pixel tools until the
 *  allowance reset on 2026-12-21 (docs/devlog/art-budget.md). */
const BUILDINGS = [
  'smithy',
  'tailor',
  'potter',
  'herbalist',
  'well',
  'tradingPost',
  'bloomery',
  'tanner',
  'dairy',
  'charcoalKiln',
  'field',
];
/** Buildings with a forge, kiln or hearth: every standing entry has a smoke point. */
const SMOKE = ['smithy', 'bloomery', 'potter', 'herbalist', 'dairy', 'charcoalKiln'];
const STANDING = ['active', 'damaged', 'abandoned'];
const STAGES = STAGE_ORDER.building.flat();
/** Stages drawn as an edit of the building's own picture (not a bare site). */
const STATES = ['under-construction', 'damaged', 'ruin'];
const SNOW = new Set(['#e6eae6', '#ece2cc', '#d4c4a8', '#a9bfc8']);

const key = (id: string, stage: string, season = 'Summer') => `building/${id}/${stage}/${season}`;
const entry = (k: string): Json => manifest.assets[k];
const pngCache = new Map<string, DecodedPng>();
function image(k: string): DecodedPng {
  const file = entry(k).file as string;
  if (!pngCache.has(file)) pngCache.set(file, decodePng(readFileSync(join(REPO, file))));
  return pngCache.get(file)!;
}
const alpha = (img: DecodedPng, x: number, y: number) => img.rgba[(y * img.width + x) * 4 + 3];
const hexAt = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((k) => img.rgba[i + k].toString(16).padStart(2, '0')).join('');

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

function snowShare(img: DecodedPng): number {
  let snow = 0,
    opaque = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] === 0) continue;
    opaque++;
    if (SNOW.has(hexAt(img, i))) snow++;
  }
  return snow / opaque;
}

function tilesAcross(id: string): number {
  const def: Json | undefined = (sim.buildings as Json[]).find((b) => b.id === id);
  return Math.max(...(def!.footprint as Json[]).map((f) => f.dx)) + 1;
}

const ALL_KEYS = BUILDINGS.flatMap((id) => [...STAGES.map((s) => key(id, s)), key(id, 'active', 'Winter')]);

describe('building art B: crafts, care, community and the rest of data/sim.json', () => {
  it('passes npm run validate-art', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it.each(BUILDINGS)('%s is a real building id in data/sim.json', (id) => {
    expect((sim.buildings as Json[]).map((b) => b.id)).toContain(id);
  });

  it.each(BUILDINGS)('%s has an exact manifest key for every renderer stage, plus active in winter', (id) => {
    const missing = [...STAGES.map((s) => key(id, s)), key(id, 'active', 'Winter')].filter((k) => !entry(k));
    expect(missing).toEqual([]);
  });

  it('registers every one of those keys in its own fragment', () => {
    expect(ALL_KEYS.filter((k) => sources[k] !== FRAGMENT)).toEqual([]);
  });

  it('every entry: real PixelLab id, one frame of the declared size, building metadata', () => {
    for (const k of ALL_KEYS) {
      const e = entry(k);
      const [, id, stage, season] = k.split('/');
      expect(e.pixellab.id, k).toMatch(UUID);
      expect(e.frameData, k).toMatchObject({ frameCount: 1, directions: 1, seasons: 1 });
      expect(e, k).toMatchObject({ category: 'building', stage, season });
      const img = image(k);
      expect([img.width, img.height], k).toEqual([e.frameData.frameWidth, e.frameData.frameHeight]);
      expect(img.width, `${k} canvas covers the footprint`).toBeGreaterThanOrEqual(tilesAcross(id) * TILE_WIDTH);
    }
  });

  it('every entry draws only locked-palette colours', () => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const strays: string[] = [];
    for (const k of ALL_KEYS) {
      const img = image(k);
      for (let i = 0; i < img.rgba.length; i += 4) {
        if (img.rgba[i + 3] === 0) continue;
        const hex = hexAt(img, i);
        if (!allowed.has(hex)) {
          strays.push(`${k}: ${hex}`);
          break;
        }
      }
    }
    expect(strays).toEqual([]);
  });

  it('every active building stands on its front corner: anchor centred under the drawing, on its lowest row', () => {
    for (const id of BUILDINGS) {
      const k = key(id, 'active');
      const box = opaqueBox(image(k))!;
      const [ax, ay] = entry(k).anchor;
      expect(Math.abs(ax - (box.minX + box.maxX) / 2), `${k} anchor x`).toBeLessThanOrEqual(
        (tilesAcross(id) * TILE_WIDTH) / 8,
      );
      expect(Math.abs(ay - box.maxY), `${k} anchor y`).toBeLessThanOrEqual(3);
    }
  });

  it('every state stands where its building stands: the active anchor, and nothing floats above it', () => {
    for (const id of BUILDINGS) {
      const anchor = entry(key(id, 'active')).anchor;
      const halfDiamond = (tilesAcross(id) * TILE_HEIGHT) / 2;
      for (const k of [...STATES.map((s) => key(id, s)), key(id, 'active', 'Winter')]) {
        expect(entry(k).anchor, k).toEqual(anchor);
        expect(opaqueBox(image(k))!.maxY, `${k} stands on its footprint`).toBeGreaterThanOrEqual(
          anchor[1] - halfDiamond,
        );
      }
    }
  });

  describe('the finished building', () => {
    it.each(BUILDINGS)(
      '%s active: a high top-down PixelLab object in the shared style, wide enough for its footprint',
      (id) => {
        const e = entry(key(id, 'active'));
        expect(e.pixellab.tool).toBe('create_object_pro_flash');
        expect(e.pixellab.chargedGenerations).toBeGreaterThan(0);
        expect(e.pixellab.params.object_id, 'the active is the root object, not a state of another').toBeUndefined();
        expect(e.pixellab.params.view).toBe('high top-down');
        expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
        const box = opaqueBox(image(key(id, 'active')))!;
        expect(box.maxX - box.minX + 1).toBeGreaterThanOrEqual(tilesAcross(id) * TILE_WIDTH * 0.6);
      },
    );

    it('every 2x2 building is drawn wider than every 1x1 building (the field excepted: it is a flat plot marker)', () => {
      const width = (id: string) => {
        const b = opaqueBox(image(key(id, 'active')))!;
        return b.maxX - b.minX + 1;
      };
      const big = BUILDINGS.filter((id) => tilesAcross(id) === 2).map(width);
      const small = BUILDINGS.filter((id) => tilesAcross(id) === 1 && id !== 'field').map(width);
      expect(big.length).toBeGreaterThan(0);
      expect(Math.min(...big)).toBeGreaterThan(Math.max(...small));
    });
  });

  describe('construction, damage, ruin and winter are edits of the same building', () => {
    const EDITED = [...STATES.map((s) => [s, 'Summer']), ['active', 'Winter']];

    it.each(BUILDINGS)(
      '%s: scaffold, damaged, ruin and winter are paid PixelLab states of its own active object',
      (id) => {
        const active = entry(key(id, 'active'));
        const base = image(key(id, 'active'));
        const seen = new Set([Buffer.from(base.rgba).toString('base64')]);
        for (const [stage, season] of EDITED) {
          const e = entry(key(id, stage, season));
          expect(e.pixellab.tool, stage).toBe('create_object_state');
          expect(e.pixellab.id, `${stage} is its own object`).not.toBe(active.pixellab.id);
          expect(e.pixellab.params.object_id, `${stage} is a state of ${id}'s active object`).toBe(active.pixellab.id);
          expect(e.pixellab.chargedGenerations, `${stage} was paid for`).toBe(10);
          expect(
            String(e.pixellab.params.edit_description).length,
            `${stage} records the edit asked for`,
          ).toBeGreaterThan(20);
          const img = image(key(id, stage, season));
          expect([img.width, img.height], stage).toEqual([base.width, base.height]);
          seen.add(Buffer.from(img.rgba).toString('base64'));
        }
        // Five different pictures: active, scaffold, damaged, ruin and winter.
        expect(seen.size).toBe(1 + EDITED.length);
      },
    );

    it.each(BUILDINGS)('%s: the ruin stands lower than the finished building', (id) => {
      const top = (k: string) => opaqueBox(image(k))!.minY;
      expect(top(key(id, 'ruin'))).toBeGreaterThan(top(key(id, 'active')));
    });

    it.each(BUILDINGS)('%s: materials shows the scaffold and abandoned shows the damaged building', (id) => {
      expect(entry(key(id, 'materials')).file).toBe(entry(key(id, 'under-construction')).file);
      expect(entry(key(id, 'abandoned')).file).toBe(entry(key(id, 'damaged')).file);
    });

    it.each(BUILDINGS)('%s winter: clearly more snow than summer', (id) => {
      const summer = snowShare(image(key(id, 'active')));
      const winter = snowShare(image(key(id, 'active', 'Winter')));
      expect(winter).toBeGreaterThanOrEqual(summer + 0.1);
    });
  });

  describe('a pegged-out site', () => {
    it.each(BUILDINGS)('%s: planned and cleared show the one shared stake site for its footprint size', (id) => {
      const planned = entry(key(id, 'planned'));
      expect(entry(key(id, 'cleared')).file).toBe(planned.file);
      expect(planned.file).toBe(`assets/buildings/stakes_${tilesAcross(id)}x${tilesAcross(id)}.png`);
      expect(planned.pixellab.chargedGenerations, 'part A already paid for the stake sites').toBe(0);
    });
  });

  describe('smoke', () => {
    it.each(SMOKE)('%s: every standing entry has a chimney point on the upper half of the drawing', (id) => {
      const keys = Object.keys(manifest.assets).filter((k) => {
        const [kind, type, stage] = k.split('/');
        return kind === 'building' && type === id && STANDING.includes(stage);
      });
      expect(keys.length).toBeGreaterThanOrEqual(STANDING.length + 1);
      for (const k of keys) {
        const c = entry(k).chimney;
        expect(c, `${k} chimney`).toBeDefined();
        const img = image(k);
        const [cx, cy] = c;
        let near = false;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const x = cx + dx,
              y = cy + dy;
            if (x >= 0 && y >= 0 && x < img.width && y < img.height && alpha(img, x, y) > 0) near = true;
          }
        expect(near, `${k} chimney on the drawing`).toBe(true);
        const box = opaqueBox(img)!;
        expect(cy, `${k} chimney high on the drawing`).toBeLessThan((box.minY + box.maxY) / 2);
      }
    });
  });

  it('a screenshot of the new buildings is in the devlog', () => {
    const file = join(REPO, 'docs', 'devlog', '10-buildings-b.png');
    expect(existsSync(file)).toBe(true);
    expect(decodePng(readFileSync(file)).width).toBeGreaterThanOrEqual(640);
  });
});
