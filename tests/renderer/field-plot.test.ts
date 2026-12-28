/**
 * Seen in app-day495-work-running (seed 42, Y2 M5): the grain stood half a
 * tile in front of its field, on the grass, and the fenced plot read as bare
 * soil. Every building, the field plot (building/field) included, stands with
 * its manifest foot (the front corner of its drawing) on the tile centre, so
 * the plot's fenced ground diamond is centred half a tile up; the crop
 * (crop/<crop>/<stage>, anchored on its own diamond's centre) was drawn on
 * the tile centre.
 *
 * Here, with the real manifest and the real PNGs: on the same tile, the crop
 * diamond's centre lands on the plot drawing's ground-diamond centre, as
 * measured from the plot PNG (the widest opaque rows are its side corners).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { computeVisibleFrame, type FrameOptions, type PlaceEntity } from '../../src/renderer/frame.js';
import { spritePlacement } from '../../src/renderer/camera.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { pickTerrain, worldGroundGrid } from '../../src/renderer/terrain-tiles.js';
import { init, fastForward } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Building } from '../../src/sim/building.js';

import { SEASONS } from '../../src/renderer/frame-types.js';

/** Render-state season index of summer. */
const SUMMER_INDEX = SEASONS.indexOf('Summer');
/** First day of the second summer: a year and a spring in. */
const SUMMER_START = 360 + 90;
import type { AssetEntry } from '../../src/renderer/art.js';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { decodePng } from '../../scripts/png-pixels.js';

const ROOT = join(__dirname, '..', '..');
const fragDir = join(ROOT, 'assets', 'manifest.d');
const root: unknown = JSON.parse(readFileSync(join(ROOT, 'assets', 'manifest.json'), 'utf8'));
const fragments = readdirSync(fragDir)
  .filter((f) => f.endsWith('.json'))
  .map((name) => ({ name, data: JSON.parse(readFileSync(join(fragDir, name), 'utf8')) as unknown }));
const assets = (composeManifest(root, fragments).manifest as { assets: Record<string, AssetEntry> }).assets;
const art = { entry: (k: string): AssetEntry | null => assets[k] ?? null };

/** Ground-diamond centre of a flat plot drawing, from its pixels: x midway
 *  between the leftmost and rightmost opaque columns, y the lowest row that
 *  reaches both (the side corners' post feet). */
function plotGroundCentre(file: string): [number, number] {
  const png = decodePng(readFileSync(join(ROOT, file))) as {
    width: number;
    height: number;
    data?: Uint8Array;
    pixels?: Uint8Array;
    rgba?: Uint8Array;
  };
  const data = (png.data ?? png.pixels ?? png.rgba)!;
  const span: Array<[number, number] | null> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (let y = 0; y < png.height; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < png.width; x++) {
      if (data[(y * png.width + x) * 4 + 3] === 0) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    span.push(lo < 0 ? null : [lo, hi]);
    if (lo >= 0) {
      minX = Math.min(minX, lo);
      maxX = Math.max(maxX, hi);
    }
  }
  let sideY = -1;
  span.forEach((s, y) => {
    if (s && s[0] === minX && s[1] === maxX) sideY = y;
  });
  return [(minX + maxX) / 2, sideY];
}

