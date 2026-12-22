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

/** A longer move than this (tiles) is no walk but a load or a new world: snap.
 *  At 1x it is four seconds of walking, so the backlog of a page that got no
 *  frames for a second or two is walked off, not teleported across. */
const WALK_SNAP_TILES = 16;
/** The same limit when steps arrive about as fast as frames (10x and up): a
 *  villager covers tiles in a frame there, so catching up slowly only lags. */
const FAST_SNAP_TILES = 4;
/** Steps arriving at least this far apart (ms) are watched as walking: 250 at
 *  1x, 83 at 3x. 10x posts one every 25. */
const WALK_INTERVAL_MS = 40;
/** A walker that fell behind hurries at most this many tiles per interval. */
const CATCH_UP_TILES = 3;
/** Furthest a walker is drawn from where the previous frame drew it, however
 *  late this frame is. */
const MAX_FRAME_TILES = 0.9;

/** The glide every system draws villagers and animals with; systems that must
 *  agree on where a sprite is (sprite, load, ring, camera) each keep one. */
export function walkGlide(): Glide {
  return new Glide(GLIDE_MS, FAST_SNAP_TILES, WALK_SNAP_TILES);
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
  /** Where the last call drew it. */
  drawnX: number;
  drawnY: number;
}

/** Arrival gaps the glide time is the mean of. */
const GAP_WINDOW = 3;

export class Glide {
  private readonly tracks = new Map<string, Track>();
  /** When the latest step (of any key) arrived; null before the first. */
  private lastArrival: number | null = null;
  /** The last few gaps between arrivals (ms, each at most durationMs), oldest
   *  first. */
  private readonly gaps: number[] = [];
  /** Mean of {@link gaps}: how long the stream takes to post a step, so how
   *  long a step glides. Not the latest gap: a late post followed by an
   *  on-time one leaves a short gap, and gliding a step in it dashes the
   *  sprite a tile in a frame. Not the median either: a page that stalls twice
   *  sees two short gaps in three. A real speed change shows within three
   *  arrivals. */
  private interval: number;

  /**
   * @param durationMs longest one move takes to draw (the 1x tick interval);
   *        a step that arrives sooner after the previous one glides in that
   *        shorter time, so a walk keeps pace with the tiles at any speed
   * @param snapDistance a move longer than this many tiles (load, new world,
   *        respawn) snaps instead of sliding across the map
   * @param walkSnapDistance the same limit while steps arrive slowly enough to
   *        watch (WALK_INTERVAL_MS). Setting it makes a sprite that fell
   *        behind hurry after its tile, never a tile in one frame; null: off
   */
  constructor(
    private readonly durationMs: number,
    private readonly snapDistance = 4,
    private readonly walkSnapDistance: number | null = null,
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
      this.tracks.set(key, {
        fromX: tx, fromY: ty, toX: tx, toY: ty, start: now, duration: this.durationMs, drawnX: tx, drawnY: ty,
      });
      return { x: tx, y: ty };
    }
    const moved = track.toX !== tx || track.toY !== ty;
    if (moved) this.arrived(now);
    const here = this.advance(track, now);
    if (moved) {
      const limit = this.hurries() ? this.walkSnapDistance! : this.snapDistance;
      if (Math.max(Math.abs(tx - here.x), Math.abs(ty - here.y)) > limit) {
        here.x = tx;
        here.y = ty;
      }
      track.toX = tx;
      track.toY = ty;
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
    if (this.lastArrival !== null) {
      this.gaps.push(Math.min(this.durationMs, Math.max(0, now - this.lastArrival)));
      if (this.gaps.length > GAP_WINDOW) this.gaps.shift();
      this.interval = this.gaps.reduce((sum, gap) => sum + gap, 0) / this.gaps.length;
    }
    this.lastArrival = now;
  }

  /** Forget every key not in `active` (entities that died or left view). */
  prune(active: ReadonlySet<string>): void {
    for (const key of this.tracks.keys()) {
      if (!active.has(key)) this.tracks.delete(key);
    }
  }

  /** Whether a sprite that fell behind walks after its tile (see constructor). */
  private hurries(): boolean {
    return this.walkSnapDistance !== null && this.interval >= WALK_INTERVAL_MS;
  }

  /** Glide on to the track's tile from `here`. */
  private restart(t: Track, here: GlidePoint, now: number): void {
    t.fromX = here.x;
    t.fromY = here.y;
    t.start = now;
    const behind = Math.hypot(t.toX - here.x, t.toY - here.y);
    t.duration = this.hurries() ? this.interval * Math.max(1, behind / CATCH_UP_TILES) : this.interval;
  }

  /** Where the glide has got to at `now`. A frame so late that the sprite
   *  would skip ahead moves it MAX_FRAME_TILES, and it glides on from there. */
  private advance(t: Track, now: number): GlidePoint {
    const p = position(t, now);
    if (!this.hurries()) return p;
    const dx = p.x - t.drawnX;
    const dy = p.y - t.drawnY;
    const step = Math.hypot(dx, dy);
    if (step <= MAX_FRAME_TILES) return p;
    const here = { x: t.drawnX + (dx / step) * MAX_FRAME_TILES, y: t.drawnY + (dy / step) * MAX_FRAME_TILES };
    this.restart(t, here, now);
    return here;
  }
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
