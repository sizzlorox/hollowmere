/**
 * Where the founding settlers make camp: the land tile nearest the map centre.
 *
 * Settlers spawn around this tile, and until the town has homes the council
 * treats it as home, so the first buildings go up at the camp, not at the
 * map's (0,0) corner. Pure and deterministic (depends only on the world).
 */
import type { World } from './worldgen.js';

export interface CampOrigin {
  readonly x: number;
  readonly y: number;
}

function isCampable(world: World, x: number, y: number): boolean {
  const t = world.getTile(x, y);
  return t !== undefined && t.terrain !== 'water' && !t.river && !t.lake;
}

/** Nearest campable tile to the map centre, searching outward ring by ring
 *  (Chebyshev rings, scanned row-major so ties break deterministically).
 *  Falls back to the centre when the world has no land at all. */
export function campOrigin(world: World): CampOrigin {
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);
  const maxR = Math.max(world.width, world.height);
  for (let r = 0; r <= maxR; r++) {
    let best: CampOrigin | null = null;
    let bestD = Infinity;
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        if (!isCampable(world, x, y)) continue;
        const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d < bestD) {
          bestD = d;
          best = { x, y };
        }
      }
    }
    if (best) return best;
  }
  return { x: cx, y: cy };
}
