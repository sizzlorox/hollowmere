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

/**
 * Who lives where: a home index (or null) for each of `residents` villagers,
 * in order. Homes are the founders' tents (0..tents-1), then the town's
 * housing buildings (tents + k; `houses[k]` is whether house k stands, i.e.
 * is lived in, not still being built). Standing houses are filled first,
 * spread round-robin so most keep a free slot; the tents take only who the
 * houses cannot hold, and an unfinished house only who the tents cannot.
 * Nobody goes past `capacity` per home: the rest stay homeless (null).
 *
 * With `current` (each resident's home now), as few move as possible: a
 * resident keeps its home while its tier still takes people and the home
 * holds no more than its even share (rounded up), so a birth or death does
 * not shuffle the town between houses; only the overflow moves, in order.
 * Pure and deterministic.
 */
export function spreadHomes(options: {
  readonly tents: number;
  readonly houses: ReadonlyArray<boolean>;
  readonly capacity: number;
  readonly residents: number;
  readonly current?: ReadonlyArray<number | null>;
}): Array<number | null> {
  const { tents, houses, capacity, residents } = options;
  const standing: number[] = [];
  const unfinished: number[] = [];
  houses.forEach((stands, k) => (stands ? standing : unfinished).push(tents + k));
  const tiers = [standing, Array.from({ length: tents }, (_, t) => t), unfinished];
  const TENT_TIER = 1;
  // How many each tier takes (best first, each home up to capacity), and the
  // most one home of the tier may hold so the tier stays even.
  let left = residents;
  const need = tiers.map((homes) => {
    const n = Math.min(left, homes.length * capacity);
    left -= n;
    return n;
  });
  // Houses stay even (a free slot in most for a baby); once a house stands a
  // tent may fill up, so the camp packs into fewer tents as it empties.
  const most = tiers.map((homes, t) =>
    homes.length === 0 ? 0 : t === TENT_TIER ? capacity : Math.min(capacity, Math.ceil(need[t] / homes.length)),
  );
  const tierOf = new Map<number, number>();
  tiers.forEach((homes, t) => homes.forEach((h) => tierOf.set(h, t)));
  const current = (i: number): number | null => options.current?.[i] ?? null;
  // Tent dwellers of the fullest tents keep their place first, so the
  // emptiest tents are the ones left empty (and struck: pitchedTents).
  const inTent = new Map<number, number>();
  for (let i = 0; i < residents; i++) {
    const h = current(i);
    if (h !== null && tierOf.get(h) === TENT_TIER) inTent.set(h, (inTent.get(h) ?? 0) + 1);
  }
  // Once a house stands the camp packs: only as many tents stay open as the
  // tent tier needs, the fullest ones (lowest index on a tie). A dweller of
  // another tent moves, so nobody is left alone in a tent while a tent with
  // room holds others. Before any house stands the camp stays even (births
  // need a free slot at home: home-balance.test), and with nobody in the
  // tents yet (the founders) every tent is open.
  const openTents = new Set<number>(tiers[TENT_TIER]);
  if (standing.length > 0 && inTent.size > 0) {
    const keep = capacity > 0 ? Math.ceil(need[TENT_TIER] / capacity) : 0;
    const byFullness = [...tiers[TENT_TIER]].sort((a, b) => (inTent.get(b) ?? 0) - (inTent.get(a) ?? 0) || a - b);
    openTents.clear();
    for (const h of byFullness.slice(0, keep)) openTents.add(h);
  }
  const keepOrder = Array.from({ length: residents }, (_, i) => i);
  const tentRank = (i: number): number => {
    const h = current(i);
    return h === null ? 0 : -(inTent.get(h) ?? 0);
  };
  const tentOf = (i: number): number => (tentRank(i) === 0 ? -1 : (current(i) ?? -1));
  keepOrder.sort((a, b) => tentRank(a) - tentRank(b) || tentOf(a) - tentOf(b) || a - b);
  const occupants = new Map<number, number>();
  const placed = tiers.map(() => 0);
  const out: Array<number | null> = [];
  for (let i = 0; i < residents; i++) out.push(null);
  const settle = (i: number, home: number, t: number): void => {
    out[i] = home;
    occupants.set(home, (occupants.get(home) ?? 0) + 1);
    placed[t] += 1;
  };
  // Before any house stands the tents stay within one of each other: all may
  // keep the even share, and only as many as there are people over hold one more.
  const tentShare = tents > 0 ? Math.floor(need[TENT_TIER] / tents) : 0;
  let tentsOver = need[TENT_TIER] - tentShare * tents;
  const mayKeep = (home: number, t: number): boolean => {
    const held = occupants.get(home) ?? 0;
    if (t !== TENT_TIER || standing.length > 0) return held < most[t];
    if (held !== tentShare) return held < tentShare;
    if (tentsOver === 0) return false;
    tentsOver -= 1;
    return true;
  };
  // Keep everyone whose home is still in a tier with room and below its share.
  const moving: number[] = [];
  for (const i of keepOrder) {
    const home = current(i);
    const t = home === null ? undefined : tierOf.get(home);
    const open = t !== TENT_TIER || openTents.has(home!);
    if (home !== null && t !== undefined && open && placed[t] < need[t] && mayKeep(home, t)) settle(i, home, t);
    else moving.push(i);
  }
  // The rest go, in order, to the least crowded home of the best tier with
  // room (the first such home on a tie): from empty, a round-robin.
  moving.sort((a, b) => a - b);
  for (const i of moving) {
    const t = need.findIndex((n, k) => placed[k] < n);
    if (t < 0) break;
    const homes = t === TENT_TIER ? tiers[t].filter((h) => openTents.has(h)) : tiers[t];
    let best = homes[0];
    for (const home of homes) if ((occupants.get(home) ?? 0) < (occupants.get(best) ?? 0)) best = home;
    settle(i, best, t);
  }
  return out;
}

