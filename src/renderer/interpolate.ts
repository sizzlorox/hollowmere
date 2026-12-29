/**
 * Smooth movement between sim ticks.
 *
 * The worker sends whole-tile positions as its clock ticks; drawing them as
 * they arrive makes villagers and animals hop. A `Glide` remembers, per sprite
 * key, where the entity is currently drawn and slides it toward each new tile
 * at the pace the tiles arrive, so motion reads as walking.
 *
 * Pure and DOM-free: callers pass the clock in, so it is unit tested headless.
 */
import { BASE_TICKS_PER_SECOND } from '../worker/pacing.js';
import { standBeside } from './stand-beside.js';

/** How long one villager/animal step takes to draw at most: one sim tick at
 *  1x (250 ms). Faster speeds post tiles more often and each step glides in
 *  the time since the previous one, so the sprite never falls behind. The frame
 *  renderer and the follow camera both glide with it, so the camera keeps the
 *  sprite centred. */
export const GLIDE_MS = 1000 / BASE_TICKS_PER_SECOND;

/** A longer move than this (tiles) is no walk but a load or a new world: snap.
 *  At 1x it is four seconds of walking, so the backlog of a page that got no
 *  frames for a second or two is walked off, not teleported across. */
const WALK_SNAP_TILES = 16;
/** A walker is never drawn further than this behind its tile: on a page too
 *  slow to walk every tile it keeps the villager's pace from there on. More
 *  than the backlog of several stalls in a row, which is walked off. */
const MAX_LAG_TILES = 3 * WALK_SNAP_TILES;
/** When steps arrive about as fast as frames (10x and up), a tile that itself
 *  moves further than this in one step is drawn there (100x: 6-7 a frame). */
const FAST_SNAP_TILES = 4;
/** Steps arriving at least this far apart (ms) are watched as walking: 250 at
 *  1x, 83 at 3x. 10x posts one every 25. */
const WALK_INTERVAL_MS = 40;
/** A walker that fell behind hurries at most this many tiles per interval. */
const CATCH_UP_TILES = 3;
/** How far behind a walker under a load still keeps its own pace; the further
 *  behind than this, the faster it goes. */
const SLOW_WALK_TILES = 1.5;
/** Furthest a walker is drawn from where the previous frame drew it, however
 *  late this frame is, on top of its tile's own {@link pace}. */
const MAX_FRAME_TILES = 0.9;
/** Steps in a row that say how fast a tile moves (see {@link pace}). */
const LEAP_WINDOW = 4;
/** A step this long (ms) after the one before it is a stall's backlog, or 1x:
 *  it says nothing about a tile that moves several tiles a frame. */
const PACE_GAP_MS = 150;

/** The glide every system draws villagers and animals with; systems that must
 *  agree on where a sprite is (sprite, load, ring, camera) each keep one. */
export function walkGlide(): Glide {
  return new Glide(GLIDE_MS, FAST_SNAP_TILES, WALK_SNAP_TILES, standBeside.draw);
}

export interface GlidePoint {
  x: number;
  y: number;
}

interface Track {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  start: number;
  /** This step's glide time (ms). */
  duration: number;
  /** Sim ticks this step takes the mover. */
  stepTicks: number;
  /** Where the last call drew it. */
  drawnX: number;
  drawnY: number;
  /** How far the tile moved in each of its last LEAP_WINDOW steps. */
  leaps: number[];
}

/** Tiles a step the tile keeps moving, when that is more than one: a walker
 *  slower than this would fall behind without bound. 0 otherwise. The smallest
 *  of the latest steps, so one backlog packet is no pace. */
function pace(t: Track): number {
  const least = Math.min(...t.leaps);
  return least > 1 ? least : 0;
}

/** Arrival gaps the glide time is the mean of. */
const GAP_WINDOW = 3;
/** Arrival gaps a walker's pace is judged over. A page that stalled reads its
 *  unread packets a frame apart (two queued, one with the backlog, then the
 *  next tick: worker/stream-flow.ts), so a few short gaps in a row are no sign
 *  of 10x. Such a burst is three gaps long; 10x fills six in 150 ms. */
