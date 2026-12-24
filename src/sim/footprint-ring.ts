/** The tiles round a building, where people stand to use it. */
import type { Pt } from './pathfind.js';

/** Every tile touching the bounding box of `footprint` at `origin`, corners
 *  included: the row in front (south) first, then the sides, then the back. */
export function ringRound(origin: Pt, footprint: readonly { dx: number; dy: number }[]): Pt[] {
  const xs = footprint.map((f) => origin[0] + f.dx);
  const ys = footprint.map((f) => origin[1] + f.dy);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const ring: Pt[] = [];
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, maxY + 1]);
  for (let y = maxY; y >= minY; y--) ring.push([maxX + 1, y], [minX - 1, y]);
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, minY - 1]);
  return ring;
}
