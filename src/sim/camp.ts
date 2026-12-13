/**
 * Where the founding settlers make camp: the land tile nearest the map centre,
 * and how the camp is laid out around it (campLayout).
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

/** A world tile of the camp. */
export type CampTile = CampOrigin;

/**
 * The founders' camp, pitched around a fire on the camp origin: a tent per
 * founding home and the stockpile in an arc behind the fire, and a spot by
 * the fire for each settler (where an idle settler stands). Drawn by the
 * renderer and kept clear of council building sites.
 */
export interface CampLayout {
  readonly fire: CampTile;
  readonly stockpile: CampTile;
  readonly tents: ReadonlyArray<CampTile>;
  /** One per settler; settlers share spots only when the land is too small. */
  readonly spots: ReadonlyArray<CampTile>;
}

/** Tent pitches, best first: the first three arc behind the fire on screen
 *  (2:1 iso, screen up is -x-y), then the rest of the ring at distance 2. */
const TENT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-2, 0], [0, -2], [-2, -2], [2, -2], [-2, 2], [2, 0], [0, 2], [2, 2],
];
/** The stockpile sits to the side of the fire, in front of the tents. */
const STOCKPILE_OFFSETS: ReadonlyArray<readonly [number, number]> = [[2, 0], [0, 2], [2, 2], [2, -2], [-2, 2]];
/** Spots around the fire: the ring at distance 1, going round, then ring 2. */
const SPOT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
  [-1, -2], [1, -2], [-2, -1], [-2, 1], [2, -1], [2, 1], [-1, 2], [1, 2],
];
/** How far the camp may spread when the preferred tiles are not land. */
const MAX_CAMP_RADIUS = 4;

/** Every offset in rings 1..MAX_CAMP_RADIUS, nearest ring first, row-major. */
function fallbackOffsets(): Array<readonly [number, number]> {
  const out: Array<readonly [number, number]> = [];
  for (let r = 1; r <= MAX_CAMP_RADIUS; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r) out.push([dx, dy]);
    }
  }
  return out;
}
const FALLBACK = fallbackOffsets();

/**
 * Lay out the camp around `origin` (the fire). `tents` tents, a stockpile and
 * `settlers` spots, each on a distinct campable tile when there is room: a
 * preferred offset that is not campable or already taken falls back to the
 * nearest free campable tile. Spots repeat only when fewer free tiles exist
 * than settlers; with no free land at all things sit on the fire's tile.
 * Pure and deterministic.
 */
export function campLayout(
  origin: CampOrigin,
  options: { readonly tents: number; readonly settlers: number; readonly campable: (x: number, y: number) => boolean },
): CampLayout {
  const taken = new Set<string>([`${origin.x},${origin.y}`]);
  const pick = (preferred: ReadonlyArray<readonly [number, number]>): CampTile | null => {
    for (const [dx, dy] of [...preferred, ...FALLBACK]) {
      const x = origin.x + dx;
      const y = origin.y + dy;
      const k = `${x},${y}`;
      if (taken.has(k) || !options.campable(x, y)) continue;
      taken.add(k);
      return { x, y };
    }
    return null;
  };
  // Spots first: the settlers stand by the fire; tents go further out.
  const free: CampTile[] = [];
  for (let i = 0; i < options.settlers; i++) {
    const spot = pick(SPOT_OFFSETS);
    if (!spot) break;
    free.push(spot);
  }
  const fire = { x: origin.x, y: origin.y };
  const tents: CampTile[] = [];
  for (let i = 0; i < options.tents; i++) tents.push(pick(TENT_OFFSETS) ?? fire);
  const stockpile = pick(STOCKPILE_OFFSETS) ?? fire;
  const spots: CampTile[] = [];
  for (let i = 0; i < options.settlers; i++) spots.push(free.length > 0 ? free[i % free.length] : fire);
  return { fire, stockpile, tents, spots };
}

/** Building sites keep at least this Chebyshev distance + 1 from the fire:
 *  footprints grow +x/+y from their origin and sprites stand tall, so a
 *  site at ring 2 or 3 would cover the tents and hide the settlers. */
export const CAMP_CLEARANCE = 3;

/** The camp ground no building site may use: every tile within
 *  CAMP_CLEARANCE of the fire, plus any tent, stockpile or spot beyond it
 *  (pushed out by water). Row-major, without repeats. */
export function campGround(camp: CampLayout): CampTile[] {
  const out: CampTile[] = [];
  const seen = new Set<string>();
  const add = (x: number, y: number): void => {
    const k = `${x},${y}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ x, y });
  };
  for (let dy = -CAMP_CLEARANCE; dy <= CAMP_CLEARANCE; dy++) {
    for (let dx = -CAMP_CLEARANCE; dx <= CAMP_CLEARANCE; dx++) add(camp.fire.x + dx, camp.fire.y + dy);
  }
  for (const t of [camp.stockpile, ...camp.tents, ...camp.spots]) add(t.x, t.y);
  return out;
}

/** Whether a world tile can hold part of the camp: land, not river or lake. */
export function isCampable(world: World, x: number, y: number): boolean {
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