const PACE_WINDOW = 6;

export class Glide {
  private readonly tracks = new Map<string, Track>();
  /** When the latest step (of any key) arrived; null before the first. */
  private lastArrival: number | null = null;
  /** The last PACE_WINDOW gaps between arrivals (ms, each at most durationMs),
   *  oldest first. A walker's start out as 1x gaps, so a burst in a fresh page
   *  is not taken for 10x either. */
  private readonly gaps: number[];
  /** Mean of the last GAP_WINDOW {@link gaps}: how long the stream takes to post a step, so how
   *  long a step glides. Not the latest gap: a late post followed by an
   *  on-time one leaves a short gap, and gliding a step in it dashes the
   *  sprite a tile in a frame. Not the median either: a page that stalls twice
   *  sees two short gaps in three. A walker takes the mean of all the gaps
   *  when that is longer: slowing down shows within three arrivals, speeding
   *  up only once it can be no burst (the sprite hurries meanwhile). */
  private interval: number;
  /** Whether the latest arrival came more than PACE_GAP_MS after the last. */
  private late = true;

  /**
   * @param durationMs longest one move takes to draw (the 1x tick interval);
   *        a step that arrives sooner after the previous one glides in that
   *        shorter time, so a walk keeps pace with the tiles at any speed
   * @param snapDistance a move longer than this many tiles (load, new world,
   *        respawn) snaps instead of sliding across the map
   * @param walkSnapDistance set for walkers: a sprite hurries after its tile,
   *        never a tile in one frame, unless the tile itself moves more than
   *        this in one step. That is while steps arrive slowly enough to
   *        watch (WALK_INTERVAL_MS); past that speed the limit on what the
   *        tile moves is `snapDistance`. null: off
   * @param draw where a mover that has glided to a point is drawn; the glide
   *        itself goes on from the point (stand-beside.ts). Default: right there
   */
  constructor(
    private readonly durationMs: number,
    private readonly snapDistance = 4,
    private readonly walkSnapDistance: number | null = null,
    private readonly draw: (p: GlidePoint) => GlidePoint = (p) => p,
  ) {
    this.interval = durationMs;
    this.gaps = walkSnapDistance === null ? [] : Array<number>(PACE_WINDOW).fill(durationMs);
  }

  /** Number of entities currently tracked. */
  get size(): number {
    return this.tracks.size;
  }

  /** Whether every tracked entity was last drawn arrived on its tile. */
  get atRest(): boolean {
    for (const t of this.tracks.values()) if (t.drawnX !== t.toX || t.drawnY !== t.toY) return false;
    return true;
  }

  /** Every tracked key, at the point it had glided to when last drawn. */
  lastDrawn(): Array<GlidePoint & { key: string }> {
    return Array.from(this.tracks, ([key, t]) => ({ key, x: t.drawnX, y: t.drawnY }));
  }

  /** Where to draw `key` at time `now`, given it is on tile (tx, ty) and a step
   *  takes it `stepTicks` sim ticks: more than one under a load. */
  at(key: string, tx: number, ty: number, now: number, stepTicks = 1): GlidePoint {
    return this.draw(this.glided(key, tx, ty, now, stepTicks));
  }

  /** How far `key` has glided at time `now`. */
  private glided(key: string, tx: number, ty: number, now: number, stepTicks: number): GlidePoint {
    const track = this.tracks.get(key);
    if (!track) {
      this.tracks.set(key, {
        fromX: tx,
        fromY: ty,
        toX: tx,
        toY: ty,
        start: now,
        duration: this.durationMs,
        stepTicks,
        drawnX: tx,
        drawnY: ty,
        leaps: Array<number>(LEAP_WINDOW).fill(0),
      });
      return { x: tx, y: ty };
    }
    const moved = track.toX !== tx || track.toY !== ty;
    if (moved) this.arrived(now);
    const here = this.advance(track, now);
    if (moved) {
      if (this.snaps(track, here, tx, ty)) {
        here.x = tx;
        here.y = ty;
      }
      if (this.walkSnapDistance !== null) trail(here, tx, ty);
      track.leaps.shift();
      track.leaps.push(this.late ? 0 : Math.max(Math.abs(tx - track.toX), Math.abs(ty - track.toY)));
      track.toX = tx;
      track.toY = ty;
      track.stepTicks = stepTicks;
      this.restart(track, here, now);
    }
    track.drawnX = here.x;
    track.drawnY = here.y;
    return here;
  }

