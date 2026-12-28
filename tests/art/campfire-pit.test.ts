/**
 * The campfire's stone ring (assets/manifest.d/campfire-pit.json): coals that
 * glow while it burns down, ash that does not once it is cold. The same stones
 * in both, or the ring would jump when the fire goes out.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AssetEntry } from '../../src/renderer/art.js';
import type { SimRenderState } from '../../src/renderer/sim-feed.js';
import { pitSprite } from '../../src/renderer/systems/campfire.js';
import { decodePng } from '../../scripts/png-pixels.js';

const REPO = join(__dirname, '..', '..');
const json = (...path: string[]) => JSON.parse(readFileSync(join(REPO, ...path), 'utf8'));
const { assets } = json('assets', 'manifest.d', 'campfire-pit.json') as { assets: Record<string, AssetEntry> };
const palette = new Set<string>(
  (json('assets', 'style', 'palette.json').colors as string[]).map((c) => c.toLowerCase()),
);

/** Palette colours that read as heat. */
const GLOW = new Set(['#7d2f26', '#a3562a', '#b8862f']);

/** The state's drawn pixels: "x,y" -> colour. */
function drawn(fireState: 'lit' | 'embers' | 'cold'): Map<string, string> {
  const state = {
    camp: { fire: { x: 0, y: 0 }, fireState, tents: [], stockpile: { x: 1, y: 0 } },
  } as unknown as SimRenderState;
  const sprite = pitSprite(state, [{ key: 'campfire', x: 0, y: 0 }], (id) => assets[id] ?? null)!;
  const img = decodePng(readFileSync(join(REPO, assets[sprite.gameId].file)));
  const out = new Map<string, string>();
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b, a] = img.rgba.subarray(i * 4, i * 4 + 4);
    if (a === 0) continue;
    expect(a).toBe(255);
    out.set(
      `${(i % img.width) - sprite.anchor[0]},${Math.floor(i / img.width) - sprite.anchor[1]}`,
      `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`,
    );
  }
  return out;
}
const glowing = (px: Map<string, string>): string[] => [...px].filter(([, c]) => GLOW.has(c)).map(([at]) => at);

describe('the campfire pit', () => {
  it.each(['lit', 'embers', 'cold'] as const)(
    '%s: drawn in the locked palette, centred on its anchor, within the tile',
    (state) => {
      const px = drawn(state);
      expect([...px.values()].filter((c) => !palette.has(c))).toEqual([]);
      const xs = [...px.keys()].map((k) => Number(k.split(',')[0]));
      const ys = [...px.keys()].map((k) => Number(k.split(',')[1]));
      expect(Math.abs(Math.min(...xs) + Math.max(...xs))).toBeLessThanOrEqual(2);
      expect(Math.abs(Math.min(...ys) + Math.max(...ys))).toBeLessThanOrEqual(2);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(64);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(32);
    },
  );

  it('coals glow in the embers and not in the cold ash', () => {
    expect(glowing(drawn('embers')).length).toBeGreaterThan(40);
    expect(glowing(drawn('cold'))).toEqual([]);
  });

  it('only what glows changes when it goes cold: the stones stay put', () => {
    const embers = drawn('embers');
    const cold = drawn('cold');
    expect([...cold.keys()]).toEqual([...embers.keys()]);
    const changed = [...cold].filter(([at, c]) => embers.get(at) !== c).map(([at]) => at);
    expect(changed).toEqual(glowing(embers));
  });
});
