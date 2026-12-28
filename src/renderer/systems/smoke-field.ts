/**
 * The smoke puffs of every chimney and the campfire: where each one is and how
 * faint it has become. Small see-through puffs that rise, drift with the wind
 * and fade. Pure: no PixiJS; effects.ts finds the emitters and draws the puffs.
 */
import { TICKS_PER_DAY } from '../../sim/config.js';
import type { CameraState } from '../camera.js';
import { HALF_TH, HALF_TW } from '../iso.js';

/** Hard cap on live smoke puffs, whatever the town size. */
export const MAX_SMOKE_PUFFS = 600;
/** Puffs per second per chimney: few enough to see each one rise; more
 *  overlap into a solid column. */
const PUFFS_PER_SECOND = 2.5;
/** Seconds a puff lives. */
const PUFF_LIFE_S = 3;
/** Slowest rise in screen px per second at zoom 1. A puff's whole life lifts
 *  it less than a villager's height (tests/renderer/smoke-plume.test.ts). */
const RISE_PX_S = 8;
/** Drift in screen px per second per unit of wind at zoom 1. */
const WIND_PX_S = 8;
/** Smallest puff radius at birth in screen px at zoom 1 (puffs swell 2.5x
 *  as they age), for the drawn stand-in. */
const PUFF_RADIUS_PX = 1.5;
/** Opacity of a newborn puff: the world shows through even fresh smoke. */
const PUFF_ALPHA = 0.5;

/** Opacity of a puff `life01` (0 born .. 1 gone) through its life. */
export function puffAlpha(life01: number): number {
  return PUFF_ALPHA * (1 - life01);
}

/** Shade laid over the puffs while snow lies: pale smoke vanishes against
 *  snow but for its rim, so there it is a darker wood-smoke grey. */
const SMOKE_ON_SNOW = 0x8c9198;

/** The tint of the smoke puffs over ground drawn with `snowCover`. */
export function smokeTint(snowCover: number): number {
  return snowCover > 0 ? SMOKE_ON_SNOW : 0xffffff;
}

/** A point in screen pixels where an effect starts, keyed by what emits it. */
export interface Emitter {
  key: string;
  x: number;
  y: number;
}

export interface SmokePuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds lived. */
  age: number;
  /** Radius in screen px at birth. */
  size: number;
}

/** Where the camera puts the world: the screen point of world tile (0, 0)
 *  and the zoom. Puffs are kept in screen px, so the field re-places them by
 *  this when the camera pans or zooms: smoke stays over its chimney. */
export interface SmokeViewport {
  x: number;
  y: number;
  zoom: number;
}

/** The smoke viewport of a camera at `camera` on a screenW x screenH canvas:
 *  the same (unrounded) projection frame-floor places every sprite with. */
export function smokeView(camera: CameraState, screenW: number, screenH: number): SmokeViewport {
  return {
    x: screenW / 2 - (camera.x - camera.y) * HALF_TW * camera.zoom,
    y: screenH / 2 - (camera.x + camera.y) * HALF_TH * camera.zoom,
    zoom: camera.zoom,
  };
}

/** World-tile wind (dx, dy) as a screen-space direction (2:1 iso). */
export function windToScreen(wind: { dx: number; dy: number }): { x: number; y: number } {
  return { x: wind.dx - wind.dy, y: (wind.dx + wind.dy) / 2 };
}

/** window.Hollowmere.smoke(): where this frame's smoke starts and its live
 *  puffs, in canvas px, for scripts/check-smoke.mjs. */
export function publishSmoke(field: SmokeField, emitters: ReadonlyArray<Emitter>, zoom: number): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { Hollowmere?: Record<string, unknown> };
  w.Hollowmere ??= {};
  w.Hollowmere.smoke = () => ({ zoom, emitters, puffs: field.puffs() });
}

/** Small seeded PRNG (mulberry32): puff scatter is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pooled chimney smoke. Headless: EffectsSystem draws it. */
export class SmokeField {
  private readonly pool: SmokePuff[] = [];
  private live = 0;
  private readonly random: () => number;
  /** Fractional puffs owed per chimney key. */
  private readonly owed = new Map<string, number>();
  /** The camera the live puffs were placed under (null: never told). */
  private view: SmokeViewport | null = null;
  /** The sim tick last shown (null: never told). */
  private tick: number | null = null;

  constructor(
    seed: number,
    private readonly zoom = 1,
  ) {
    this.random = mulberry32(seed);
  }

