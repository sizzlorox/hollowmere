/**
 * Damaged buildings in winter.
 *
 * On seed 42, 11 to 14 of the town's 15 buildings stand in the `damaged` stage
 * at every season-shot date (storms), so damaged/Summer art standing in for
 * winter put snowless roofs on the whole winter town (24-final.md, bug 4).
 * These read the REAL composed manifest and PNGs: each building the seed 42
 * town shows damaged must have its own damaged/Winter (and abandoned/Winter)
 * art, made from its own PixelLab object, with snow on it, standing on the
 * building's anchor.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO } from './manifest-fixture';
import { candidateKeys, resolveGameId } from '../../src/renderer/game-id';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const manifest: Json = readManifest(REPO).manifest!;
const SNOW = new Set(['#e6eae6', '#ece2cc', '#d4c4a8', '#a9bfc8']);

/** Every building type seen damaged in the seed 42 season shots (days 135-675). */
const TOWN = [
  'woodenHouse', 'mill', 'bakery', 'dairy', 'smithy', 'woodcutter',
  'potter', 'herbalist', 'tailor', 'tanner', 'bloomery', 'charcoalKiln',
];
/** Drawn from a blank canvas with the free pixel tools: no PixelLab object to
 *  make a state of, so its winter damage is a pixel-tool edit too. */
const WORKBENCH_ONLY = new Set(['charcoalKiln']);

const key = (id: string, stage: string, season = 'Summer') => `building/${id}/${stage}/${season}`;
const entry = (k: string): Json | undefined => manifest.assets[k];
function image(k: string): DecodedPng {
  return decodePng(readFileSync(join(REPO, entry(k)!.file as string)));
}
function snowShare(img: DecodedPng): number {
  let snow = 0, opaque = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] === 0) continue;
    opaque++;
    const hex = '#' + [0, 1, 2].map((c) => img.rgba[i + c].toString(16).padStart(2, '0')).join('');
    if (SNOW.has(hex)) snow++;
  }
  return snow / opaque;
}

describe('damaged buildings in winter', () => {
  it.each(TOWN)('%s: the renderer resolves damaged and abandoned in winter to their own winter art', (id) => {
    const has = (k: string) => entry(k) !== undefined;
    for (const stage of ['damaged', 'abandoned']) {
      const subject = { kind: 'building' as const, type: id, stage, season: 'Winter' };
      expect(resolveGameId(has, subject), `${id} ${stage}`).toBe(candidateKeys(subject)[0]);
    }
  });

  it.each(TOWN)('%s damaged/Winter: made from its own building, with clearly more snow than damaged/Summer', (id) => {
    const e = entry(key(id, 'damaged', 'Winter'))!;
    expect(e, id).toBeDefined();
    expect(e).toMatchObject({ category: 'building', stage: 'damaged', season: 'Winter' });
    const activeId = entry(key(id, 'active'))!.pixellab.id;
    if (WORKBENCH_ONLY.has(id)) {
      expect(e.pixellab.tool).toBe('pixelart_workbench');
      // an edit of its own damaged picture, itself an edit of the active one
      expect(e.pixellab.params.source).toBe(entry(key(id, 'damaged'))!.pixellab.id);
    } else {
      expect(e.pixellab.tool).toBe('create_object_state');
      expect(e.pixellab.params.object_id).toBe(activeId);
      expect(e.pixellab.chargedGenerations).toBeGreaterThan(0);
    }
    const summer = snowShare(image(key(id, 'damaged')));
    const winter = snowShare(image(key(id, 'damaged', 'Winter')));
    expect(winter).toBeGreaterThanOrEqual(summer + 0.1);
  });

  it.each(TOWN)('%s damaged/Winter stands on the active anchor and is a new picture', (id) => {
    const e = entry(key(id, 'damaged', 'Winter'))!;
    expect(e, id).toBeDefined();
    expect(e.anchor).toEqual(entry(key(id, 'active'))!.anchor);
    expect(e.file).not.toBe(entry(key(id, 'damaged'))!.file);
    expect(e.file).not.toBe(entry(key(id, 'active', 'Winter'))!.file);
    expect(entry(key(id, 'abandoned', 'Winter'))!.file).toBe(e.file);
  });
});
