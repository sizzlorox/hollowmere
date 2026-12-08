/**
 * Choosing animals: coarse spatial bucketing of wolves so every herbivore can
 * check for a nearby predator in O(1) instead of scanning every wolf (rebuilt
 * once per movement step), and deterministic picks of which individual dies.
 */

import type { AnimalColumns } from './animals-state.js';

export interface WolfGrid {
  /** Cell edge in tiles. */
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  /** First wolf index per cell, -1 = none. */
  readonly head: Int32Array;
  /** Next wolf index in the same cell, -1 = end. */
  readonly next: Int32Array;
  /** Cells holding a wolf, so a rebuild clears only those. */
  readonly used: number[];
  /** Wolves per cell in each cell's 3x3 neighbourhood: 0 means nearestWolf
   *  from anywhere in the cell finds nothing, without scanning. */
  readonly near: Uint16Array;
}

/**
 * Bucket the wolves. Pass the previous grid of the same map as `reuse`: the
 * herd steps every few game minutes, and allocating and clearing every cell of
 * the map each step cost more than the step itself. Only the cells that held
 * a wolf are cleared.
 */
export function buildWolfGrid(
  c: AnimalColumns,
  wolfSpecies: number,
  width: number,
  height: number,
  cell: number,
  reuse?: WolfGrid,
): WolfGrid {
  const size = Math.max(1, cell);
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  let g: WolfGrid;
  if (reuse && reuse.cell === size && reuse.cols === cols && reuse.rows === rows) {
    for (const k of reuse.used) {
      reuse.head[k] = -1;
      markNear(reuse, k, 0);
    }
    reuse.used.length = 0;
    g = reuse.next.length >= c.n ? reuse : { ...reuse, next: new Int32Array(Math.max(64, c.n * 2)) };
  } else {
    const cells = cols * rows;
    g = { cell: size, cols, rows, head: new Int32Array(cells).fill(-1), next: new Int32Array(Math.max(64, c.n * 2)), used: [], near: new Uint16Array(cells) };
  }
  const { head, next, used } = g;
  for (let i = 0; i < c.n; i++) {
    if (c.species[i] !== wolfSpecies) continue;
    const k = Math.floor(c.y[i] / size) * cols + Math.floor(c.x[i] / size);
    if (head[k] === -1) {
      used.push(k);
      markNear(g, k, 1);
    }
    next[i] = head[k];
    head[k] = i;
  }
  return g;
}

/** Set (value 1) or clear (0) cell `k`'s share of its 3x3 neighbours' `near`
 *  counts: one per occupied cell, so a count is the occupied cells around. */
function markNear(g: WolfGrid, k: number, value: 0 | 1): void {
  const cx = k % g.cols;
  const cy = (k - cx) / g.cols;
  const delta = value === 1 ? 1 : -1;
  for (let gy = Math.max(0, cy - 1); gy <= Math.min(g.rows - 1, cy + 1); gy++) {
    for (let gx = Math.max(0, cx - 1); gx <= Math.min(g.cols - 1, cx + 1); gx++) g.near[gy * g.cols + gx] += delta;
  }
}

/** Index of the living animal of species `s` nearest (x, y) (Manhattan), ties to the lower id; -1 if none. */
export function nearestOfSpecies(c: AnimalColumns, s: number, x: number, y: number, dead: Uint8Array): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < c.n; i++) {
    if (c.species[i] !== s || dead[i] === 1) continue;
    const d = Math.abs(c.x[i] - x) + Math.abs(c.y[i] - y);
    if (d < bestD || (d === bestD && c.id[i] < c.id[best])) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Mark the `k` hungriest (then oldest, then lowest id) living animals of species `s` in `dead`. */
export function markHungriest(c: AnimalColumns, s: number, k: number, dead: Uint8Array): void {
  if (k <= 0) return;
  const pool: number[] = [];
  for (let i = 0; i < c.n; i++) if (c.species[i] === s && dead[i] === 0) pool.push(i);
  pool.sort((a, b) => c.hunger[b] - c.hunger[a] || c.age[b] - c.age[a] || c.id[a] - c.id[b]);
  for (let j = 0; j < k && j < pool.length; j++) dead[pool[j]] = 1;
}

/** Index of the nearest wolf within `radius` (Chebyshev) of (x, y), or -1. Needs radius <= cell. */
export function nearestWolf(g: WolfGrid, c: AnimalColumns, x: number, y: number, radius: number): number {
  const cx = Math.floor(x / g.cell);
  const cy = Math.floor(y / g.cell);
  if (g.near[cy * g.cols + cx] === 0) return -1;
  let best = -1;
  let bestD = radius + 1;
  for (let gy = Math.max(0, cy - 1); gy <= Math.min(g.rows - 1, cy + 1); gy++) {
    for (let gx = Math.max(0, cx - 1); gx <= Math.min(g.cols - 1, cx + 1); gx++) {
      for (let w = g.head[gy * g.cols + gx]; w >= 0; w = g.next[w]) {
        const d = Math.max(Math.abs(c.x[w] - x), Math.abs(c.y[w] - y));
        if (d < bestD) {
          bestD = d;
          best = w;
        }
      }
    }
  }
  return best;
}
