/**
 * The settlers' herd as drawable animals.
 *
 * The economy keeps livestock as head counts per pasture (sheep, cattle,
 * chickens, pigs: data/sim.json livestock), with no tile of their own, so the
 * town's own animals were never drawn. This module gives each head a stable
 * render id and a daily round on two grounds of clear land by the first
 * standing pasture building, else by the camp: a pen, where the herd spends
 * the night lying still, and a pasture a tile or two beside it. After dawn
 * each head walks out, a tile at a time, to graze on the pasture, moving to a
 * new spot every couple of game hours; in the late afternoon it walks home and
 * is back in the pen before night.
 *
 * Positions are a pure function of the game tick and the grounds (no sim
 * state is changed); the grounds are remembered per settlement so they do not
 * move while they stay clear. No worker state is read here (render-state.ts
 * liveHerd feeds it), so the renderer can import isLivestockId.
 */
import simData from '../../data/sim.json';
import { tileKey } from '../sim/position.js';
import { remember } from '../sim/remember.js';
import type { World } from '../sim/worldgen.js';
import { TICKS_PER_DAY } from '../sim/config.js';

/** Herd ids start here: far above any ecology animal id, so the two never
 *  collide in the render stream, the sprite keys or the inspector. */
export const LIVESTOCK_ID_BASE = 1_000_000_000;
/** Ids per species: species `s`, head `k` has id BASE + s * STRIDE + k. */
const LIVESTOCK_ID_STRIDE = 100_000;
/** Livestock species in data order: the id of a head never changes. */
export const LIVESTOCK_SPECIES: readonly string[] = simData.livestock.species.map((s) => s.id);

/** True for a herd animal's render id (false for ecology animals). */
export function isLivestockId(id: number): boolean {
  return id >= LIVESTOCK_ID_BASE && id < LIVESTOCK_ID_BASE + LIVESTOCK_ID_STRIDE * LIVESTOCK_SPECIES.length;
}

/** Pen size in tiles: one tile per head of a full pasture (maxAnimalsPerPasture). */
export const PEN_W = 5;
export const PEN_H = 4;
/** Pasture size in tiles: room to spread out and graze. */
export const PASTURE_W = 6;
export const PASTURE_H = 5;
/** Open tiles between pen and pasture, so the two read as separate grounds;
 *  at most PASTURE_GAP_MAX keeps the walk home well inside the evening. */
const PASTURE_GAP_MIN = 1;
const PASTURE_GAP_MAX = 2;
/** How far (tiles, Chebyshev) from its anchor the pen may lie. */
const PEN_REACH = 10;

/** A rectangle of world tiles, top-left (x, y). */
export interface Pen {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the herd lives: the pen it sleeps in and the pasture it grazes on
 *  (null when no clear land fits one: the herd then grazes in the pen). */
export interface HerdGrounds {
  pen: Pen;
  pasture: Pen | null;
}

/** The herd's day, in game minutes. Before DAWN it lies in the pen; each head
 *  leaves within LEAVE_SPREAD minutes after DAWN, grazes, starts home within
 *  HOME_SPREAD minutes after HOMEWARD (first finishing the walk it is on,
 *  then standing TURN minutes), and lies down once home after DUSK. The
 *  longest walk between the grounds ((PEN_W + PASTURE_GAP_MAX + PASTURE_W - 1)
 *  + (PEN_H + PASTURE_GAP_MAX + PASTURE_H - 1) = 22 tiles at STEP) takes under
 *  three hours, so every head is out by 10:00, and home and lying down by
 *  21:50 at the latest (17:15, a 9-tile walk across the pasture, TURN, 22
 *  tiles home and the last step's STEP). */
const DAWN = 6 * 60;
const DUSK = 20 * 60;
const LEAVE_SPREAD = 60;
const HOMEWARD = 16 * 60 + 45;
const HOME_SPREAD = 30;
/** Game minutes per tile walked. */
const STEP = 8;
/** Minutes a head stands before turning for home: with the first step home
 *  STEP later, a head that turns back over the tile it just walked onto has
 *  stood there over half an hour, so it never seems to walk without moving. */
const TURN = 3 * STEP;
/** Minutes a head grazes at one spot before moving on: GRAZE plus up to
 *  GRAZE_SPREAD, so the herd does not move in step. */
const GRAZE = 100;
const GRAZE_SPREAD = 80;
/** Draw keys per head and day: pasture spot k uses k and its grazing time
 *  SLOTS + k (a day out holds well under SLOTS spots), then the night spot,
 *  the leaving and the homeward times. */
const SLOTS = 24;
const NIGHT_KEY = 60;
const LEAVE_KEY = 61;
const HOME_KEY = 62;

/** One drawn herd animal, as a render animal plus its pen centre (home). */
export interface HerdAnimal {
  id: number;
  species: string;
  x: number;
  y: number;
  state: 'wander' | 'feed' | 'rest';
  sex: 'female' | 'male';
  homeX: number;
  homeY: number;
}

/** Head counts per species summed over every pasture. */
export function herdCounts(pastures: ReadonlyArray<{ animals: ReadonlyMap<string, number> }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of pastures) for (const [sp, n] of p.animals) if (n > 0) out.set(sp, (out.get(sp) ?? 0) + n);
  return out;
}

