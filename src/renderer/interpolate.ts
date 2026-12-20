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

/** How long one villager/animal step takes to draw at most: one sim tick at
 *  1x (250 ms). Faster speeds post tiles more often and each step glides in
 *  the time since the previous one, so the sprite never falls behind. The frame
 *  renderer and the follow camera both glide with it, so the camera keeps the
 *  sprite centred. */
export const GLIDE_MS = 1000 / BASE_TICKS_PER_SECOND;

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
}

/** Arrival gaps the glide time is the median of. */
const GAP_WINDOW = 3;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export class Glide {
  private readonly tracks = new Map<string, Track>();
  /** When the latest step (of any key) arrived; null before the first. */
  private lastArrival: number | null = null;
  /** The last few gaps between arrivals (ms), oldest first. */
  private readonly gaps: number[] = [];
  /** Median of {@link gaps}, capped at durationMs: how long the stream takes
   *  to post a step, so how long a step glides. A median, not the latest gap:
   *  one late post followed by an on-time one (a busy main thread, a late
   *  worker timer) leaves a single short gap, and gliding a step in it dashes
   *  the sprite a tile in a frame. A real speed change moves the median
   *  within two arrivals. */
  private interval: number;

  /**
   * @param durationMs longest one move takes to draw (the 1x tick interval);
   *        a step that arrives sooner after the previous one glides in that
   *        shorter time, so a walk keeps pace with the tiles at any speed
   * @param snapDistance a move longer than this many tiles (load, new world,
   *        respawn) snaps instead of sliding across the map
   */
  constructor(
    private readonly durationMs: number,
    private readonly snapDistance = 4,
  ) {
    this.interval = durationMs;
  }

  /** Number of entities currently tracked. */
  get size(): number {
    return this.tracks.size;
  }

  /** Where to draw `key` at time `now`, given it is on tile (tx, ty). */
  at(key: string, tx: number, ty: number, now: number): GlidePoint {
    const track = this.tracks.get(key);
    if (!track) {
      this.tracks.set(key, { fromX: tx, fromY: ty, toX: tx, toY: ty, start: now, duration: this.durationMs });
      return { x: tx, y: ty };
    }
    if (track.toX !== tx || track.toY !== ty) {
      const here = this.position(track, now);
      if (Math.max(Math.abs(tx - here.x), Math.abs(ty - here.y)) > this.snapDistance) {
        here.x = tx;
        here.y = ty;
      }
      track.fromX = here.x;
      track.fromY = here.y;
      track.toX = tx;
      track.toY = ty;
      track.start = now;
      track.duration = this.arrived(now);
    }
    return this.position(track, now);
  }

  /** A step arrived at `now`: the glide time for it. Steps seen in the same
   *  frame share one arrival; the interval is measured between frames that
   *  saw a step, so at 3x a step glides in a third of the 1x time and the
   *  sprite keeps up instead of lagging into a snap. */
  private arrived(now: number): number {
    if (now !== this.lastArrival) {
      if (this.lastArrival !== null) {
        this.gaps.push(Math.max(0, now - this.lastArrival));
        if (this.gaps.length > GAP_WINDOW) this.gaps.shift();
        this.interval = Math.min(this.durationMs, median(this.gaps));
      }
      this.lastArrival = now;
    }
    return this.interval;
  }

  /** Forget every key not in `active` (entities that died or left view). */
  prune(active: ReadonlySet<string>): void {
    for (const key of this.tracks.keys()) {
      if (!active.has(key)) this.tracks.delete(key);
    }
  }

  private position(t: Track, now: number): GlidePoint {
    const k = t.duration <= 0 ? 1 : Math.min(1, Math.max(0, (now - t.start) / t.duration));
    if (k >= 1) return { x: t.toX, y: t.toY };
    return { x: t.fromX + (t.toX - t.fromX) * k, y: t.fromY + (t.toY - t.fromY) * k };
  }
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
