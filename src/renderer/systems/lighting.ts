import type { RendererContext, RendererSystem } from '../Renderer.js';
import type { RenderClimate, SimRenderState } from '../../worker/render-state.js';

/**
 * Day/night lighting: tints the world container (every tile and sprite) from
 * the sim's time of day and today's sunrise/sunset, which follow the
 * season-varying day length of the climate system. Dawn and dusk glow warm,
 * night is a cool blue that is never fully black, each season has its own
 * daylight colour, and rain overcast dims the day. Pure presentation: reads
 * the latest render state, mutates no sim state.
 */

export type LightPhase = 'dawn' | 'day' | 'dusk' | 'night';

/** Twilight lasts this many game minutes either side of sunrise and sunset. */
const TWILIGHT_HALF_MINUTES = 60;
const NOON = 720;
/** Daylight colour per season (SEASONS order: spring, summer, autumn, winter). */
const SEASON_DAY: readonly number[] = [0xf4fff0, 0xfffbe6, 0xffe6c4, 0xe4ecff];
/** Moonlight: cool blue, bright enough that the world stays readable. */
const NIGHT = 0x7c8cd0;
/** Sunrise/sunset glow. */
const TWILIGHT_GLOW = 0xffa070;
/** How far the glow pulls the colour at the middle of twilight. */
const TWILIGHT_GLOW_STRENGTH = 0.5;
/** Heaviest rain (mm) for overcast, and how much it dims. */
const OVERCAST_FULL_MM = 5;
const OVERCAST_DIM = 0.18;
/** No tint channel ever goes below this: the world is never fully black. */
export const NIGHT_FLOOR = 0x50;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Light level at game minute `t`: 0 at night, 1 in full day, ramping
 *  linearly through twilight centred on sunrise and sunset. */
export function daylight(t: number, sky: Pick<RenderClimate, 'sunrise' | 'sunset'>): number {
  const span = 2 * TWILIGHT_HALF_MINUTES;
  const morning = (t - (sky.sunrise - TWILIGHT_HALF_MINUTES)) / span;
  const evening = (sky.sunset + TWILIGHT_HALF_MINUTES - t) / span;
  return clamp01(Math.min(morning, evening));
}

/** Which part of the day game minute `t` falls in. */
export function lightPhase(t: number, sky: Pick<RenderClimate, 'sunrise' | 'sunset'>): LightPhase {
  const d = daylight(t, sky);
  if (d <= 0) return 'night';
  if (d >= 1) return 'day';
  return t < NOON ? 'dawn' : 'dusk';
}

function mix(a: number, b: number, k: number): [number, number, number] {
  const ch = (c: number, shift: number) => (c >> shift) & 0xff;
  return [16, 8, 0].map((s) => ch(a, s) + (ch(b, s) - ch(a, s)) * k) as [number, number, number];
}

function pack(rgb: readonly number[]): number {
  return rgb.reduce((acc, c) => (acc << 8) | Math.round(Math.max(NIGHT_FLOOR, Math.min(255, c))), 0);
}

/** World tint (0xRRGGBB) at game minute `t` on a day with `sky`, in season
 *  `season` (0..3, SEASONS order). */
export function lightTint(t: number, sky: RenderClimate, season: number): number {
  const d = daylight(t, sky);
  const s = d * d * (3 - 2 * d); // smoothstep: soft edges to the twilight ramp
  const day = SEASON_DAY[((season % 4) + 4) % 4];
  const base = pack(mix(NIGHT, day, s));
  // Peaks mid-twilight, zero in full day and full night.
  const glow = (1 - Math.abs(2 * d - 1)) * TWILIGHT_GLOW_STRENGTH;
  const lit = mix(base, TWILIGHT_GLOW, glow);
  const rain = Number.isFinite(sky.precipitation) ? clamp01(sky.precipitation / OVERCAST_FULL_MM) : 0;
  const dim = 1 - OVERCAST_DIM * rain;
  return pack(lit.map((c) => c * dim));
}

/** Where the lighting reads the sim's latest render state (the SimFeed). */
export interface RenderStateSource {
  readonly latest: SimRenderState | null;
}

/** Tints the world container every frame from the latest sim state. */
export class LightingSystem implements RendererSystem {
  readonly name = 'lighting';

  constructor(private readonly source: RenderStateSource) {}

  onFrame(ctx: RendererContext): void {
    const s = this.source.latest;
    if (!s) return;
    ctx.worldContainer.tint = lightTint(s.timeOfDay, s.climate, s.season);
  }

  onOverlay(): string[] {
    const s = this.source.latest;
    if (!s) return [];
    const { sunrise, sunset } = s.climate;
    return [`light ${lightPhase(s.timeOfDay, s.climate)} ${clock(s.timeOfDay)}  sunrise ${clock(sunrise)}  sunset ${clock(sunset)}`];
  }
}

/** Game minute as HH:MM. */
function clock(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = Math.floor(minute % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
