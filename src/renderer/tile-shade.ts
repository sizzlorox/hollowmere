/**
 * Pure helpers that give placeholder floor tiles depth and texture: rim
 * shading colours and deterministic speckle positions inside the diamond.
 * Kept DOM-free so they can be unit tested; atlas.ts does the drawing.
 */

import { HALF_TH, HALF_TW } from './iso.js';

/** Lighten (amount > 0) or darken (amount < 0) a #rrggbb colour toward white/black. */
export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amount));
  const ch = (v: number) => Math.round(v + (target - v) * t);
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

/** Small deterministic PRNG (mulberry32) so the atlas looks the same every boot. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `count` integer offsets from the diamond centre, all well inside the tile
 * (normalised diamond distance < 0.8) so dots never touch the rim.
 */
export function speckles(seed: number, count: number): { dx: number; dy: number }[] {
  const next = rng(seed);
  const out: { dx: number; dy: number }[] = [];
  while (out.length < count) {
    const dx = Math.round((next() * 2 - 1) * HALF_TW);
    const dy = Math.round((next() * 2 - 1) * HALF_TH);
    if (Math.abs(dx) / HALF_TW + Math.abs(dy) / HALF_TH < 0.8) out.push({ dx, dy });
  }
  return out;
}
