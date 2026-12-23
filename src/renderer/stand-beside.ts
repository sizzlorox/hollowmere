/**
 * Tiles nobody is drawn standing in the middle of, such as the campfire's. The
 * sim lets a villager cross or stop on them; drawn on the centre they would
 * stand in the flames. So a mover near one is drawn a little to its left:
 * fully aside on the tile, less the further off, not at all a tile away, so a
 * walker curves round instead of hopping. Presentation only: the sim's tile,
 * and what a click selects, stay the same.
 *
 * Every walkGlide() (interpolate.ts) draws by the one shared list, so sprite,
 * load, ring and camera agree without knowing about it. The sim feed sets it.
 */

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Tiles a mover on such a tile is drawn along -tx and +ty, which is straight
 *  left on screen: 29 px at zoom 1, clear of the campfire's flames. */
export const ASIDE_TILES = 0.45;

export class StandBeside {
  /** The tiles to stand beside; none until the scene has some. */
  tiles: ReadonlyArray<Point> = [];

  /** Where to draw a mover that has walked to `p`. */
  readonly draw = (p: Point): { x: number; y: number } => {
    let near = 0;
    for (const t of this.tiles) near = Math.max(near, 1 - Math.hypot(p.x - t.x, p.y - t.y));
    return { x: p.x - ASIDE_TILES * near, y: p.y + ASIDE_TILES * near };
  };
}

/** The drawn scene's tiles to stand beside. */
export const standBeside = new StandBeside();
