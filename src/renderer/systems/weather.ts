import * as PIXI from 'pixi.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import type { RenderClimate } from '../../worker/render-state.js';
import type { RenderStateSource } from './lighting.js';

/**
 * Rain and snow: pooled particles in screen space, drawn above the world.
 * How many fall follows today's precipitation; snow instead of rain when the
 * temperature is below freezing. The particle pool never grows past
 * MAX_WEATHER_PARTICLES and is reused across showers, so a long storm
 * allocates nothing per frame. Pure presentation: reads the latest render
 * state, mutates no sim state.
 */

export type WeatherKind = 'none' | 'rain' | 'snow';

/** Hard cap on live particles, whatever the storm or screen size. */
export const MAX_WEATHER_PARTICLES = 1200;
/** Particles on a reference screen at the heaviest daily precipitation. */
const PARTICLES_AT_FULL = 420;
const FULL_PRECIPITATION_MM = 5;
const REFERENCE_AREA = 1280 * 720;
/** Flakes fall slowly, so a snowstorm needs more of them than rain to read
 *  as heavy. */
const SNOW_DENSITY = 2.2;

export interface WeatherParticle {
  x: number;
  y: number;
  /** Flake size in pixels (snow). */
  size: number;
  /** Pixels per second. */
  vx: number;
  vy: number;
}

/** What falls today. Snow at or below freezing, the same line at which the
 *  climate (src/sim/climate.ts) settles precipitation as snow cover. */
export function weatherKind(c: RenderClimate): WeatherKind {
  if (!(c.precipitation > 0)) return 'none';
  return c.temperature <= 0 ? 'snow' : 'rain';
}

/** Snow cover the ground art shows while snow is falling: the upper half of
 *  the terrain (terrain-tiles snowLine 0.5) turns white, so flakes never drift
 *  over an all-green map on a light flurry. */
export const FALLING_SNOW_DUSTING = 1;

/** Snow cover for the ground art: the climate's cover, raised to a dusting
 *  while snow falls. */
export function groundSnowCover(c: RenderClimate): number {
  const cover = Number.isFinite(c.snowCover) && c.snowCover > 0 ? c.snowCover : 0;
  return weatherKind(c) === 'snow' ? Math.max(cover, FALLING_SNOW_DUSTING) : cover;
}

/** Live particles wanted for `c` on a `w` x `h` screen: proportional to
 *  precipitation and screen area, at least one when anything falls, never
 *  more than MAX_WEATHER_PARTICLES. */
export function targetParticleCount(c: RenderClimate, w: number, h: number): number {
  if (weatherKind(c) === 'none' || !(w > 0) || !(h > 0)) return 0;
  const perScreen = PARTICLES_AT_FULL * (weatherKind(c) === 'snow' ? SNOW_DENSITY : 1);
  const n = (c.precipitation / FULL_PRECIPITATION_MM) * perScreen * ((w * h) / REFERENCE_AREA);
  return Math.min(MAX_WEATHER_PARTICLES, Math.max(1, Math.round(n)));
}

/** Small seeded PRNG (mulberry32): particle scatter is reproducible. */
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

function wrap(v: number, size: number): number {
  const r = ((v % size) + size) % size;
  return r >= size ? 0 : r;
}

/** The pooled particle field. Headless: WeatherSystem draws it. */
export class WeatherField {
  private readonly pool: WeatherParticle[] = [];
  private readonly random: () => number;
  private live = 0;
  private current: WeatherKind = 'none';

  constructor(seed: number) {
    this.random = mulberry32(seed);
  }

  /** Live particle count. */
  get active(): number {
    return this.live;
  }

  /** Particles ever allocated (live or parked). */
  get poolSize(): number {
    return this.pool.length;
  }

  get kind(): WeatherKind {
    return this.current;
  }

  /** The live particles (a copy of the list; the particles are the pooled objects). */
  particles(): WeatherParticle[] {
    return this.pool.slice(0, this.live);
  }

  /** Call `fn` for each live particle without allocating. */
  forEachLive(fn: (p: WeatherParticle) => void): void {
    for (let i = 0; i < this.live; i++) fn(this.pool[i]);
  }

  /** Advance by `dtMs` for climate `c` on a `w` x `h` screen. */
  update(c: RenderClimate, dtMs: number, w: number, h: number): void {
    const kind = weatherKind(c);
    const target = targetParticleCount(c, w, h);
    const kindChanged = kind !== this.current;
    this.current = kind;
    while (this.pool.length < target) this.pool.push({ x: 0, y: 0, size: 1, vx: 0, vy: 0 });
    for (let i = kindChanged ? 0 : this.live; i < target; i++) this.spawn(this.pool[i], kind, w, h);
    this.live = target;
    if (target === 0) return;
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 100) / 1000 : 0;
    for (let i = 0; i < this.live; i++) {
      const p = this.pool[i];
      p.x = wrap(p.x + p.vx * dt, w);
      p.y = wrap(p.y + p.vy * dt, h);
    }
  }

  private spawn(p: WeatherParticle, kind: WeatherKind, w: number, h: number): void {
    p.x = this.random() * w;
    p.y = this.random() * h;
    if (kind === 'snow') {
      p.vx = (this.random() - 0.5) * 40;
      p.vy = 40 + this.random() * 50;
      p.size = this.random() < 0.35 ? 3 : 2;
    } else {
      p.vx = -140 - this.random() * 40;
      p.vy = 900 + this.random() * 300;
    }
  }
}

const RAIN_COLOR = 0xb8c8e0;
const RAIN_ALPHA = 0.55;
/** Rain streak length in seconds of travel. */
const RAIN_STREAK_S = 0.018;
const SNOW_COLOR = 0xffffff;
const SNOW_ALPHA = 0.9;

/** Draws the weather field in screen space, above the world container. */
export class WeatherSystem implements RendererSystem {
  readonly name = 'weather';
  readonly field = new WeatherField(0x5eed);
  private graphics: PIXI.Graphics | null = null;

  constructor(private readonly source: RenderStateSource) {}

  onInit(ctx: RendererContext): void {
    this.graphics = new PIXI.Graphics();
    this.graphics.eventMode = 'none';
    ctx.stage.addChild(this.graphics);
  }

  onFrame(ctx: RendererContext): void {
    const g = this.graphics;
    const s = this.source.latest;
    if (!g || !s) return;
    this.field.update(s.climate, ctx.app.ticker.deltaMS, ctx.screenW, ctx.screenH);
    g.clear();
    if (this.field.kind === 'snow') {
      this.field.forEachLive((p) => g.rect(p.x, p.y, p.size, p.size));
      if (this.field.active > 0) g.fill({ color: SNOW_COLOR, alpha: SNOW_ALPHA });
    } else if (this.field.kind === 'rain') {
      this.field.forEachLive((p) => {
        g.moveTo(p.x, p.y);
        g.lineTo(p.x + p.vx * RAIN_STREAK_S, p.y + p.vy * RAIN_STREAK_S);
      });
      if (this.field.active > 0) g.stroke({ width: 1, color: RAIN_COLOR, alpha: RAIN_ALPHA });
    }
  }

  onOverlay(): string[] {
    const s = this.source.latest;
    if (!s) return [];
    const c = s.climate;
    return [
      `weather ${this.field.kind} (${this.field.active} particles)  ${c.temperature.toFixed(1)} C  ${c.precipitation.toFixed(1)} mm  snow ${c.snowCover.toFixed(1)}`,
    ];
  }

  onDestroy(): void {
    this.graphics?.destroy();
    this.graphics = null;
  }
}