describe('a field draws its crop inside its fenced plot', () => {
  const world = generateWorld(42);
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);
  const base = { tx: cx, ty: cy, season: 'Summer', direction: 0, action: '' } as const;

  for (const stage of ['sown', 'sprouting', 'growing', 'ripe'] as const) {
    for (const zoom of [1, 2, 3]) {
      it(`crop/grain/${stage} is centred on the building/field plot's ground diamond (zoom ${zoom})`, () => {
        const plot: PlaceEntity = { ...base, id: 1, kind: 'building', buildingType: 'field', stage: 'active' };
        const crop: PlaceEntity = { ...base, id: 2, kind: 'field', crop: 'grain', stage };
        const opts: FrameOptions = {
          cameraX: cx,
          cameraY: cy,
          zoom,
          world,
          entities: [plot, crop],
          seasonIndex: 1,
          artReady: true,
          art,
          screenW: 960,
          screenH: 640,
          selected: null,
          renderTime: 0,
        };
        const cmds = computeVisibleFrame(opts).commands.filter((c) => c.kind === 'entity');
        const plotCmd = cmds.find((c) => c.entityKind === 'building')!;
        const cropCmd = cmds.find((c) => c.entityKind === 'field')!;
        expect(plotCmd.texture).toBe('building/field/active/Summer');
        expect(cropCmd.texture).toBe(`crop/grain/${stage}`);

        const plotEntry = assets[plotCmd.texture];
        const [px, py] = plotGroundCentre(plotEntry.file);
        const pp = spritePlacement(plotCmd.x, plotCmd.y, plotCmd.anchor, zoom);
        const plotCentre = [pp.x + px * zoom, pp.y + py * zoom];

        // The crop's manifest anchor is its own diamond's centre (crops-fire-smoke.json).
        const cropAnchor = assets[cropCmd.texture].anchor;
        const cp = spritePlacement(cropCmd.x, cropCmd.y, cropCmd.anchor, zoom);
        const cropCentre = [cp.x + cropAnchor[0] * zoom, cp.y + cropAnchor[1] * zoom];

        expect(cropCentre).toEqual(plotCentre);
        // Drawn under the fence posts, so the plot's front posts stand in the crop.
        expect(cropCmd.zIndex).toBeLessThan(plotCmd.zIndex);

        // And the fence stands on the field's own tile: the plot's ground
        // diamond is centred on the floor tile's diamond (whose manifest
        // anchor is its centre), so the field soil drawn on that tile lies
        // inside the fence, not half a tile in front of it.
        const floor = computeVisibleFrame(opts).commands.find(
          (c) => c.kind !== 'entity' && c.tx === cx && c.ty === cy && /^terrain/.test(c.texture),
        )!;
        expect(floor, 'floor tile under the field').toBeDefined();
        const fp = spritePlacement(floor.x, floor.y, floor.anchor, zoom);
        const floorAnchor = assets[floor.texture].anchor;
        expect(plotCentre).toEqual([fp.x + floorAnchor[0] * zoom, fp.y + floorAnchor[1] * zoom]);
      });
    }
  }
});

const PLOT = 'building/field/active/Summer';

describe('every stage of a field plot lies on its own tile', () => {
  const world = generateWorld(42);
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);
  // Every field drawing but the generic site stakes (planned, cleared), which
  // mark a tile's corners rather than draw a fenced diamond.
  const plots = Object.keys(assets).filter((k) => k.startsWith('building/field/') && !/stakes/.test(assets[k].file));

  // A broken fence (damaged; abandoned is its alias) has fallen posts that
  // throw off the widest-row measurement; it is the same 64x64 plot frame on
  // the same foot, so it lies exactly where the intact plot does.
  const broken = plots.filter((k) => /field_damaged/.test(assets[k].file));
  const intact = plots.filter((k) => !broken.includes(k));

  it('covers the field drawings', () => {
    expect(intact.length).toBeGreaterThanOrEqual(4);
    expect(broken.length).toBeGreaterThanOrEqual(1);
  });

  for (const key of broken) {
    it(`${key}: drawn on the intact plot's frame and foot`, () => {
      expect(assets[key].frameData).toEqual(assets[PLOT].frameData);
      expect(assets[key].anchor).toEqual(assets[PLOT].anchor);
    });
  }

  for (const key of intact) {
    it(`${key}: the fenced diamond's centre lands within a pixel of the floor tile's centre`, () => {
      const [, , stage, season] = key.split('/');
      const plot: PlaceEntity = {
        tx: cx,
        ty: cy,
        season,
        direction: 0,
        action: '',
        id: 1,
        kind: 'building',
        buildingType: 'field',
        stage,
      } as PlaceEntity;
      const opts: FrameOptions = {
        cameraX: cx,
        cameraY: cy,
        zoom: 1,
        world,
        entities: [plot],
        seasonIndex: season === 'Winter' ? 3 : 1,
        artReady: true,
        art,
        screenW: 960,
        screenH: 640,
        selected: null,
        renderTime: 0,
      };
      const cmds = computeVisibleFrame(opts).commands;
      const cmd = cmds.find((c) => c.kind === 'entity')!;
      expect(cmd.texture).toBe(key);
      const [px, py] = plotGroundCentre(assets[key].file);
      const pp = spritePlacement(cmd.x, cmd.y, cmd.anchor, 1);
      const floor = cmds.find((c) => c.kind !== 'entity' && c.tx === cx && c.ty === cy && /^terrain/.test(c.texture))!;
      const fp = spritePlacement(floor.x, floor.y, floor.anchor, 1);
      const fa = assets[floor.texture].anchor;
      expect(Math.abs(pp.x + px - (fp.x + fa[0]))).toBeLessThanOrEqual(1);
      expect(Math.abs(pp.y + py - (fp.y + fa[1]))).toBeLessThanOrEqual(1);
    });
  }
});

