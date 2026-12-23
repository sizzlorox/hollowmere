/**
 * Nobody is drawn standing in the campfire. The sim lets a villager cross or
 * stop on the fire's own tile; drawn on its centre they would stand in the
 * flames. So a mover near the fire is drawn a little to its left: fully aside
 * on the fire's tile, less the further off, not at all a tile away, so a
 * walker curves round the fire instead of hopping. Presentation only: the
 * sim's tile, and what a click selects, stay the same.
 */
import type { GlidePoint } from './interpolate.js';

/** Tiles a mover on the fire's tile is drawn along -tx and +ty, which is
 *  straight left on screen: 29 px at zoom 1, clear of the 32 px flame art's
 *  blaze (about 26 px wide). */
export const ASIDE_TILES = 0.45;

/** Where to draw a mover whose glide is at `p`, given the camp's fire tile. */
export function besideFire(p: GlidePoint, fire: { readonly x: number; readonly y: number } | null | undefined): GlidePoint {
  if (!fire) return p;
  const near = 1 - Math.hypot(p.x - fire.x, p.y - fire.y);
  if (near <= 0) return p;
  return { x: p.x - ASIDE_TILES * near, y: p.y + ASIDE_TILES * near };
}