/** 32-bit mix of two integers to [0, 1). */
function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Head `id`'s draw `key` (0..63) on day `day`, in [0, 1). */
function draw(id: number, day: number, key: number): number {
  return hash01(id, Math.imul(day, 64) + key);
}

/** The tile of `area` head `id` heads for with draw `key` on `day`. */
function spot(id: number, day: number, key: number, area: Pen): { x: number; y: number } {
  const i = Math.floor(draw(id, day, key) * area.w * area.h);
  return { x: area.x + (i % area.w), y: area.y + Math.floor(i / area.w) };
}

type Tile = { x: number; y: number };

/** `steps` tiles along the walk from `from` to `to`: along x first, then y. */
function along(from: Tile, to: Tile, steps: number): Tile {
  const s = Math.max(0, steps);
  const alongX = Math.min(s, Math.abs(to.x - from.x));
  const alongY = Math.min(s - alongX, Math.abs(to.y - from.y));
  return { x: from.x + Math.sign(to.x - from.x) * alongX, y: from.y + Math.sign(to.y - from.y) * alongY };
}

function distance(a: Tile, b: Tile): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** A walk from `from` to `to` begun at minute `start`, seen at minute `now`:
 *  where the head is, and whether it stepped within the last STEP minutes
 *  (the renderer glides it in, drawn walking). */
function walk(from: Tile, to: Tile, start: number, now: number): { at: Tile; walking: boolean } {
  const steps = Math.floor((now - start) / STEP);
  return { at: along(from, to, steps), walking: steps >= 1 && steps <= distance(from, to) };
}

/** One leg of a head's day: it set off from `from` at minute `t0` for `to`. */
interface Leg {
  from: Tile;
  to: Tile;
  t0: number;
}

/** The leg head `id` is on at `minute` of `day` while out grazing (from its
 *  leaving time on), having left the pen from `start`. */
function grazingLeg(id: number, day: number, area: Pen, start: Tile, leave: number, minute: number): Leg {
  let from = start;
  let t0 = leave;
  for (let k = 0; ; k++) {
    const to = spot(id, day, k, area);
    const end = t0 + distance(from, to) * STEP + GRAZE + Math.floor(draw(id, day, SLOTS + k) * GRAZE_SPREAD);
    if (minute < end || k === SLOTS - 1) return { from, to, t0 };
    from = to;
    t0 = end;
  }
}