/** The camp as it stands: a tent is struck once nobody lives in it (`homes`
 *  holds each living villager's home index; tent i is home i). Fire,
 *  stockpile and spots stay: arrivals and the homeless still camp there. */
export function pitchedTents(camp: CampLayout, homes: ReadonlyArray<number | null>): CampLayout {
  const lived = new Set(homes);
  return { ...camp, tents: camp.tents.filter((_, i) => lived.has(i)) };
}

/** One villager's home index before and after the town spread its homes. */
export interface HomeMove {
  readonly from: number | null;
  readonly to: number | null;
  /** Died since the homes were last spread. */
  readonly dead: boolean;
}

/**
 * What `moves` did to the camp, for the chronicle: a line for the tents struck
 * and a line for the tents pitched, each with why and the first such tent.
 * Homes below `tents` are tents, the rest houses. Pure.
 */
export function campNews(moves: readonly HomeMove[], tents: number): Array<{ readonly tent: number; readonly text: string }> {
  const lived = (homes: ReadonlyArray<number | null>): Set<number> =>
    new Set(homes.filter((h): h is number => h !== null && h < tents));
  const before = lived(moves.map((m) => m.from));
  const after = lived(moves.map((m) => m.to));
  const struck = [...before].filter((t) => !after.has(t)).sort((a, b) => a - b);
  const pitched = [...after].filter((t) => !before.has(t)).sort((a, b) => a - b);
  const are = (n: number): string => (n === 1 ? 'A tent is' : `${n} tents are`);
  const people = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;
  const out: Array<{ tent: number; text: string }> = [];
  if (struck.length > 0) {
    const left = moves.filter((m) => m.from !== null && struck.includes(m.from));
    const alive = left.filter((m) => !m.dead);
    const toHouses = alive.flatMap((m) => (m.to !== null && m.to >= tents ? [m.to] : []));
    const toTents = alive.flatMap((m) => (m.to !== null && m.to < tents ? [m.to] : []));
    const homeless = alive.filter((m) => m.to === null).length;
    const died = left.length - alive.length;
    const why: string[] = [];
    /** `n` with who they are and what they do; short after the first. */
    const tell = (n: number, one: string, many: string, short = n === 1 ? one : many): void => {
      if (n > 0) why.push(why.length === 0 ? `${people(n)} ${n === 1 ? one : many}` : `${n} ${short}`);
    };
    const into = (homes: number[], one: string, many: string): void => {
      const where = new Set(homes).size === 1 ? one : many;
      tell(homes.length, `moves ${where}`, `move ${where}`, where);
    };
    into(toHouses, 'into a house', 'into houses');
    into(toTents, 'into another tent', 'into other tents');
    tell(homeless, 'is left without a home', 'are left without a home');
    tell(died, 'has died', 'have died');
    out.push({ tent: struck[0], text: `${are(struck.length)} struck: ${why.join(', ')}` });
  }
  if (pitched.length > 0) {
    const campers = moves.filter((m) => m.to !== null && pitched.includes(m.to)).length;
    out.push({ tent: pitched[0], text: `${are(pitched.length)} pitched: no house has room for ${people(campers)}` });
  }
  return out;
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

/** A camp chore: chop at the treeline or gather in the meadow. */
export type CampChore = 'chop' | 'gather';

/** Where a settler with no job does a camp chore (jobs.ts assignJobs). */
export interface CampChoreSite extends CampTile {
  readonly chore: CampChore;
}

/** Chore sites lie at least this Chebyshev distance from the fire: out past
 *  the bare clearing (ecology-trees CAMP_TREE_CLEARING_RADIUS, 6) and well
 *  clear of the camp ground, so the settlers visibly leave the tents. */
export const CAMP_CHORE_MIN_DISTANCE = 7;
/** How far out a chopper looks for a grove along its heading (the treeline
 *  edge, ecology-trees CAMP_TREELINE_EDGE, is 16). */
const CAMP_CHORE_MAX_DISTANCE = 16;
/** Gatherers work the meadow this far out, a little past the clearing. */
const GATHER_DISTANCE = 8;
/** Headings round the camp, opposite pairs first so the sites spread out
 *  however many there are: E, W, S, N, SE, NW, SW, NE. */
const CHORE_HEADINGS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1],
];

