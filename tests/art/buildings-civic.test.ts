/**
 * Civic building art: school, chapel (gathering hall), burial ground, town
 * board and bridge (src/sim/civic.ts), every renderer stage plus winter.
 *
 * Like buildings-crafts-care-community.test.ts these read the REAL composed
 * manifest and PNGs. They fail when a civic building lacks an exact key for a
 * stage the renderer asks for, when a stage is not a PixelLab state of that
 * building's own object, when a winter entry carries no extra snow, when a
 * ruin stands as tall as the building, or when a drawing is off-palette or
 * does not fit its sim footprint.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO } from './manifest-fixture';
import { TILE_WIDTH, TILE_HEIGHT } from '../../src/renderer/iso';
import { STAGE_ORDER } from '../../src/renderer/game-id';
import { CIVIC_TYPES } from '../../src/sim/civic';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRAGMENT = 'buildings-civic.json';
/** The tavern (src/sim/tavern.ts) and the workplaces that supply it. */
const ALE_FRAGMENT = 'buildings-ale.json';
const ALE_BUILDINGS = ['malthouse', 'brewhouse', 'tavern'];
const read = readManifest(REPO);
const manifest: Json = read.manifest!;
const sources: Record<string, string> = read.sources as Record<string, string>;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));

const BUILDINGS: string[] = [...CIVIC_TYPES, ...ALE_BUILDINGS];
const STAGES = STAGE_ORDER.building.flat();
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
const hexAt = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((k) => img.rgba[i + k].toString(16).padStart(2, '0')).join('');

function opaqueBox(img: DecodedPng) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.rgba[(y * img.width + x) * 4 + 3] === 0) continue;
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

describe('civic building art: school, chapel, burial ground, town board, bridge, and the ale chain with its tavern', () => {
  it.each(BUILDINGS)('%s is a real building id in data/sim.json', (id) => {
    expect((sim.buildings as Json[]).map((b) => b.id)).toContain(id);
  });

  it.each(BUILDINGS)('%s has an exact manifest key for every renderer stage, plus active in winter', (id) => {
    const missing = [...STAGES.map((s) => key(id, s)), key(id, 'active', 'Winter')].filter((k) => !entry(k));
    expect(missing).toEqual([]);
  });

  it('registers every one of those keys in its own fragment', () => {
    const own = (k: string): string => (ALE_BUILDINGS.includes(k.split('/')[1]) ? ALE_FRAGMENT : FRAGMENT);
    expect(ALL_KEYS.filter((k) => sources[k] !== own(k))).toEqual([]);
  });

  it('every entry: real PixelLab id, one frame of the declared size covering the footprint', () => {
    for (const k of ALL_KEYS) {
      const e = entry(k);
      const [, id, stage, season] = k.split('/');
      expect(e.pixellab.id, k).toMatch(UUID);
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

  it.each(BUILDINGS)(
    '%s active: a high top-down PixelLab object in the shared style, wide enough for its footprint',
    (id) => {
      const e = entry(key(id, 'active'));
      expect(e.pixellab.tool).toBe('create_object_pro_flash');
      expect(e.pixellab.chargedGenerations).toBeGreaterThan(0);
      expect(e.pixellab.params.view).toBe('high top-down');
      expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
      const box = opaqueBox(image(key(id, 'active')))!;
      expect(box.maxX - box.minX + 1).toBeGreaterThanOrEqual(tilesAcross(id) * TILE_WIDTH * 0.6);
    },
  );

  it.each(BUILDINGS)(
    '%s: scaffold, damaged, ruin and winter are PixelLab states of its own object, all different pictures',
    (id) => {
      const active = entry(key(id, 'active'));
      const seen = new Set([Buffer.from(image(key(id, 'active')).rgba).toString('base64')]);
      const edited = [...STATES.map((s) => [s, 'Summer']), ['active', 'Winter']];
      for (const [stage, season] of edited) {
        const e = entry(key(id, stage, season));
        expect(e.pixellab.tool, stage).toBe('create_object_state');
        expect(e.pixellab.params.object_id, `${stage} is a state of ${id}'s object`).toBe(active.pixellab.id);
        expect(e.anchor, `${stage} stands on the active anchor`).toEqual(active.anchor);
        seen.add(Buffer.from(image(key(id, stage, season)).rgba).toString('base64'));
      }
      expect(seen.size).toBe(1 + edited.length);
    },
  );

  it.each(BUILDINGS)('%s: nothing floats above its footprint', (id) => {
    const anchor = entry(key(id, 'active')).anchor;
    const halfDiamond = (tilesAcross(id) * TILE_HEIGHT) / 2;
    for (const k of [...STATES.map((s) => key(id, s)), key(id, 'active', 'Winter')]) {
      expect(opaqueBox(image(k))!.maxY, k).toBeGreaterThanOrEqual(anchor[1] - halfDiamond);
    }
  });

  it.each(BUILDINGS.filter((id) => id !== 'burialGround'))(
    '%s: the ruin stands lower than the finished building',
    (id) => {
      const top = (k: string) => opaqueBox(image(k))!.minY;
      expect(top(key(id, 'ruin'))).toBeGreaterThan(top(key(id, 'active')));
    },
  );

  it.each(BUILDINGS)('%s winter: clearly more snow than summer', (id) => {
    expect(snowShare(image(key(id, 'active', 'Winter')))).toBeGreaterThanOrEqual(
      snowShare(image(key(id, 'active'))) + 0.1,
    );
  });

  it.each(BUILDINGS)('%s: planned and cleared show the shared stake site for its footprint size', (id) => {
    const planned = entry(key(id, 'planned'));
    expect(entry(key(id, 'cleared')).file).toBe(planned.file);
    expect(planned.file).toBe(`assets/buildings/stakes_${tilesAcross(id)}x${tilesAcross(id)}.png`);
  });
});
