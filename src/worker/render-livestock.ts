/**
 * The settlers' herd as drawable animals.
 *
 * The economy keeps livestock as head counts per pasture (sheep, cattle,
 * chickens, pigs: data/sim.json livestock), with no tile of their own, so the
 * town's own animals were never drawn. This module gives each head a stable
 * render id and a place: a pen of clear land by the first standing pasture
 * building, else by the camp, where the animal walks a tile at a time to a
 * new spot every few game hours, grazes in between, and lies still at night.
 *
 * Positions are a pure function of the game tick and the pen (no sim state is
 * changed); the pen is remembered per settlement so it does not move while it
 * stays clear. No worker state is read here (render-state.ts liveHerd feeds
 * it), so the renderer can import isLivestockId.
 */
import simData from '../../data/sim.json';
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
  return id >= LIVESTOCK_ID_BASE && id < LIVESTOCK_ID_BASE + LIVESTOCK_SPECIES.length * LIVESTOCK_ID_STRIDE;
}

/** Pen size in tiles: one tile per head of a full pasture (maxAnimalsPerPasture). */
export const PEN_W = 5;
export const PEN_H = 4;
/** How far (tiles, Chebyshev) from its anchor the pen may lie. */
const PEN_REACH = 10;

/** A rectangle of world tiles, top-left (x, y). */
export interface Pen {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The herd's daily round: it walks and grazes from DAWN to DUSK (game
 *  minutes) and rests in between. */
const DAWN = 6 * 60;
const DUSK = 20 * 60;
const ACTIVE_PER_DAY = DUSK - DAWN;
/** A head picks a new spot in the pen every SLOT active ticks and walks to it
 *  one tile per STEP ticks (at most (PEN_W - 1) + (PEN_H - 1) steps, so it
 *  arrives well inside the slot and grazes the rest). */
const SLOT = 180;
const STEP = 20;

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

/** The tile in `pen` head `id` heads for in slot `slot`. */
function spot(id: number, slot: number, pen: Pen): { x: number; y: number } {
  const i = Math.floor(hash01(id, slot) * pen.w * pen.h);
  return { x: pen.x + (i % pen.w), y: pen.y + Math.floor(i / pen.w) };
}

/** Active (daylight) ticks the herd has lived by `tick`: stands still from
 *  dusk to dawn, so the walk resumes in the morning where it stopped. */
function activeTicks(tick: number): number {
  const day = Math.floor(tick / TICKS_PER_DAY);
  const minute = tick - day * TICKS_PER_DAY;
  return day * ACTIVE_PER_DAY + Math.max(0, Math.min(ACTIVE_PER_DAY, minute - DAWN));
}

/** Where head `id` is at `tick` and what it is doing. */
function headAt(id: number, pen: Pen, tick: number): { x: number; y: number; state: HerdAnimal['state'] } {
  // Each head runs its slots out of step with the others.
  const t = activeTicks(tick) + Math.floor(hash01(id, -1) * SLOT);
  const slot = Math.floor(t / SLOT);
  const from = spot(id, slot - 1, pen);
  const to = spot(id, slot, pen);
  // Along x first, then along y: one tile per STEP ticks.
  const inSlot = t - slot * SLOT;
  const steps = Math.floor(inSlot / STEP);
  const distX = Math.abs(to.x - from.x);
  const alongX = Math.min(steps, distX);
  const alongY = Math.min(steps - alongX, Math.abs(to.y - from.y));
  const x = from.x + Math.sign(to.x - from.x) * alongX;
  const y = from.y + Math.sign(to.y - from.y) * alongY;
  const minute = tick % TICKS_PER_DAY;
  if (minute < DAWN || minute >= DUSK) return { x, y, state: 'rest' };
  // Walking from its first step until the step that arrives is over (the
  // renderer glides it in): drawn walking only when it moved in the last STEP
  // ticks, so not at dawn before the first step of a walk paused at dusk.
  const walk = distX + Math.abs(to.y - from.y);
  const sinceStep = inSlot - steps * STEP;
  const steppedToday = minute - DAWN >= sinceStep;
  return { x, y, state: steps >= 1 && steps <= walk && steppedToday ? 'wander' : 'feed' };
}