  get active(): number {
    return this.live;
  }

  /** Copies of the live puffs. */
  puffs(): SmokePuff[] {
    return this.pool.slice(0, this.live).map((p) => ({ ...p }));
  }

  forEachLive(fn: (p: SmokePuff, life01: number) => void): void {
    for (let i = 0; i < this.live; i++) fn(this.pool[i], this.pool[i].age / PUFF_LIFE_S);
  }

  /** The world now shown is at sim tick `tick`. When its clock went back or
   *  skipped a day (a save loaded, a date opened) the puffs in the air belong
   *  to another moment: they go, and what smokes now starts with a whole plume. */
  at(tick: number): void {
    const since = tick - (this.tick ?? tick);
    this.tick = tick;
    if (since >= 0 && since < TICKS_PER_DAY) return;
    this.live = 0;
    this.owed.clear();
  }

  /** Advance by `dtMs`: age and move live puffs, retire dead ones, and emit
   *  new puffs from each chimney in `emitters`. */
  update(
    emitters: ReadonlyArray<Emitter>,
    wind: { dx: number; dy: number },
    dtMs: number,
    zoom = this.zoom,
    view: SmokeViewport | null = null,
  ): void {
    if (view) this.follow(view);
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 100) / 1000 : 0;
    for (let i = 0; i < this.live;) {
      const p = this.pool[i];
      p.age += dt;
      if (p.age >= PUFF_LIFE_S) {
        // Swap-remove into the parked tail.
        this.live -= 1;
        this.pool[i] = this.pool[this.live];
        this.pool[this.live] = p;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      i++;
    }
    const w = windToScreen(wind);
    const keys = new Set<string>();
    for (const e of emitters) {
      keys.add(e.key);
      if (!this.owed.has(e.key)) this.prewarm(e, w, zoom);
      let owed = (this.owed.get(e.key) ?? this.random()) + PUFFS_PER_SECOND * dt;
      while (owed >= 1 && this.live < MAX_SMOKE_PUFFS) {
        owed -= 1;
        this.spawn(e, w, zoom);
      }
      this.owed.set(e.key, Math.min(owed, 1));
    }
    for (const k of [...this.owed.keys()]) if (!keys.has(k)) this.owed.delete(k);
  }

  /** The camera moved since the last update: carry every live puff with the
   *  world (pan by the origin's shift, scale about it by the zoom change), so
   *  a plume stays over its chimney instead of hanging where it was on screen
   *  while the town slides away under it. */
  private follow(view: SmokeViewport): void {
    const was = this.view;
    this.view = { ...view };
    if (!was || (was.x === view.x && was.y === view.y && was.zoom === view.zoom)) return;
    const k = was.zoom > 0 && view.zoom > 0 ? view.zoom / was.zoom : 1;
    for (let i = 0; i < this.live; i++) {
      const p = this.pool[i];
      p.x = view.x + (p.x - was.x) * k;
      p.y = view.y + (p.y - was.y) * k;
      p.vx *= k;
      p.vy *= k;
      p.size *= k;
    }
  }

  /** A chimney seen for the first time (page just opened, house scrolled into
   *  view) has been smoking all along: give it a whole plume of puffs at every
   *  age at once instead of growing one from nothing. */
  private prewarm(e: Emitter, w: { x: number; y: number }, zoom: number): void {
    const n = Math.round(PUFFS_PER_SECOND * PUFF_LIFE_S);
    for (let k = 0; k < n && this.live < MAX_SMOKE_PUFFS; k++) {
      const p = this.spawn(e, w, zoom);
      p.age = ((k + 0.5) / n) * PUFF_LIFE_S;
      p.x += p.vx * p.age;
      p.y += p.vy * p.age;
    }
  }

  private spawn(e: Emitter, w: { x: number; y: number }, zoom: number): SmokePuff {
    if (this.pool.length <= this.live) this.pool.push({ x: 0, y: 0, vx: 0, vy: 0, age: 0, size: 1 });
    const p = this.pool[this.live];
    this.live += 1;
    p.x = e.x + (this.random() - 0.5) * 2 * zoom;
    p.y = e.y;
    p.vx = (w.x * WIND_PX_S + (this.random() - 0.5) * 4) * zoom;
    p.vy = (-RISE_PX_S + w.y * WIND_PX_S * 0.25 - this.random() * 2) * zoom;
    p.age = 0;
    p.size = (PUFF_RADIUS_PX + this.random()) * zoom;
    return p;
  }
}
