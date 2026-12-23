/**
 * Where natural dirt lies bare. Worldgen marks dirt per whole tile, so a patch
 * drawn as it is stored is a crisp diamond-edged block that reads as a tilled
 * plot. The renderer instead lets grass creep back over some of its corners:
 * many on the rim, a few inside. Fixed per corner, so the ground never
 * flickers. Presentation only: the tile stays dirt to the sim.
 */
import { hash01 } from './tile-noise.js';

/** Chance a corner is bare, by how many of the 4 tiles around it are dirt. */
const BARE_SHARE: ReadonlyArray<number> = [0, 0.15, 0.4, 0.6, 0.75];

/** Keeps this pattern apart from the other hash01 patterns on the same tiles. */
const SALT_X = 7919;
const SALT_Y = -104729;

/** Whether the corner (vx, vy), with `dirtAround` (0..4) dirt tiles sharing
 *  it, shows bare earth rather than grass. */
export function cornerIsBare(vx: number, vy: number, dirtAround: number): boolean {
  return hash01(vx + SALT_X, vy + SALT_Y) < BARE_SHARE[dirtAround];
}
