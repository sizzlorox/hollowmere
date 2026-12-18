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
  const png = decodePng(readFileSync(join(ROOT, file))) as { width: number; height: number; data?: Uint8Array; pixels?: Uint8Array; rgba?: Uint8Array };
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
      });
    }
  }
});
