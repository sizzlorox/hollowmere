/** Walking outward over the map, nearest tiles first. */
import type { CostGrid, Pt } from './pathfind.js';

export const SIDES: readonly Pt[] = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
];

/** Every tile that can be walked to from `from` in at most `reach` steps,
 *  itself first, then by steps. Always in the same order for the same map. */
export function* walkOut(grid: CostGrid, from: Readonly<Pt>, reach: number): Generator<Pt> {
  const steps = new Map([[grid.idx(from[0], from[1]), 0]]);
  // A Map visits keys added while it is walked, in order: a queue.
  for (const [i, walked] of steps) {
    const x = i % grid.width;
    const y = (i - x) / grid.width;
    yield [x, y];
    if (walked === reach) continue;
    for (const [dx, dy] of SIDES) {
      const [nx, ny] = [x + dx, y + dy];
      if (!grid.inBounds(nx, ny) || !grid.cost(nx, ny).walkable) continue;
      const next = grid.idx(nx, ny);
      if (!steps.has(next)) steps.set(next, walked + 1);
    }
  }
}
