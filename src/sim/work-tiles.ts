/** The tiles round a building where people stand: its workers (jobs.ts
 *  assignJobs) or, at a house, those who live there (assignHomeTiles). */
import { tileKey } from './position.js';

type Pt = [number, number];
type Footprint = readonly { dx: number; dy: number }[];

/**
 * Tiles around a finished building's footprint where its workers stand, in a
 * fixed order: the row in front (south) first, then the sides and the back.
 * Skips tiles under any building (`blocked`, by tileKey) and tiles `walkable`
 * rejects.
 */
export function workTiles(origin: Pt, footprint: Footprint, blocked: ReadonlySet<number>, walkable: (x: number, y: number) => boolean): Pt[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of footprint) {
    minX = Math.min(minX, origin[0] + f.dx);
    maxX = Math.max(maxX, origin[0] + f.dx);
    minY = Math.min(minY, origin[1] + f.dy);
    maxY = Math.max(maxY, origin[1] + f.dy);
  }
  const ring: Pt[] = [];
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, maxY + 1]);
  for (let y = maxY; y >= minY; y--) ring.push([maxX + 1, y], [minX - 1, y]);
  for (let x = minX - 1; x <= maxX + 1; x++) ring.push([x, minY - 1]);
  return ring.filter(([x, y]) => !blocked.has(tileKey(x, y)) && walkable(x, y));
}

/**
 * `tiles` with those that share a side with the footprint first, corners
 * last, each group in its given order. A worker on a corner tile only touches
 * its workshop diagonally and reads as standing beside it on the road (the
 * dairy in app-day495-work), so corners are the last resort.
 */
export function sidesFirst(tiles: readonly Pt[], origin: Pt, footprint: Footprint): Pt[] {
  const side = (t: Pt): boolean => footprint.some((f) => Math.abs(origin[0] + f.dx - t[0]) + Math.abs(origin[1] + f.dy - t[1]) === 1);
  const sides: Pt[] = [];
  const corners: Pt[] = [];
  for (const t of tiles) (side(t) ? sides : corners).push(t);
  return sides.concat(corners);
}