  /** A step arrived at `now`. Steps seen in the same frame share one arrival;
   *  the interval is measured between frames that saw a step, so at 3x a step
   *  glides in a third of the 1x time and the sprite keeps up instead of
   *  lagging into a snap. */
  private arrived(now: number): void {
    if (now === this.lastArrival) return;
    this.late = this.lastArrival === null || now - this.lastArrival > PACE_GAP_MS;
    if (this.lastArrival !== null) {
      this.gaps.push(Math.min(this.durationMs, Math.max(0, now - this.lastArrival)));
      if (this.gaps.length > PACE_WINDOW) this.gaps.shift();
      const latest = meanOfLast(this.gaps, GAP_WINDOW);
      this.interval = this.walkSnapDistance === null ? latest : Math.max(latest, meanOfLast(this.gaps, PACE_WINDOW));
    }
    this.lastArrival = now;
  }

  /** Forget every key not in `active` (entities that died or left view). */
  prune(active: ReadonlySet<string>): void {
    for (const key of this.tracks.keys()) {
      if (!active.has(key)) this.tracks.delete(key);
    }
  }

  /** Whether the move to (tx, ty) of a sprite drawn at `here` is too long to
   *  draw. A walker is judged on how far its tile itself moved: one that only
   *  fell behind its tile (the player just sped up, stalls whose lag added up)
   *  hurries after it, however far that is. */
  private snaps(t: Track, here: GlidePoint, tx: number, ty: number): boolean {
    if (this.walkSnapDistance === null)
      return Math.max(Math.abs(tx - here.x), Math.abs(ty - here.y)) > this.snapDistance;
    const leap = Math.max(Math.abs(tx - t.toX), Math.abs(ty - t.toY));
    return leap > (this.watchable() ? this.walkSnapDistance : this.snapDistance);
  }

  /** Whether steps arrive slowly enough to watch a sprite walk each one. */
  private watchable(): boolean {
    return this.walkSnapDistance !== null && this.interval >= WALK_INTERVAL_MS;
  }

  /** Glide on to the track's tile from `here`. */
  private restart(t: Track, here: GlidePoint, now: number): void {
    t.fromX = here.x;
    t.fromY = here.y;
    t.start = now;
    const behind = Math.hypot(t.toX - here.x, t.toY - here.y);
    // Under a load the next step comes on a whole tick, so up to
    // ceil(stepTicks) later: arriving sooner would be a stop on every tile.
    const slow =
      t.stepTicks > 1 ? Math.max(Math.ceil(t.stepTicks), t.stepTicks * Math.min(behind, SLOW_WALK_TILES)) : 1;
    t.duration =
      this.walkSnapDistance === null
        ? this.interval
        : this.interval * Math.max(slow, behind / Math.max(CATCH_UP_TILES, pace(t) + MAX_FRAME_TILES));
  }

  /** Where the glide has got to at `now`. A frame so late that the sprite
   *  would skip ahead moves it MAX_FRAME_TILES, and it glides on from there. */
  private advance(t: Track, now: number): GlidePoint {
    const p = position(t, now);
    if (!this.watchable()) return p;
    const dx = p.x - t.drawnX;
    const dy = p.y - t.drawnY;
    const step = Math.hypot(dx, dy);
    const most = MAX_FRAME_TILES + pace(t);
    if (step <= most) return p;
    const here = { x: t.drawnX + (dx / step) * most, y: t.drawnY + (dy / step) * most };
    this.restart(t, here, now);
    return here;
  }
}

