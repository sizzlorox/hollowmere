/**
 * Crop, fire and smoke art, registered in assets/manifest.d/crops-fire-smoke.json.
 *
 * Crops: every crop data/sim.json grows (agriculture.growingDegreeDaysToMature)
 * x every growth stage the renderer is fed (render-state CROP_STAGES), plus
 * crop/fallow for a field with nothing in it. The sim models no separate
 * harvested-stubble or frost-damaged state: a harvest resets growth to 0 (the
 * field draws as sown again) and a frost kill clears the crop (fallow), so
 * fallow is drawn as old stubble and weeds and no other key is invented.
 *
 * Effects: effect/fire (a looping flame on one burning tile) and effect/smoke
 * (one chimney puff, born to gone), drawn by src/renderer/systems/effects.ts.
 *
 * Reads the REAL fragment and PNGs: fails if a key is missing or invented, an
 * image is off-palette or the wrong size, a crop does not stand on its tile,
 * the stages do not grow, or an effect does not animate.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REPO, validate } from './manifest-fixture';
import { CROP_STAGES } from '../../src/worker/render-state';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fragment: Json = JSON.parse(
  readFileSync(join(REPO, 'assets', 'manifest.d', 'crops-fire-smoke.json'), 'utf8'),
).assets;
const manifest: Json = readManifest(REPO).manifest!;
const palette: string[] = JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors;
const sim: Json = JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'));
const CROPS: string[] = Object.keys(sim.agriculture.growingDegreeDaysToMature);

const cropKey = (crop: string, stage: string) => `crop/${crop}/${stage}`;
const CROP_CASES = CROPS.flatMap((crop) => CROP_STAGES.map((stage) => ({ crop, stage, k: cropKey(crop, stage) })));
const FIELD_KEYS = [...CROP_CASES.map((c) => c.k), 'crop/fallow'];
const EFFECT_KEYS = ['effect/fire', 'effect/smoke'];

const entry = (k: string): Json => manifest.assets[k];
const cache = new Map<string, DecodedPng>();
function image(k: string): DecodedPng {
  const file = entry(k).file;
  if (!cache.has(file)) cache.set(file, decodePng(readFileSync(join(REPO, file))));
  return cache.get(file)!;
}
const alpha = (img: DecodedPng, x: number, y: number) => img.rgba[(y * img.width + x) * 4 + 3];
const hexAt = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((c) => img.rgba[i + c].toString(16).padStart(2, '0')).join('');

/** Opaque pixels of one frame (column `f` of a one-row sheet). */
function opaque(img: DecodedPng, fw = img.width, f = 0): Array<{ x: number; y: number; hex: string }> {
  const out: Array<{ x: number; y: number; hex: string }> = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < fw; x++) {
      const sx = f * fw + x;
      if (alpha(img, sx, y) === 0) continue;
      out.push({ x, y, hex: hexAt(img, (y * img.width + sx) * 4) });
    }
  }
  return out;
}
/** The lowest pixel of every 8-connected opaque blob of a single-frame image. */
function plantFeet(img: DecodedPng): Array<{ x: number; y: number }> {
  const seen = new Uint8Array(img.width * img.height);
  const feet: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || alpha(img, i % img.width, Math.floor(i / img.width)) === 0) continue;
    let foot = { x: i % img.width, y: Math.floor(i / img.width) };
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % img.width,
        y = Math.floor(j / img.width);
      if (y > foot.y) foot = { x, y };
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
          const n = ny * img.width + nx;
          if (!seen[n] && alpha(img, nx, ny) > 0) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    feet.push(foot);
  }
  return feet;
}
const share = (px: Array<{ hex: string }>, colours: string[]) =>
  px.filter((p) => colours.includes(p.hex)).length / px.length;
function frameBytes(img: DecodedPng, fw: number, f: number): string {
  return opaque(img, fw, f)
    .map((p) => `${p.x},${p.y},${p.hex}`)
    .join(';');
}

// Locked-palette colour groups (assets/style/palette.json).
const GREENS = ['#2f3f2a', '#445a37', '#5c7444', '#7a8f55', '#9aa86c'];
const RIPE_GRAIN = ['#b8862f', '#c79f6e', '#d4c4a8', '#8a5c3c'];
const PRODUCE = ['#7d2f26', '#a3562a'];
const FIRE = ['#7d2f26', '#a3562a', '#b8862f', '#d4c4a8', '#ece2cc'];
const SMOKE = ['#5a6066', '#7e8486', '#a4a8a6', '#d4c4a8', '#e6eae6'];

