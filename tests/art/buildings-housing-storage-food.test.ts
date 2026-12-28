/**
 * Building art, part A: housing, storage, wood and stone, and food buildings
 * (BRIEF "Starting building set"), every construction stage plus winter.
 *
 * Like world-slice.test.ts these read the REAL composed manifest and PNGs.
 * They fail when a listed building lacks an exact key for a stage the
 * renderer asks for (game-id.ts STAGE_ORDER), when a stage is not really a
 * state of that building's own PixelLab object, when a winter roof carries no
 * snow, when a ruin stands as tall as the building, when a house has no
 * chimney for hearth smoke, or when a drawing is off-palette or does not fit
 * its sim footprint.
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
const FRAGMENT = 'buildings-housing-storage-food.json'; // as readManifest names sources
const read = readManifest(REPO);
const manifest: Json = read.manifest!;
const sources: Record<string, string> = read.sources as Record<string, string>;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));

// BRIEF groups, by their data/sim.json ids ("cellar/barn" is `cellar`; "quarry/mine" is both).
const HOUSING = ['tent', 'woodenHouse', 'stoneHouse'];
const BUILDINGS = [
  ...HOUSING,
  'stockpileYard',
  'storehouse',
  'cellar',
  'woodcutter',
  'forester',
  'quarry',
  'mine',
  'orchard',
  'pasture',
  'hunterLodge',
  'fisherHut',
  'foragerHut',
  'mill',
  'bakery',
  'smokehouse',
];
const STAGES = STAGE_ORDER.building.flat();
/** Stages drawn as a state of the building's own object (not a bare site). */
const STATES = ['under-construction', 'damaged', 'ruin'];
/** Stages a hearth burns in (settlement.hearthBurning: standing housing). */
const HEARTH_STAGES = ['active', 'damaged', 'abandoned'];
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
/** Every key this step registers (the three slice actives live in world-slice.json). */
const OWN_KEYS = ALL_KEYS.filter((k) => sources[k] === FRAGMENT);

