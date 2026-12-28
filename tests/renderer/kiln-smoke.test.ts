/**
 * Kiln smoke moves: the plume PixelLab painted into the bloomery and the
 * charcoal kiln is not drawn, and live puffs rise from the vent instead.
 * Real manifest and art.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as PIXI from 'pixi.js';
import { withoutTopRows, type ArtManifest, type AssetEntry } from '../../src/renderer/art.js';
import { chimneyEmitters } from '../../src/renderer/systems/effects.js';
import { smokeTint } from '../../src/renderer/systems/smoke-field.js';
import { BUILDING_ENTITY_ID_OFFSET, type SimRenderState } from '../../src/renderer/sim-feed.js';
import type { DrawCommand } from '../../src/renderer/frame.js';
import { decodePng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';

const REPO = join(__dirname, '..', '..');
const assets = readManifest(REPO).manifest!.assets as unknown as Record<string, AssetEntry>;
const art = { entry: (k: string) => assets[k] ?? null } as unknown as ArtManifest;
const KILNS = ['bloomery', 'charcoalKiln'];

/** A warm summer noon with nobody home: no hearth is in. */
function emittersOf(typeId: string, stage: string, texture = `building/${typeId}/${stage}/Summer`) {
  const state = {
    buildings: [{ id: 7, typeId, x: 5, y: 5, stage, footprint: [{ dx: 0, dy: 0 }], hearth: false, burning: false }],
    villagers: [],
    climate: { sunrise: 360, sunset: 1080, temperature: 25, precipitation: 0, snowCover: 0 },
  } as unknown as SimRenderState;
  const cmd = {
    entityKind: 'building',
    id: BUILDING_ENTITY_ID_OFFSET,
    x: 100,
    y: 100,
    anchor: [0, 0],
    texture,
    placeholder: `building/${typeId}`,
  } as unknown as DrawCommand;
  return chimneyEmitters(state, [cmd], 1, art);
}

describe('kiln smoke', () => {
  it.each(KILNS)('%s: a working one smokes from its vent, just under the hidden rows', (id) => {
    const { chimney, paintedSmokeRows } = assets[`building/${id}/active/Summer`];
    expect(emittersOf(id, 'active')).toEqual([{ key: 'chimney:7', x: 100 + chimney![0], y: 100 + chimney![1] }]);
    expect(chimney![1] - paintedSmokeRows!).toBeGreaterThanOrEqual(0);
    expect(chimney![1] - paintedSmokeRows!).toBeLessThan(6);
  });

  it.each(KILNS)('%s: a damaged one is cold, and an empty house still does not smoke', (id) => {
    expect(emittersOf(id, 'damaged')).toEqual([]);
    expect(emittersOf('woodenHouse', 'active')).toEqual([]);
  });

  it.each(KILNS.flatMap((id) => ['Summer', 'Winter'].map((s) => `building/${id}/active/${s}`)))(
    '%s: the hidden rows hold the plume, not the building',
    (key) => {
      const { file, paintedSmokeRows: rows } = assets[key];
      const img = decodePng(readFileSync(join(REPO, file)));
      const width = (y: number) => {
        const xs = Array.from({ length: img.width }, (_, x) => x).filter(
          (x) => img.rgba[(y * img.width + x) * 4 + 3] > 0,
        );
        return xs.length === 0 ? 0 : xs[xs.length - 1] - xs[0] + 1;
      };
      // The building starts right below: the last hidden row is a wisp, and the drawing widens.
      expect(rows).toBeGreaterThan(0);
      expect(width(rows! - 1)).toBeLessThan(width(rows! + 1));
      expect(width(rows! - 1)).toBeLessThan(width(img.height / 2) / 4);
    },
  );

  it('hiding rows keeps the picture its size, so positions measured on it still hold', () => {
    const whole = new PIXI.Texture({ source: new PIXI.TextureSource({ width: 64, height: 64 }) });
    const cut = withoutTopRows(whole, 12);
    expect([cut.width, cut.height]).toEqual([64, 64]);
    expect([cut.frame.y, cut.frame.height, cut.trim!.y]).toEqual([12, 52, 12]);
    expect(withoutTopRows(whole, 0)).toBe(whole);
  });
});

describe('smoke over snow', () => {
  it('is darker than the snow, and keeps its own pale colours on bare ground', () => {
    expect(smokeTint(0)).toBe(0xffffff);
    expect((smokeTint(1) >> 8) & 0xff).toBeLessThan(0xa0);
  });
});
