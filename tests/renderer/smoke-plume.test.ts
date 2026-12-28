/**
 * How chimney and campfire smoke looks: small, see-through puffs that rise and
 * fade, not a solid column taller than a villager. Drives the SmokeField with
 * a bare emitter and draws it with the REAL effect/smoke art.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SmokeField, smokeSprites, SMOKE_ART } from '../../src/renderer/systems/effects.js';
import type { AssetEntry } from '../../src/renderer/art.js';
import { decodePng } from '../../scripts/png-pixels.js';

const REPO = join(__dirname, '..', '..');
const fragment = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.d', 'crops-fire-smoke.json'), 'utf8')) as {
  assets: Record<string, AssetEntry>;
};
const smoke = fragment.assets[SMOKE_ART];
const img = decodePng(readFileSync(join(REPO, smoke.file)));

/** A villager figure at zoom 1 (assets/characters/villager, 41 px tall). */
const VILLAGER_PX = 41;
const EMITTER = { key: 'chimney:1', x: 200, y: 200 };
const WINDS = [
  { dx: 0, dy: 0 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
];

/** Share of the background hidden (0..1) per pixel by all the live puffs. */
function cover(field: SmokeField): Map<string, number> {
  const seen = new Map<string, number>();
  for (const s of smokeSprites(smoke, field)) {
    const x0 = Math.round(s.x - s.anchor[0]);
    const y0 = Math.round(s.y - s.anchor[1]);
    for (let y = 0; y < s.frame.h; y++)
      for (let x = 0; x < s.frame.w; x++) {
        const a = (img.rgba[((s.frame.y + y) * img.width + s.frame.x + x) * 4 + 3] / 255) * s.alpha;
        if (a === 0) continue;
        const k = `${x0 + x},${y0 + y}`;
        seen.set(k, 1 - (1 - (seen.get(k) ?? 0)) * (1 - a));
      }
  }
  return seen;
}

describe('smoke belongs to the moment shown', () => {
  /** A field with a full plume at tick 1000, whose fire has since gone out. */
  const smoking = (): SmokeField => {
    const field = new SmokeField(2);
    field.at(1000);
    field.update([EMITTER], WINDS[0], 16);
    expect(field.active).toBeGreaterThan(0);
    return field;
  };

  it.each([
    [999, 'an earlier save'],
    [1000 + 1440, 'a later date'],
  ])('leaves none over a fire that is out at tick %d (%s)', (tick) => {
    const field = smoking();
    field.at(tick);
    field.update([], WINDS[0], 16);
    expect(field.active).toBe(0);
  });

  it('lets it drift off when the fire goes out while watching, even at 100x', () => {
    const field = smoking();
    field.at(1400);
    field.update([], WINDS[0], 16);
    expect(field.active).toBeGreaterThan(0);
  });

  it('gives a chimney still smoking after the skip its whole plume at once', () => {
    const field = smoking();
    const before = field.active;
    field.at(100_000);
    field.update([EMITTER], WINDS[0], 16);
    expect(field.active).toBeGreaterThanOrEqual(before - 1);
  });
});

describe('smoke plume: soft translucent puffs, not a grey statue', () => {
  it.each(WINDS)('stays lower than a villager at every moment, wind $dx,$dy', (wind) => {
    const field = new SmokeField(2);
    for (let k = 0; k < 10 * 60; k++) {
      field.update([EMITTER], wind, 1000 / 60);
      const tops = [...cover(field).keys()].map((p) => Number(p.split(',')[1]));
      expect(EMITTER.y - Math.min(...tops)).toBeLessThan(VILLAGER_PX);
    }
  });

  it('the ground shows through it: even where puffs overlap, most of the plume hides under half', () => {
    const field = new SmokeField(2);
    let solid = 0;
    let all = 0;
    for (let k = 0; k < 10 * 60; k++) {
      field.update([EMITTER], WINDS[0], 1000 / 60);
      if (k % 10 !== 0) continue;
      for (const c of cover(field).values()) {
        all++;
        if (c > 0.5) solid++;
        expect(c).toBeLessThan(0.85);
      }
    }
    expect(all).toBeGreaterThan(0);
    expect(solid / all).toBeLessThan(0.25);
  });

  it('each puff fades as it rises: older puffs are fainter, and the last are nearly gone', () => {
    const field = new SmokeField(3);
    for (let k = 0; k < 5 * 60; k++) field.update([EMITTER], WINDS[0], 1000 / 60);
    const puffs = field.puffs();
    const alphas = smokeSprites(smoke, field)
      .map((s, i) => ({ alpha: s.alpha, age: puffs[i].age }))
      .sort((a, b) => a.age - b.age)
      .map((p) => p.alpha);
    expect(alphas.length).toBeGreaterThan(4);
    for (let i = 1; i < alphas.length; i++) expect(alphas[i]).toBeLessThan(alphas[i - 1]);
    expect(alphas[alphas.length - 1]).toBeLessThan(alphas[0] / 3);
  });

  it('the puff art has no dark outline: every pixel is a light grey', () => {
    for (let i = 0; i < img.rgba.length; i += 4) {
      if (img.rgba[i + 3] > 0)
        expect(Math.min(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2])).toBeGreaterThanOrEqual(0xa0);
    }
  });
});