/**
 * The live town in summer (the app-day495-work date, and a second town with a
 * storm-damaged plot): every field plot the sim lays is a field with its
 * crop up, every field has its plot, and no tree stands on field ground (the
 * town fells them daily, sim/valley.ts).
 *
 * The storm is struck two hours before (the `damageBuilding` effect a storm
 * applies), after the midnight at which the council may order repairs: seed 3 first has a damaged plot in summer on its own in Y3, and
 * simulating to day 860 for it took a tenth of test-fast's 600 s.
 */
describe('the live town farms every field plot it lays, tree-free', () => {
  for (const [seed, day, storm] of [
    [42, 495, false],
    [3, 510, true],
  ] as const) {
    it(`seed ${seed}, day ${day}${storm ? ', a plot storm-damaged' : ''}: no orphaned plot, no bare summer field, no tree on a field tile`, () => {
      init(seed);
      // A plot laid out once summer has begun waits for the spring sowing.
      fastForward(SUMMER_START * TICKS_PER_DAY);
      const laidBySummer = new Set(
        ww
          .settlement!.getBuildingSites()
          .filter((b) => b.typeId === 'field')
          .map((b) => `${b.x},${b.y}`),
      );
      expect(laidBySummer.size).toBeGreaterThan(0);
      if (storm) {
        fastForward(day * TICKS_PER_DAY + 8 * 60);
        const plot = [...ww.settlement!.agentView().world.query(Building)]
          .map(([, b]) => b)
          .find((b) => b.typeId === 'field')!;
        for (let i = 0; i < 2; i++) plot.applyDisasterEffect('damageBuilding', 1);
      }
      fastForward(day * TICKS_PER_DAY + 10 * 60);
      const s = renderState();
      expect(s.season, 'a summer date').toBe(SUMMER_INDEX);
      const plots = s.buildings.filter((b) => b.typeId === 'field');
      expect(plots.length).toBeGreaterThan(0);
      expect(
        plots.some((b) => b.stage === 'damaged'),
        'a plot still damaged',
      ).toBe(storm);
      // One field per plot, each on its plot's tiles.
      expect(s.fields.length).toBe(plots.length);
      const plotTiles = new Set(plots.flatMap((b) => b.footprint.map((f) => `${b.x + f.dx},${b.y + f.dy}`)));
      const fieldTiles = s.fields.flatMap((f) => f.tiles.map((t) => `${t.x},${t.y}`));
      expect(new Set(fieldTiles)).toEqual(plotTiles);
      for (const f of s.fields) {
        expect(f.tiles.length, `field ${f.index} has ground`).toBeGreaterThan(0);
        const sownInTime = f.tiles.some((t) => laidBySummer.has(`${t.x},${t.y}`));
        expect(f.fallow, `field ${f.index} is sown`).toBe(!sownInTime);
        expect(sownInTime ? ['sprouting', 'growing', 'ripe'] : ['fallow']).toContain(f.stage);
      }
      const stages = ww.ecology!.getState().treeStage;
      const width = ww.currentWorld!.width;
      const treed = s.fields.flatMap((f) => f.tiles).filter((t) => stages[t.y * width + t.x] >= 0);
      expect(treed, 'trees standing on field tiles').toEqual([]);
      // Nor a road: the floor under a field draws a road piece before any
      // soil (terrain-tiles.ts pickTerrain), so a road laid onto the plot
      // hid its soil and drew the crop on a cart track.
      const roads = new Set(ww.settlement!.getRoadTiles());
      expect(
        fieldTiles.filter((t) => roads.has(t)),
        'roads on field tiles',
      ).toEqual([]);
    }, 120_000);
  }
});