describe('crop, fire and smoke art', () => {
  it('passes npm run validate-art with every crop and effect key in it', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it('the fragment registers exactly every crop x stage, crop/fallow and the two effects, nothing invented', () => {
    expect(CROPS.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(fragment).sort()).toEqual([...FIELD_KEYS, ...EFFECT_KEYS].sort());
  });

  it('every key has its own image file', () => {
    const keys = [...FIELD_KEYS, ...EFFECT_KEYS];
    expect(new Set(keys.map((k) => entry(k).file)).size).toBe(keys.length);
  });

  it.each([...FIELD_KEYS, ...EFFECT_KEYS])('%s draws only locked-palette colours, fully opaque or fully clear', (k) => {
    const allowed = new Set(palette.map((h) => h.toLowerCase()));
    const img = image(k);
    const strays = new Set<string>();
    let partial = 0;
    for (let i = 0; i < img.rgba.length; i += 4) {
      const a = img.rgba[i + 3];
      if (a === 0) continue;
      if (a !== 255) partial++;
      if (!allowed.has(hexAt(img, i))) strays.add(hexAt(img, i));
    }
    expect([...strays].slice(0, 5)).toEqual([]);
    expect(partial).toBe(0);
  });

  it.each(FIELD_KEYS)('%s is drawn with the free pixel tools, provenance recorded', (k) => {
    const p = entry(k).pixellab;
    expect(p.tool).toBe('pixelart_workbench');
    expect(p.id).toMatch(UUID);
    expect(p.chargedGenerations).toBe(0);
    expect(typeof p.params.recipe).toBe('string');
  });
});

describe('crops stand on their field tile and grow', () => {
  it.each(FIELD_KEYS)(
    '%s: one 64x48 frame anchored on the tile centre, every plant foot inside the tile diamond',
    (k) => {
      const e = entry(k);
      expect(e.file).toMatch(/^assets\/crops\/[a-z0-9_]+\.png$/);
      expect(e.frameData).toMatchObject({ frameWidth: 64, frameHeight: 48, frameCount: 1, directions: 1, seasons: 1 });
      const img = image(k);
      expect([img.width, img.height]).toEqual([64, 48]);
      // Foot pivot = tile centre: the 64x32 diamond's centre, 16 px of headroom above it.
      expect(e.anchor).toEqual([32, 32]);
      const px = opaque(img);
      expect(px.length).toBeGreaterThan(0);
      // Each plant (8-connected blob) stands on the tile: its lowest pixel lies
      // inside the diamond, give or take one pixel.
      for (const foot of plantFeet(img)) {
        const d = Math.abs(foot.x + 0.5 - 32) / 32 + Math.abs(foot.y + 0.5 - 32) / 16;
        expect(d, `${k} plant foot at ${foot.x},${foot.y}`).toBeLessThanOrEqual(1 + 1 / 16);
      }
    },
  );

  it.each(CROPS)('%s: each stage stands taller than the one before (sown flat, ripe tallest)', (crop) => {
    // Tallest single plant: the longest unbroken vertical run of opaque pixels.
    const plantHeight = (s: string) => {
      const img = image(cropKey(crop, s));
      let best = 0;
      for (let x = 0; x < img.width; x++) {
        let run = 0;
        for (let y = 0; y < img.height; y++) {
          run = alpha(img, x, y) > 0 ? run + 1 : 0;
          best = Math.max(best, run);
        }
      }
      return best;
    };
    const tall = CROP_STAGES.map(plantHeight);
    for (let i = 1; i < tall.length; i++)
      expect(tall[i], `${CROP_STAGES[i]} vs ${CROP_STAGES[i - 1]}: ${tall}`).toBeGreaterThanOrEqual(tall[i - 1]);
    expect(tall[tall.length - 1], `ripe vs sown: ${tall}`).toBeGreaterThan(tall[0] + 2);
  });

  it.each(CROPS)('%s: sown shows no green; sprouting and growing are green shoots', (crop) => {
    expect(share(opaque(image(cropKey(crop, 'sown'))), GREENS)).toBe(0);
    expect(share(opaque(image(cropKey(crop, 'sprouting'))), GREENS)).toBeGreaterThan(0.9);
    expect(share(opaque(image(cropKey(crop, 'growing'))), GREENS)).toBeGreaterThan(0.9);
  });

  it.each(CROPS)('%s: growing covers more of the tile than sprouting', (crop) => {
    expect(opaque(image(cropKey(crop, 'growing'))).length).toBeGreaterThan(
      opaque(image(cropKey(crop, 'sprouting'))).length * 1.3,
    );
  });

  it('ripe grain is golden, not green', () => {
    const px = opaque(image(cropKey('grain', 'ripe')));
    expect(share(px, RIPE_GRAIN)).toBeGreaterThan(0.8);
    expect(share(px, GREENS)).toBe(0);
  });

  it('ripe vegetables show produce among their leaves', () => {
    const px = opaque(image(cropKey('vegetables', 'ripe')));
    expect(share(px, PRODUCE)).toBeGreaterThan(0.03);
    expect(share(px, GREENS)).toBeGreaterThan(0.4);
  });

  it('each crop draws its own stage: grain and vegetables never share a picture', () => {
    for (const s of CROP_STAGES)
      expect(frameBytes(image(cropKey('grain', s)), 64, 0)).not.toBe(
        frameBytes(image(cropKey('vegetables', s)), 64, 0),
      );
  });

  it('a fallow field is sparse old stubble and weeds, far emptier than a growing crop', () => {
    const px = opaque(image('crop/fallow'));
    expect(share(px, ['#988470', '#b5a28a', '#5e4f42'])).toBeGreaterThan(0.2);
    for (const crop of CROPS) expect(px.length).toBeLessThan(opaque(image(cropKey(crop, 'growing'))).length / 2);
  });
});

describe('effects animate', () => {
  it("effect/fire is a looping strip of flame frames, anchored at the flames' base", () => {
    const e = entry('effect/fire');
    expect(e.file).toMatch(/^assets\/effects\/[a-z0-9_]+\.png$/);
    const fd = e.frameData;
    expect(fd).toMatchObject({ directions: 1, seasons: 1 });
    expect(fd.frameCount).toBeGreaterThanOrEqual(6);
    expect(fd.animations.burn).toMatchObject({ framesPerDirection: fd.frameCount, loop: true });
    expect(fd.animations.burn.fps).toBeGreaterThanOrEqual(8);
    const img = image('effect/fire');
    expect([img.width, img.height]).toEqual([fd.frameWidth * fd.frameCount, fd.frameHeight]);
    const frames = Array.from({ length: fd.frameCount }, (_, f) => frameBytes(img, fd.frameWidth, f));
    expect(new Set(frames).size, 'every frame is a different flame').toBe(fd.frameCount);
    for (let f = 0; f < fd.frameCount; f++) {
      const px = opaque(img, fd.frameWidth, f);
      expect(share(px, FIRE), `frame ${f} is fire coloured`).toBeGreaterThan(0.6);
      // The anchor sits on the flames' lowest rows, horizontally inside them.
      const maxY = Math.max(...px.map((p) => p.y));
      expect(Math.abs(e.anchor[1] - maxY)).toBeLessThanOrEqual(3);
      const xs = px.map((p) => p.x);
      expect(e.anchor[0]).toBeGreaterThan(Math.min(...xs));
      expect(e.anchor[0]).toBeLessThan(Math.max(...xs));
    }
    expect(e.pixellab.tool).toBe('vfx_workbench');
    expect(e.pixellab.id).toMatch(UUID);
  });

  it('effect/smoke is one puff from birth to gone: it swells, then thins away', () => {
    const e = entry('effect/smoke');
    expect(e.file).toMatch(/^assets\/effects\/[a-z0-9_]+\.png$/);
    const fd = e.frameData;
    expect(fd.frameCount).toBeGreaterThanOrEqual(6);
    expect(fd.animations.puff).toMatchObject({ framesPerDirection: fd.frameCount, loop: false });
    const img = image('effect/smoke');
    expect([img.width, img.height]).toEqual([fd.frameWidth * fd.frameCount, fd.frameHeight]);
    const sizes = Array.from({ length: fd.frameCount }, (_, f) => opaque(img, fd.frameWidth, f).length);
    const peak = sizes.indexOf(Math.max(...sizes));
    expect(sizes[0], `${sizes}`).toBeGreaterThan(0);
    expect(peak, `${sizes}`).toBeGreaterThan(0);
    expect(peak, `${sizes}`).toBeLessThan(fd.frameCount - 1);
    expect(sizes[fd.frameCount - 1], `${sizes}`).toBeLessThan(sizes[peak] / 4);
    for (let f = 0; f < fd.frameCount; f++) {
      const px = opaque(img, fd.frameWidth, f);
      if (px.length) expect(share(px, SMOKE), `frame ${f}`).toBe(1);
    }
    // Anchor: the puff's centre, where the emitter puts it.
    expect(e.anchor).toEqual([Math.floor(fd.frameWidth / 2), Math.floor(fd.frameHeight / 2)]);
    expect(e.pixellab.tool).toBe('vfx_workbench');
    expect(e.pixellab.id).toMatch(UUID);
  });
});