describe('building art A: housing, storage, wood/stone and food', () => {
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

  it('registers every key it adds in its own fragment, and only the slice actives elsewhere', () => {
    const elsewhere = ALL_KEYS.filter((k) => entry(k) && sources[k] !== FRAGMENT);
    expect(elsewhere.sort()).toEqual(['tent', 'woodenHouse', 'storehouse'].map((id) => key(id, 'active')).sort());
  });

  it('every own entry: real PixelLab id, one frame of the declared size, building metadata', () => {
    expect(OWN_KEYS.length).toBeGreaterThan(0);
    for (const k of OWN_KEYS) {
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

  it('every own entry draws only locked-palette colours', () => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const strays: string[] = [];
    for (const k of OWN_KEYS) {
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

  it('every active building and stake site stands on its front corner: anchor centred under the drawing, on its lowest row', () => {
    for (const k of OWN_KEYS.filter((k) => /\/(active|planned|cleared)\/Summer$/.test(k))) {
      const id = k.split('/')[1];
      const footW = tilesAcross(id) * TILE_WIDTH;
      const box = opaqueBox(image(k))!;
      expect(box, k).not.toBeNull();
      const [ax, ay] = entry(k).anchor;
      expect(Math.abs(ax - (box.minX + box.maxX) / 2), `${k} anchor x`).toBeLessThanOrEqual(footW / 8);
      expect(Math.abs(ay - box.maxY), `${k} anchor y`).toBeLessThanOrEqual(3);
    }
  });

  it('every state stands where its building stands: the active anchor, and nothing floats above it', () => {
    // A state is an edit of the same canvas: snow drifts, rubble and material
    // piles may reach below the house, but the house must not jump between
    // stages or seasons, and no state may hover above its footprint: its
    // lowest drawn row is inside the footprint diamond (half its height above
    // the front corner at most).
    for (const id of BUILDINGS) {
      const anchor = entry(key(id, 'active')).anchor;
      const halfDiamond = (tilesAcross(id) * TILE_HEIGHT) / 2;
      for (const k of [...STATES.map((s) => key(id, s)), key(id, 'active', 'Winter'), key(id, 'active', 'Autumn')]) {
        if (!entry(k)) continue;
        expect(entry(k).anchor, k).toEqual(anchor);
        expect(opaqueBox(image(k))!.maxY, `${k} stands on its footprint`).toBeGreaterThanOrEqual(
          anchor[1] - halfDiamond,
        );
      }
    }
  });

  describe('the finished building', () => {
    it.each(BUILDINGS)('%s active: a high top-down object in the shared style, wide enough for its footprint', (id) => {
      const e = entry(key(id, 'active'));
      expect(['create_map_object', 'create_object_pro_flash']).toContain(e.pixellab.tool);
      expect(e.pixellab.params.view).toBe('high top-down');
      expect(e.pixellab.params.style_image).toBe(manifest.style.reference.file);
      const box = opaqueBox(image(key(id, 'active')))!;
      expect(box.maxX - box.minX + 1).toBeGreaterThanOrEqual(tilesAcross(id) * TILE_WIDTH * 0.6);
    });

    it('every 2x2 building is drawn wider than every 1x1 building', () => {
      const width = (id: string) => {
        const b = opaqueBox(image(key(id, 'active')))!;
        return b.maxX - b.minX + 1;
      };
      const big = BUILDINGS.filter((id) => tilesAcross(id) === 2).map(width);
      const small = BUILDINGS.filter((id) => tilesAcross(id) === 1).map(width);
      expect(big.length).toBeGreaterThan(0);
      expect(Math.min(...big)).toBeGreaterThan(Math.max(...small));
    });
  });

  describe('construction, damage and ruin are states of the same building', () => {
    it.each(BUILDINGS)(
      '%s: scaffold, damaged and ruin are create_object_state edits of its own active object',
      (id) => {
        const active = entry(key(id, 'active'));
        const base = image(key(id, 'active'));
        const seen = new Set([Buffer.from(base.rgba).toString('base64')]);
        for (const stage of STATES) {
          const e = entry(key(id, stage));
          expect(e.pixellab.tool, stage).toBe('create_object_state');
          expect(e.pixellab.params.object_id, `${stage} edits ${id}'s active object`).toBe(active.pixellab.id);
          const img = image(key(id, stage));
          expect([img.width, img.height], stage).toEqual([base.width, base.height]);
          seen.add(Buffer.from(img.rgba).toString('base64'));
        }
        // Four different pictures: active, scaffold, damaged and ruin.
        expect(seen.size).toBe(1 + STATES.length);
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
  });

  describe('a pegged-out site', () => {
    it.each(BUILDINGS)('%s: planned and cleared show the stake site for its footprint size', (id) => {
      const planned = entry(key(id, 'planned'));
      expect(entry(key(id, 'cleared')).file).toBe(planned.file);
      expect(planned.pixellab.tool).toBe('create_object_pro_flash');
      expect(planned.pixellab.params.view).toBe('high top-down');
      expect(planned.pixellab.params.style_image).toBe(manifest.style.reference.file);
      const box = opaqueBox(image(key(id, 'planned')))!;
      const footW = tilesAcross(id) * TILE_WIDTH;
      expect(box.maxX - box.minX + 1).toBeGreaterThanOrEqual(footW * 0.6);
      expect(box.maxX - box.minX + 1).toBeLessThanOrEqual(footW);
    });

    it('one stake site per footprint size, the 2x2 one wider than the 1x1 one', () => {
      const bySize = new Map<number, Set<string>>();
      for (const id of BUILDINGS) {
        const n = tilesAcross(id);
        if (!bySize.has(n)) bySize.set(n, new Set());
        bySize.get(n)!.add(entry(key(id, 'planned')).file);
      }
      expect([...bySize.values()].map((s) => s.size)).toEqual([...bySize.keys()].map(() => 1));
      const w = (n: number) => {
        const id = BUILDINGS.find((b) => tilesAcross(b) === n)!;
        const b = opaqueBox(image(key(id, 'planned')))!;
        return b.maxX - b.minX;
      };
      expect(w(2)).toBeGreaterThan(w(1));
    });
  });

  describe('seasons', () => {
    it.each(BUILDINGS)('%s winter: a state of its active object with clearly more snow on it', (id) => {
      const e = entry(key(id, 'active', 'Winter'));
      expect(e.pixellab.tool).toBe('create_object_state');
      expect(e.pixellab.params.object_id).toBe(entry(key(id, 'active')).pixellab.id);
      const summer = snowShare(image(key(id, 'active')));
      const winter = snowShare(image(key(id, 'active', 'Winter')));
      expect(winter).toBeGreaterThanOrEqual(summer + 0.1);
    });

    it('autumn entries, where present, are states of the active object and differ from summer', () => {
      for (const id of BUILDINGS) {
        const k = key(id, 'active', 'Autumn');
        if (!entry(k)) continue;
        expect(entry(k).pixellab.params.object_id, k).toBe(entry(key(id, 'active')).pixellab.id);
        expect(Buffer.from(image(k).rgba).equals(Buffer.from(image(key(id, 'active')).rgba)), k).toBe(false);
      }
      expect(entry(key('orchard', 'active', 'Autumn')), 'the orchard reads differently in autumn').toBeDefined();
    });
  });

  describe('hearth smoke', () => {
    it.each(HOUSING)('%s: every standing entry has a chimney point on the drawing', (id) => {
      const keys = Object.keys(manifest.assets).filter((k) => {
        const [kind, type, stage] = k.split('/');
        return kind === 'building' && type === id && HEARTH_STAGES.includes(stage);
      });
      expect(keys.length).toBeGreaterThanOrEqual(HEARTH_STAGES.length + 1);
      for (const k of keys) {
        const c = entry(k).chimney;
        expect(c, `${k} chimney`).toBeDefined();
        const img = image(k);
        const [cx, cy] = c;
        expect(cx >= 0 && cy >= 0 && cx < img.width && cy < img.height, `${k} chimney inside the frame`).toBe(true);
        // On (or touching) a drawn pixel, in the upper half of the drawing: smoke leaves the roof, not the air.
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

  it('a screenshot of a built-up area is in the devlog', () => {
    const file = join(REPO, 'docs', 'devlog', '09-buildings-a.png');
    expect(existsSync(file)).toBe(true);
    const img = decodePng(readFileSync(file));
    expect(img.width).toBeGreaterThanOrEqual(640);
  });
});