/** Where head `id` is at `tick` and what it is doing. */
function headAt(id: number, grounds: HerdGrounds, tick: number): { x: number; y: number; state: HerdAnimal['state'] } {
  const { pen } = grounds;
  const area = grounds.pasture ?? pen;
  const day = Math.floor(tick / TICKS_PER_DAY);
  const minute = tick - day * TICKS_PER_DAY;
  const slept = spot(id, day - 1, NIGHT_KEY, pen);
  const leave = DAWN + Math.floor(draw(id, day, LEAVE_KEY) * LEAVE_SPREAD);
  if (minute < leave) return { ...slept, state: minute < DAWN ? 'rest' : 'feed' };
  const homeward = HOMEWARD + Math.floor(draw(id, day, HOME_KEY) * HOME_SPREAD);
  const leg = grazingLeg(id, day, area, slept, leave, Math.min(minute, homeward - 1));
  // It finishes the leg it is on when it is time to go home, and stands a
  // moment before it turns: never a step straight back the way it came.
  const turn = Math.max(homeward, leg.t0 + distance(leg.from, leg.to) * STEP + TURN);
  if (minute < turn) {
    const { at, walking } = walk(leg.from, leg.to, leg.t0, minute);
    return { ...at, state: walking ? 'wander' : 'feed' };
  }
  const { at, walking } = walk(leg.to, spot(id, day, NIGHT_KEY, pen), turn, minute);
  return { ...at, state: walking ? 'wander' : minute >= DUSK ? 'rest' : 'feed' };
}

/** Every head of `herd` on its `grounds` at `tick`, species in data order. */
export function herdAnimals(herd: ReadonlyMap<string, number>, grounds: HerdGrounds, tick: number): HerdAnimal[] {
  const out: HerdAnimal[] = [];
  const { pen } = grounds;
  const homeX = pen.x + Math.floor(pen.w / 2);
  const homeY = pen.y + Math.floor(pen.h / 2);
  LIVESTOCK_SPECIES.forEach((species, s) => {
    const n = Math.min(herd.get(species) ?? 0, LIVESTOCK_ID_STRIDE);
    for (let k = 0; k < n; k++) {
      const id = LIVESTOCK_ID_BASE + s * LIVESTOCK_ID_STRIDE + k;
      out.push({ id, species, ...headAt(id, grounds, tick), sex: k % 2 === 0 ? 'female' : 'male', homeX, homeY });
    }
  });
  return out;
}

/** What may not lie under the pen: anything built, the camp, fields, roads. */
export interface PenGround {
  world: World;
  /** Occupied tiles (tileKey). */
  occupied: ReadonlySet<number>;
  /** True when a tree stands on (x, y): a pen in the open is preferred. */
  tree: (x: number, y: number) => boolean;
}

/** True when every tile of `pen` is dry land nothing else stands on. */
export function penClear(pen: Pen, ground: PenGround): boolean {
  for (let y = pen.y; y < pen.y + pen.h; y++) {
    for (let x = pen.x; x < pen.x + pen.w; x++) {
      const t = ground.world.getTile(x, y);
      if (!t || t.terrain === 'water' || t.river || t.lake) return false;
      if (ground.occupied.has(tileKey(x, y))) return false;
    }
  }
  return true;
}

/** How far a pen's front corner may lie below its anchor on screen, in tile
 *  rows (x + y): the camera opens with the camp at 40% of the canvas height
 *  and the chronicle and statistics panels over the bottom 40%, so a pen
 *  further down is drawn under them. Upward there is more room. */
export const PEN_MAX_DOWN = 6;
export const PEN_MAX_UP = 12;
/** How far a pen's side corners may lie left or right of its anchor on
 *  screen, in tile columns (x - y): the opening view frames the buildings
 *  and villagers, not the herd, so a pen far to the side falls off its edge. */
export const PEN_MAX_SIDE = 8;

/** The cost of placing `rect` near `anchor`: 10 000 when it falls outside the
 *  screen rows and columns around the anchor the opening view shows, plus 100
 *  per tree on it. */
function placementCost(anchor: Tile, rect: Pen, ground: PenGround): number {
  let trees = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) if (ground.tree(x, y)) trees++;
  const down = rect.x + rect.w - 1 + (rect.y + rect.h - 1) - (anchor.x + anchor.y);
  const up = anchor.x + anchor.y - (rect.x + rect.y);
  const right = rect.x + rect.w - 1 - rect.y - (anchor.x - anchor.y);
  const left = anchor.x - anchor.y - (rect.x - (rect.y + rect.h - 1));
  const offView = down > PEN_MAX_DOWN || up > PEN_MAX_UP || right > PEN_MAX_SIDE || left > PEN_MAX_SIDE;
  return (offView ? 10_000 : 0) + trees * 100;
}