/**
 * Seen at zoom 3 on app-day495-work (seed 42, Y2 M5): every one-tile field
 * stood in a three-by-three blob of furrowed soil. Field soil outranks grass
 * at a shared tile corner (terrain-tiles.ts corner rule), so each of the
 * field's eight neighbours drew a grass-tilled transition: bare soil outside
 * the fence with nothing growing on it. A fenced field's soil ends at its
 * fence: the field tile draws its soil whole, its neighbours none.
 */
describe('field soil stays inside its fenced plot', () => {
  const world = generateWorld(42);
  const has = (k: string): boolean => k in assets;
  // A dry, flat stretch of the seed-42 map near its centre.
  const at = (() => {
    for (let r = 0; r < 40; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const tx = Math.floor(world.width / 2) + dx;
          const ty = Math.floor(world.height / 2) + dy;
          let ok = true;
          for (let y = -2; y <= 2 && ok; y++)
            for (let x = -2; x <= 2 && ok; x++) ok = world.getTile(tx + x, ty + y)?.terrain === 'grass';
          if (ok) return { tx, ty };
        }
      }
    }
    throw new Error('no grass stretch');
  })();

  for (const [stage, ground] of [
    ['fallow', 'tilled'],
    ['growing', 'planted'],
  ] as const) {
    it(`a lone ${stage} field draws ${ground} soil on its tile and none on its neighbours`, () => {
      const field: PlaceEntity = {
        tx: at.tx,
        ty: at.ty,
        season: 'Summer',
        direction: 0,
        action: '',
        id: 1,
        kind: 'field',
        crop: stage === 'fallow' ? undefined : 'grain',
        stage,
      };
      const g = worldGroundGrid(world, { season: 'Summer', snowCover: 0, entities: [field], roads: new Set() });
      expect(pickTerrain(g, at.tx, at.ty, 'Summer', has)?.key).toBe(`terrain/${ground}/Summer`);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const key = pickTerrain(g, at.tx + dx, at.ty + dy, 'Summer', has)?.key;
          expect(key, `neighbour ${dx},${dy}`).toBe('terrain/grass/Summer');
        }
      }
    });
  }

  it('two touching fields still join: a sown field beside a fallow one keeps the planted-tilled edge', () => {
    const fallow: PlaceEntity = {
      tx: at.tx,
      ty: at.ty,
      season: 'Summer',
      direction: 0,
      action: '',
      id: 1,
      kind: 'field',
      stage: 'fallow',
    };
    const sown: PlaceEntity = { ...fallow, id: 2, tx: at.tx + 1, crop: 'grain', stage: 'growing' };
    const g = worldGroundGrid(world, { season: 'Summer', snowCover: 0, entities: [fallow, sown], roads: new Set() });
    expect(pickTerrain(g, at.tx, at.ty, 'Summer', has)?.key).toMatch(/^terrain-edge\/planted-tilled\/Summer\//);
    expect(pickTerrain(g, at.tx + 1, at.ty, 'Summer', has)?.key).toBe('terrain/planted/Summer');
  });
});