/** Every head of `herd` in `pen` at `tick`, species in data order. */
export function herdAnimals(herd: ReadonlyMap<string, number>, pen: Pen, tick: number): HerdAnimal[] {
  const out: HerdAnimal[] = [];
  const homeX = pen.x + Math.floor(pen.w / 2);
  const homeY = pen.y + Math.floor(pen.h / 2);
  LIVESTOCK_SPECIES.forEach((species, s) => {
    const n = Math.min(herd.get(species) ?? 0, LIVESTOCK_ID_STRIDE);
    for (let k = 0; k < n; k++) {
      const id = LIVESTOCK_ID_BASE + s * LIVESTOCK_ID_STRIDE + k;
      out.push({ id, species, ...headAt(id, pen, tick), sex: k % 2 === 0 ? 'female' : 'male', homeX, homeY });
    }
  });
  return out;
}

/** What may not lie under the pen: anything built, the camp, fields, roads. */
export interface PenGround {
  world: World;
  /** Occupied tiles as "x,y". */
  occupied: ReadonlySet<string>;
  /** True when a tree stands on (x, y): a pen in the open is preferred. */
  tree: (x: number, y: number) => boolean;
}

/** True when every tile of `pen` is dry land nothing else stands on. */
export function penClear(pen: Pen, ground: PenGround): boolean {
  for (let y = pen.y; y < pen.y + pen.h; y++) {
    for (let x = pen.x; x < pen.x + pen.w; x++) {
      const t = ground.world.getTile(x, y);
      if (!t || t.terrain === 'water' || t.river || t.lake) return false;
      if (ground.occupied.has(`${x},${y}`)) return false;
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

/** The clear pen nearest `anchor` with the fewest trees on it (ties: the
 *  nearer, then the first in scan order), keeping to the band of screen rows
 *  around the anchor the opening view shows when it can; null when none fits. */
export function choosePen(anchor: { x: number; y: number }, ground: PenGround): Pen | null {
  let best: Pen | null = null;
  let bestScore = Infinity;
  for (let oy = anchor.y - PEN_REACH; oy <= anchor.y + PEN_REACH - PEN_H + 1; oy++) {
    for (let ox = anchor.x - PEN_REACH; ox <= anchor.x + PEN_REACH - PEN_W + 1; ox++) {
      const pen = { x: ox, y: oy, w: PEN_W, h: PEN_H };
      if (!penClear(pen, ground)) continue;
      let trees = 0;
      for (let y = oy; y < oy + PEN_H; y++) for (let x = ox; x < ox + PEN_W; x++) if (ground.tree(x, y)) trees++;
      const dist = Math.max(Math.abs(ox + PEN_W / 2 - anchor.x), Math.abs(oy + PEN_H / 2 - anchor.y));
      const down = ox + PEN_W - 1 + (oy + PEN_H - 1) - (anchor.x + anchor.y);
      const up = anchor.x + anchor.y - (ox + oy);
      const offView = down > PEN_MAX_DOWN || up > PEN_MAX_UP;
      const score = (offView ? 10_000 : 0) + trees * 100 + dist;
      if (score < bestScore) {
        best = pen;
        bestScore = score;
      }
    }
  }
  return best;
}

/** The pen last chosen, per settlement and anchor. */
let remembered: { owner: object; anchor: string; pen: Pen | null } | null = null;

/** The herd's pen for `owner` (the settlement): the remembered one while its
 *  anchor is the same and it stays clear, else a new choice. */
export function penFor(owner: object, anchor: { x: number; y: number }, ground: PenGround): Pen | null {
  const key = `${anchor.x},${anchor.y}`;
  if (remembered && remembered.owner === owner && remembered.anchor === key) {
    if (remembered.pen && penClear(remembered.pen, ground)) return remembered.pen;
  }
  const pen = choosePen(anchor, ground);
  remembered = { owner, anchor: key, pen };
  return pen;
}