/** Pull `here` up to MAX_LAG_TILES behind the tile (tx, ty), if further. */
function trail(here: GlidePoint, tx: number, ty: number): void {
  const behind = Math.hypot(tx - here.x, ty - here.y);
  if (behind <= MAX_LAG_TILES) return;
  const keep = MAX_LAG_TILES / behind;
  here.x = tx - (tx - here.x) * keep;
  here.y = ty - (ty - here.y) * keep;
}

/** Mean of the last `count` of `values` (of all, when there are fewer). */
function meanOfLast(values: readonly number[], count: number): number {
  const from = Math.max(0, values.length - count);
  let sum = 0;
  for (let i = from; i < values.length; i++) sum += values[i]!;
  return sum / (values.length - from);
}

function position(t: Track, now: number): GlidePoint {
  const k = t.duration <= 0 ? 1 : Math.min(1, Math.max(0, (now - t.start) / t.duration));
  if (k >= 1) return { x: t.toX, y: t.toY };
  return { x: t.fromX + (t.toX - t.fromX) * k, y: t.fromY + (t.toY - t.fromY) * k };
}

/** What a {@link MotionProbe} measured since its last reset. */
export interface MotionReport {
  /** Frames drawn. */
  frames: number;
  /** Largest distance (tiles, straight line) one sprite moved between two
   *  consecutive frames it was drawn in. */
  maxJump: number;
  /** The sprite that made it; null when nothing moved. */
  maxJumpKey: string | null;
  /** How long (ms) the frame of that jump took after the one before it; null
   *  when nothing moved or the caller passed no clock. A long frame means the
   *  page stalled; a short one means the sprite itself dashed. */
  maxJumpFrameMs: number | null;
  /** Total tiles walked by every sprite, summed frame to frame. */
  walked: number;
}

/**
 * Measures how far drawn sprites move between consecutive rendered frames,
 * in tiles: a villager that walks moves a fraction of a tile a frame, one that
 * teleports jumps several. A sprite missing from the previous frame (asleep
 * indoors, newly born, just culled) is not compared. Call begin(), see() for
 * every drawn mover, then end() once per frame.
 */
export class MotionProbe {
  private last = new Map<string, number>();
  private next = new Map<string, number>();
  private lastX: number[] = [];
  private lastY: number[] = [];
  private nextX: number[] = [];
  private nextY: number[] = [];
  private result: MotionReport = emptyReport();
  /** When the previous and the current frame began (ms); null without a clock. */
  private lastNow: number | null = null;
  private frameMs: number | null = null;

  /** @param now the frame's clock (ms), so a jump reports its frame time */
  begin(now?: number): void {
    this.frameMs = now !== undefined && this.lastNow !== null ? now - this.lastNow : null;
    this.lastNow = now ?? null;
    this.next.clear();
    this.nextX.length = 0;
    this.nextY.length = 0;
  }

  see(key: string, x: number, y: number): void {
    const i = this.last.get(key);
    if (i !== undefined) {
      const d = Math.hypot(x - this.lastX[i]!, y - this.lastY[i]!);
      this.result.walked += d;
      if (d > this.result.maxJump) {
        this.result.maxJump = d;
        this.result.maxJumpKey = key;
        this.result.maxJumpFrameMs = this.frameMs;
      }
    }
    this.next.set(key, this.nextX.length);
    this.nextX.push(x);
    this.nextY.push(y);
  }

  end(): void {
    this.result.frames++;
    [this.last, this.next] = [this.next, this.last];
    [this.lastX, this.nextX] = [this.nextX, this.lastX];
    [this.lastY, this.nextY] = [this.nextY, this.lastY];
  }

  report(): MotionReport {
    return { ...this.result };
  }

  /** Start a new measuring window; the next frame is compared with nothing. */
  reset(): void {
    this.last.clear();
    this.lastX.length = 0;
    this.lastY.length = 0;
    this.lastNow = null;
    this.result = emptyReport();
  }
}

function emptyReport(): MotionReport {
  return { frames: 0, maxJump: 0, maxJumpKey: null, maxJumpFrameMs: null, walked: 0 };
}
