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

/** Ripple period (ms of render time) and brightness swing of open water. */
const RIPPLE_MS = 3200;
const RIPPLE_AMP = 0.035;
/** Brightness lost per depth step: deep water reads darker than the shallows. */
const DEPTH_DARKEN = 0.075;

/**
 * Multiply tint for a water tile `depth` steps from land (terrain-tiles
 * waterDepth) at render time `timeMs`: darker with depth, a little bluer,
 * with a slow brightness swell that travels across the lake. Shore and land
 * tiles (depth <= 0) are left as painted, so their grass is never tinted.
 */
export function waterTint(depth: number, tx: number, ty: number, timeMs: number): number {
  if (!(depth > 0)) return 0xffffff;
  const phase = (2 * Math.PI * timeMs) / RIPPLE_MS + tx * 0.9 + ty * 0.55;
  const v = Math.min(1, 1 - DEPTH_DARKEN * depth + RIPPLE_AMP * Math.sin(phase) - 0.005);
  const ch = (k: number) => Math.max(0, Math.min(255, Math.round(255 * v * k)));
  return (ch(1 - 0.03 * depth) << 16) | (ch(1 - 0.015 * depth) << 8) | ch(1);
}

/** Brightness lost by ground in full shade: less on snow, whose plain white
 *  shows every step from tile to tile. */
const SHADE_DARKEN = 0.16;
const SNOW_SHADE_DARKEN = 0.06;

/** Multiply tint for ground lying `depth` (0..1) deep in shade: darker and a
 *  little bluer, as under an open sky. */
export function shadeTint(depth: number, snowy: boolean): number {
  const darken = snowy ? SNOW_SHADE_DARKEN : SHADE_DARKEN;
  const ch = (k: number) => Math.round(255 * (1 - darken * k * depth));
  return (ch(1) << 16) | (ch(0.95) << 8) | ch(0.7);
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
