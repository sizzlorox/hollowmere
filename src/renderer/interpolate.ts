/**
 * Smooth movement between sim ticks.
 *
 * The worker sends whole-tile positions a few times a second; drawing them as
 * they arrive makes villagers and animals hop. A `Glide` remembers, per sprite
 * key, where the entity is currently drawn and eases it toward each new tile
 * over `durationMs` (about one tick interval), so motion reads as walking.
 *
 * Pure and DOM-free: callers pass the clock in, so it is unit tested headless.
 */

/** How long one villager/animal step takes to draw: about one sim tick
 *  interval (sim-client posts a tick every 300 ms). The frame renderer and the
 *  follow camera both glide with it, so the camera keeps the sprite centred. */
export const GLIDE_MS = 300;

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
}

export class Glide {
  private readonly tracks = new Map<string, Track>();

  /**
   * @param durationMs how long one move takes to draw (match the tick interval)
   * @param snapDistance a move longer than this many tiles (load, new world,
   *        respawn) snaps instead of sliding across the map
   */
  constructor(
    private readonly durationMs: number,
    private readonly snapDistance = 4,
  ) {}

  /** Number of entities currently tracked. */
  get size(): number {
    return this.tracks.size;
  }

  /** Where to draw `key` at time `now`, given it is on tile (tx, ty). */
  at(key: string, tx: number, ty: number, now: number): GlidePoint {
    const track = this.tracks.get(key);
    if (!track) {
      this.tracks.set(key, { fromX: tx, fromY: ty, toX: tx, toY: ty, start: now });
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
    }
    return this.position(track, now);
  }

  /** Forget every key not in `active` (entities that died or left view). */
  prune(active: ReadonlySet<string>): void {
    for (const key of this.tracks.keys()) {
      if (!active.has(key)) this.tracks.delete(key);
    }
  }

  private position(t: Track, now: number): GlidePoint {
    const k = this.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (now - t.start) / this.durationMs));
    if (k >= 1) return { x: t.toX, y: t.toY };
    return { x: t.fromX + (t.toX - t.fromX) * k, y: t.fromY + (t.toY - t.fromY) * k };
  }
}