/**
 * Up to `count` chore sites round the camp `origin`, one per heading in turn
 * (going round again past eight): even turns chop, at the first grove tile
 * along the heading between CAMP_CHORE_MIN_DISTANCE and the treeline edge;
 * odd turns gather, on the first meadow tile (not grove) from
 * GATHER_DISTANCE out. A turn with no such tile takes the other chore, or
 * none. Each turn after the first eight swings its heading a step sideways,
 * so sites never repeat. Only `campable` tiles; distinct tiles. Pure and
 * deterministic.
 */
export function campChoreSites(
  origin: CampOrigin,
  options: { readonly count: number; readonly campable: (x: number, y: number) => boolean; readonly grove: (x: number, y: number) => boolean },
): CampChoreSite[] {
  const out: CampChoreSite[] = [];
  const taken = new Set<string>();
  const along = (dx: number, dy: number, side: number, from: number, ok: (x: number, y: number) => boolean): CampTile | null => {
    // The heading, shifted `side` tiles across it (perpendicular).
    const sx = -dy * side;
    const sy = dx * side;
    for (let r = from; r <= CAMP_CHORE_MAX_DISTANCE; r++) {
      const x = origin.x + dx * r + sx;
      const y = origin.y + dy * r + sy;
      if (Math.max(Math.abs(x - origin.x), Math.abs(y - origin.y)) < CAMP_CHORE_MIN_DISTANCE) continue;
      if (taken.has(`${x},${y}`) || !options.campable(x, y) || !ok(x, y)) continue;
      return { x, y };
    }
    return null;
  };
  const chop = (dx: number, dy: number, side: number): CampTile | null => along(dx, dy, side, CAMP_CHORE_MIN_DISTANCE, options.grove);
  const gather = (dx: number, dy: number, side: number): CampTile | null =>
    along(dx, dy, side, GATHER_DISTANCE, (x, y) => !options.grove(x, y));
  // Bounded: a few laps round the headings, so a camp hemmed in by water
  // returns fewer sites rather than searching forever.
  const turns = CHORE_HEADINGS.length * 4;
  for (let i = 0; i < turns && out.length < options.count; i++) {
    const [dx, dy] = CHORE_HEADINGS[i % CHORE_HEADINGS.length];
    const lap = Math.floor(i / CHORE_HEADINGS.length);
    const side = lap % 2 === 0 ? lap : -lap;
    const wantChop = i % 2 === 0;
    let chore: CampChore = wantChop ? 'chop' : 'gather';
    let tile = wantChop ? chop(dx, dy, side) : gather(dx, dy, side);
    if (tile === null) {
      chore = wantChop ? 'gather' : 'chop';
      tile = wantChop ? gather(dx, dy, side) : chop(dx, dy, side);
    }
    if (tile === null) continue;
    taken.add(`${tile.x},${tile.y}`);
    out.push({ ...tile, chore });
  }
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