/** Chebyshev distance from `rect`'s centre to `p`. */
function centreDistance(rect: Pen, p: Tile): number {
  return Math.max(Math.abs(rect.x + rect.w / 2 - p.x), Math.abs(rect.y + rect.h / 2 - p.y));
}

/** The clear pen nearest `anchor` with the fewest trees on it (ties: the
 *  nearer, then the first in scan order), keeping to the band of screen rows
 *  around the anchor the opening view shows when it can; null when none fits. */
export function choosePen(anchor: Tile, ground: PenGround): Pen | null {
  let best: Pen | null = null;
  let bestScore = Infinity;
  for (let oy = anchor.y - PEN_REACH; oy <= anchor.y + PEN_REACH - PEN_H + 1; oy++) {
    for (let ox = anchor.x - PEN_REACH; ox <= anchor.x + PEN_REACH - PEN_W + 1; ox++) {
      const pen = { x: ox, y: oy, w: PEN_W, h: PEN_H };
      if (!penClear(pen, ground)) continue;
      const score = placementCost(anchor, pen, ground) + centreDistance(pen, anchor);
      if (score < bestScore) {
        best = pen;
        bestScore = score;
      }
    }
  }
  return best;
}

/** Open tiles between `a` and `b` (Chebyshev; 0 when they touch or overlap). */
function gapBetween(a: Pen, b: Pen): number {
  const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), 0);
  const gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h), 0);
  return Math.max(gx, gy);
}

/** The clear pasture beside `pen`, PASTURE_GAP_MIN..MAX tiles apart from it,
 *  with the fewest trees in the opening view (ties: the smaller gap, then
 *  nearer `anchor`, then the first in scan order); null when none fits. */
export function choosePasture(anchor: Tile, pen: Pen, ground: PenGround): Pen | null {
  let best: Pen | null = null;
  let bestScore = Infinity;
  for (let oy = pen.y - PASTURE_GAP_MAX - PASTURE_H; oy <= pen.y + pen.h + PASTURE_GAP_MAX; oy++) {
    for (let ox = pen.x - PASTURE_GAP_MAX - PASTURE_W; ox <= pen.x + pen.w + PASTURE_GAP_MAX; ox++) {
      const pasture = { x: ox, y: oy, w: PASTURE_W, h: PASTURE_H };
      const gap = gapBetween(pen, pasture);
      if (gap < PASTURE_GAP_MIN || gap > PASTURE_GAP_MAX) continue;
      if (!penClear(pasture, ground)) continue;
      const score = placementCost(anchor, pasture, ground) + gap * 20 + centreDistance(pasture, anchor);
      if (score < bestScore) {
        best = pasture;
        bestScore = score;
      }
    }
  }
  return best;
}

/** The grounds last chosen for `_owner` with its anchor at (_x, _y), to fill in. */
const choiceFor = remember((_owner: object, _x: number, _y: number): { grounds: HerdGrounds | null } => ({ grounds: null }));

/** The herd's grounds for `owner` (the settlement): the remembered ones while
 *  their anchor is the same and they stay clear, else a new choice (a pasture
 *  built over is chosen again beside the same pen). */
export function herdGroundsFor(owner: object, anchor: Tile, ground: PenGround): HerdGrounds | null {
  const choice = choiceFor(owner, anchor.x, anchor.y);
  const kept = choice.grounds;
  if (kept && penClear(kept.pen, ground)) {
    if (kept.pasture && !penClear(kept.pasture, ground)) kept.pasture = choosePasture(anchor, kept.pen, ground);
    return kept;
  }
  const pen = choosePen(anchor, ground);
  choice.grounds = pen ? { pen, pasture: choosePasture(anchor, pen, ground) } : null;
  return choice.grounds;
}
