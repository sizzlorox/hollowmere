/**
 * Bucket lines (BRIEF "Fire": villagers form bucket lines from wells): who
 * stands where between a well and a fire in its reach. What the line does to
 * the fire is the disaster system's day roll (disasters.ts processFire).
 */
import type { Entity } from './ecs.js';
import { ringRound } from './footprint-ring.js';
import type { Pt } from './pathfind.js';
import type { WellSite } from './water.js';

const distance = (a: Pt, b: Pt): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);

/** The burning tile and the well nearest each other, no further apart than
 *  `reach`; null when no fire is in reach of a well. */
export function nearestFire(
  wells: readonly WellSite[],
  fires: readonly Pt[],
  reach: number,
): { well: WellSite; fire: Pt } | null {
  let best: { well: WellSite; fire: Pt } | null = null;
  let bestDistance = reach + 1;
  for (const well of wells) {
    for (const fire of fires) {
      const d = distance(well.origin, fire);
      if (d < bestDistance) [best, bestDistance] = [{ well, fire }, d];
    }
  }
  return best;
}

/**
 * Up to `size` places for a line from `well` to `fire`: the tiles between the
 * two, then those round the well on the fire's side for whoever draws water.
 * `free` rejects tiles nobody can stand on (buildings, water, flames).
 */
export function linePlaces(well: WellSite, fire: Pt, size: number, free: (x: number, y: number) => boolean): Pt[] {
  const [x0, y0] = well.origin;
  const span = Math.max(Math.abs(fire[0] - x0), Math.abs(fire[1] - y0));
  const between: Pt[] = [];
  for (let i = 1; i < span; i++) {
    between.push([x0 + Math.round(((fire[0] - x0) * i) / span), y0 + Math.round(((fire[1] - y0) * i) / span)]);
  }
  const drawing = ringRound(well.origin, well.footprint).sort((a, b) => distance(a, fire) - distance(b, fire));
  const places = new Map<string, Pt>();
  for (const [x, y] of [...between, ...drawing]) if (places.size < size && free(x, y)) places.set(`${x},${y}`, [x, y]);
  return [...places.values()];
}

/** Someone who could join the line. */
export interface Hand {
  readonly entity: Entity;
  /** Genealogy id: entity ids are renumbered by a load. */
  readonly id: number;
  /** Already passing buckets. */
  readonly passing: boolean;
  /** The tile it passes them on, or is on its way to; null for a newcomer. */
  readonly at: Pt | null;
}

/** One hand to a place. Those already passing buckets stay, each on its place
 *  while the line still runs there; the rest fill the places left. All go by
 *  genealogy id, whoever moves house meanwhile. */
export function formLine(hands: readonly Hand[], places: readonly Pt[]): Map<Entity, Pt> {
  const stayersFirst = [...hands].sort((a, b) => Number(b.passing) - Number(a.passing) || a.id - b.id);
  const line = stayersFirst.slice(0, places.length).sort((a, b) => a.id - b.id);
  const left = [...places];
  const kept = new Map<Entity, Pt>();
  for (const { entity, passing, at } of line) {
    const place = passing && at ? left.findIndex(([x, y]) => x === at[0] && y === at[1]) : -1;
    if (place >= 0) kept.set(entity, left.splice(place, 1)[0]);
  }
  return new Map(line.map(({ entity }) => [entity, kept.get(entity) ?? left.shift()!]));
}
