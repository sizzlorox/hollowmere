/** The tiles round a building where people stand: its workers (jobs.ts
 *  assignJobs) or, at a house, those who live there (assignHomeTiles). */
import { remember } from './remember.js';

type Pt = [number, number];
type Footprint = readonly { dx: number; dy: number }[];

/** The ring of tiles round a building of `footprint` on (x, y), in a fixed
 *  order: the row in front (south) first, then the sides and the back. */
const ringRound = remember((footprint: Footprint, x: number, y: number): readonly Pt[] => {
  const minX = x + Math.min(...footprint.map((f) => f.dx));
  const maxX = x + Math.max(...footprint.map((f) => f.dx));
  const minY = y + Math.min(...footprint.map((f) => f.dy));
  const maxY = y + Math.max(...footprint.map((f) => f.dy));
  const ring: Pt[] = [];
  for (let tx = minX - 1; tx <= maxX + 1; tx++) ring.push([tx, maxY + 1]);
  for (let ty = maxY; ty >= minY; ty--) ring.push([maxX + 1, ty], [minX - 1, ty]);
  for (let tx = minX - 1; tx <= maxX + 1; tx++) ring.push([tx, minY - 1]);
  return ring;
});

/**
 * `ringRound` with the tiles that share a side with the footprint first,
 * corners last. A worker on a corner tile only touches its workshop diagonally
 * and reads as standing beside it on the road (the dairy in app-day495-work),
 * so corners are the last resort.
 */
const sidesFirst = remember((footprint: Footprint, x: number, y: number): readonly Pt[] => {
  const isSide = (t: Pt): boolean => footprint.some((f) => Math.abs(x + f.dx - t[0]) + Math.abs(y + f.dy - t[1]) === 1);
  const ring = ringRound(footprint, x, y);
  return [...ring.filter(isSide), ...ring.filter((t) => !isSide(t))];
});

type IsFree = (x: number, y: number) => boolean;

/** Where those who live in a house of `footprint` on `origin` stand: on every
 *  free tile round it. */
export const homeTiles = (origin: Pt, footprint: Footprint, isFree: IsFree): Pt[] =>
  ringRound(footprint, ...origin).filter(([x, y]) => isFree(x, y));

/** Where the first `workers` workers of a building of `footprint` on `origin`
 *  stand, best first; fewer when there is no room for them all. */
export function workTiles(origin: Pt, footprint: Footprint, workers: number, isFree: IsFree): Pt[] {
  const out: Pt[] = [];
  for (const tile of sidesFirst(footprint, ...origin)) {
    if (out.length === workers) break;
    if (isFree(tile[0], tile[1])) out.push(tile);
  }
  return out;
}
