/** Shared measures for ground tiles laid on the renderer's 2:1 grid. */
import type { DecodedPng } from '../../scripts/png-pixels.js';
import { TILE_WIDTH, TILE_HEIGHT } from '../../src/renderer/iso';

/** Mean luminance jump across tile boundaries over the mean jump inside
 *  tiles, for tiles laid on the renderer's 2:1 grid (as in world-slice.test). */
export function seamRatio(pick: (tx: number, ty: number) => DecodedPng, n: number): number {
  const W = TILE_WIDTH * n,
    H = TILE_HEIGHT * n + TILE_HEIGHT;
  const lum = new Float64Array(W * H).fill(NaN);
  const owner = new Int32Array(W * H).fill(-1);
  for (let ty = 0; ty < n; ty++)
    for (let tx = 0; tx < n; tx++) {
      const img = pick(tx, ty);
      const ox = (tx - ty) * (TILE_WIDTH / 2) + W / 2 - TILE_WIDTH / 2,
        oy = (tx + ty) * (TILE_HEIGHT / 2);
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const i = (y * img.width + x) * 4;
          if (img.rgba[i + 3] === 0) continue;
          const X = ox + x,
            Y = oy + y;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          lum[Y * W + X] = 0.299 * img.rgba[i] + 0.587 * img.rgba[i + 1] + 0.114 * img.rgba[i + 2];
          owner[Y * W + X] = ty * n + tx;
        }
    }
  let across = 0,
    acrossN = 0,
    within = 0,
    withinN = 0;
  for (let Y = 0; Y < H - 1; Y++)
    for (let X = 0; X < W - 1; X++) {
      const a = Y * W + X;
      for (const b of [a + 1, a + W]) {
        if (Number.isNaN(lum[a]) || Number.isNaN(lum[b])) continue;
        const d = Math.abs(lum[a] - lum[b]);
        if (owner[a] !== owner[b]) {
          across += d;
          acrossN++;
        } else {
          within += d;
          withinN++;
        }
      }
    }
  // A flat colour (fresh snow) has no grain to hide a seam in: judge it by the
  // boundary jump alone, which must then be under one grey level.
  if (within / withinN < 1) return across / acrossN;
  return across / acrossN / (within / withinN);
}

/** Random corner grid (fixed seed) -> tile mask by the corner rule. */
export function cornerMap(n: number, seed: number): (tx: number, ty: number) => number {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const v: number[][] = [];
  for (let y = 0; y <= n; y++) {
    v.push([]);
    for (let x = 0; x <= n; x++) v[y].push(rnd() < 0.5 ? 1 : 0);
  }
  return (tx, ty) => (v[ty][tx] << 3) | (v[ty][tx + 1] << 2) | (v[ty + 1][tx] << 1) | v[ty + 1][tx + 1];
}
