import * as PIXI from 'pixi.js';
import simData from '../../../data/sim.json';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import type { DrawCommand } from '../frame.js';
import type { ArtLookup, ArtManifest } from '../art.js';
import { buildingFootprint, placeholderSpecs } from '../atlas.js';
import { HALF_TH, HALF_TW } from '../iso.js';
import { BUILDING_ENTITY_ID_OFFSET } from '../sim-feed.js';
import { gameClockLabel } from '../hud.js';
import { snowLine } from '../terrain-tiles.js';
import { groundSnowCover } from './weather.js';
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

/** Daylight over snow: winter's cool white. Spring's green daylight turns the
 *  near-white snow tile mint, so an early-spring snowpack read as green grass. */
const SNOW_DAY = SEASON_DAY[3];

/** Share of the map's elevation range the ground art shows under snow (0..1),
 *  the same snow line terrain-tiles draws. */
function snowedShare(sky: RenderClimate): number {
  return clamp01(1 - snowLine(groundSnowCover(sky)));
}

/** World tint (0xRRGGBB) at game minute `t` on a day with `sky`, in season
 *  `season` (0..3, SEASONS order). Daylight blends toward snow light as much
 *  of the ground as lies under snow. */
export function lightTint(t: number, sky: RenderClimate, season: number): number {
  const d = daylight(t, sky);
  const s = d * d * (3 - 2 * d); // smoothstep: soft edges to the twilight ramp
  const day = pack(mix(SEASON_DAY[((season % 4) + 4) % 4], SNOW_DAY, snowedShare(sky)));
  const base = pack(mix(NIGHT, day, s));
  // Peaks mid-twilight, zero in full day and full night.
  const glow = (1 - Math.abs(2 * d - 1)) * TWILIGHT_GLOW_STRENGTH;
  const lit = mix(base, TWILIGHT_GLOW, glow);
  const rain = Number.isFinite(sky.precipitation) ? clamp01(sky.precipitation / OVERCAST_FULL_MM) : 0;
  const dim = 1 - OVERCAST_DIM * rain;
  return pack(lit.map((c) => c * dim));
}

/** Window light at game minute `t`: 0 while the day is bright, lamps coming
 *  on through dusk (half lit at sunset), 1 from the end of twilight on. */
export function windowGlow(t: number, sky: Pick<RenderClimate, 'sunrise' | 'sunset'>): number {
  return clamp01(1.5 - 2 * daylight(t, sky));
}

const HOUSE_CAPACITY: number = simData.settlement.houseCapacity;
const HOUSING: ReadonlySet<string> = new Set(simData.buildings.filter((b) => b.category === 'housing').map((b) => b.id));
/** Built houses people live in: storm damage does not empty a house (the sim
 *  keeps damaged buildings working, sim/jobs.ts WORKING). */
const LIVED_IN_STAGES: ReadonlySet<string> = new Set(['active', 'damaged']);

/** Ids of the houses people live in: the town's `population` fills the built
 *  houses in build (render) order, `houseCapacity` each; sites under
 *  construction and non-housing buildings never count. The sim does not
 *  assign homes, so this is the renderer's stand-in for occupancy. */
export function occupiedHouses(state: Pick<SimRenderState, 'population' | 'buildings'>): Set<number> {
  const out = new Set<number>();
  let left = Number.isFinite(state.population) ? state.population : 0;
  for (const b of state.buildings) {
    if (left <= 0) break;
    if (!HOUSING.has(b.typeId) || !LIVED_IN_STAGES.has(b.stage)) continue;
    out.add(b.id);
    left -= HOUSE_CAPACITY;
  }
  return out;
}

/** One lit window, in screen px, keyed `window:<building id>:<n>`. */
export interface LitWindow {
  key: string;
  x: number;
  y: number;
  /** 0..1 (windowGlow). */
  strength: number;
}

/** Window centres sit this many px (zoom 1) above the wall's ground line. */
const WINDOW_RAISE_PX = 9;
/** A tent's door glow sits lower: it has no wall to speak of. */
const DOOR_RAISE_PX = 5;

/** Window centres (a tent's door opening) on the house art, in frame pixels.
 *  Every stage and season of a house is an edit of the same drawing on the
 *  same canvas, so one set of pixels per type fits them all. The art faces the
 *  viewer and is narrower than its footprint: the footprint's walls are not
 *  where its windows are. */
const ART_WINDOWS: Readonly<Record<string, ReadonlyArray<readonly [number, number]>>> = {
  tent: [[32, 51]],
  woodenHouse: [[75, 90]],
  stoneHouse: [[38, 89], [90, 89]],
  tavern: [[52, 88], [89, 84]],
};

/** Window centres as screen offsets (zoom 1) from the draw command's (x, y),
 *  the top-left of the building's origin tile: the art's own windows, or on
 *  the placeholder box (or art not measured above) the wall middles. */
function windowOffsets(cmd: DrawCommand, typeId: string): Array<[number, number]> {
  const drawn = cmd.texture !== cmd.placeholder ? ART_WINDOWS[typeId] : undefined;
  if (drawn) return drawn.map(([px, py]) => [px - cmd.anchor[0], py - cmd.anchor[1]]);
  return wallOffsets(typeId).map(([dx, dy]) => [dx + HALF_TW, dy + HALF_TH]);
}

/** Offsets (zoom 1) from the origin tile's centre: the middle of each front
 *  wall of a w x h footprint, or a single door on the front corner of a 1x1. */
function wallOffsets(typeId: string): Array<[number, number]> {
  const { w, h } = buildingFootprint(typeId);
  if (w === 1 && h === 1) return [[0, HALF_TH - DOOR_RAISE_PX]];
  // Footprint corners relative to the origin tile centre (2:1 iso).
  const left = [-h * HALF_TW, (h - 1) * HALF_TH];
  const front = [(w - h) * HALF_TW, (w + h - 1) * HALF_TH];
  const right = [w * HALF_TW, (w - 1) * HALF_TH];
  const mid = (a: number[], b: number[]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - WINDOW_RAISE_PX];
  return [mid(left, front), mid(front, right)];
}

const SPEC_SIZE = new Map(placeholderSpecs().map((s) => [s.name, { w: s.w, h: s.h }] as const));

/** Frame size (zoom 1) of the sprite `cmd` draws: its sheet rectangle, else
 *  the art entry's frame, else the placeholder's size; null when unknown. */
function spriteSize(cmd: DrawCommand, art: ArtLookup | null): { w: number; h: number } | null {
  if (cmd.frame) return cmd.frame;
  const entry = cmd.texture !== cmd.placeholder ? art?.entry(cmd.texture) : null;
  if (entry) return { w: entry.frameData.frameWidth, h: entry.frameData.frameHeight };
  return SPEC_SIZE.get(cmd.placeholder) ?? null;
}

/** Screen grid cell (px) the occlusion test buckets windows into. */
const CELL = 64;

/** Whether the sprite `cmd` draws is opaque at its frame pixel (fx, fy). */
export type OpaqueAt = (cmd: DrawCommand, fx: number, fy: number) => boolean;

/** The windows of every visible lived-in house, and of a building serving
 *  guests (the tavern), at the state's time of day; empty in daylight. Follows the frame's draw commands, so it tracks the camera.
 *  The glow is drawn above the depth-sorted world, so a window is dropped
 *  when an entity sprite drawn after its house (in front of it: a tree, a
 *  villager, another building) is opaque over it. `opaque` reads the
 *  sprite's pixels; without it the sprite's whole box counts as opaque. */
export function litWindows(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
  art: ArtLookup | null = null,
  opaque: OpaqueAt = () => true,
): LitWindow[] {
  const strength = windowGlow(state.timeOfDay, state.climate);
  if (strength <= 0) return [];
  const occupied = occupiedHouses(state);
  const byEntity = new Map<number, { id: number; typeId: string }>();
  state.buildings.forEach((b, index) => {
    if (b.serving || occupied.has(b.id)) byEntity.set(BUILDING_ENTITY_ID_OFFSET + index, b);
  });
  if (byEntity.size === 0) return [];
  const out: Array<LitWindow & { hidden?: boolean }> = [];
  const cells = new Map<string, Array<LitWindow & { hidden?: boolean }>>();
  for (const cmd of commands) {
    if (cmd.kind !== 'entity') continue;
    // Anything drawn now is in front of every window already placed.
    if (cells.size > 0) {
      const size = spriteSize(cmd, art);
      if (size) {
        const x0 = cmd.x - cmd.anchor[0] * zoom;
        const y0 = cmd.y - cmd.anchor[1] * zoom;
        const x1 = x0 + size.w * zoom;
        const y1 = y0 + size.h * zoom;
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
          for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
            for (const w of cells.get(`${cx},${cy}`) ?? []) {
              if (w.hidden || w.x < x0 || w.x >= x1 || w.y < y0 || w.y >= y1) continue;
              if (opaque(cmd, Math.floor((w.x - x0) / zoom), Math.floor((w.y - y0) / zoom))) w.hidden = true;
            }
          }
        }
      }
    }
    if (cmd.entityKind !== 'building' || cmd.id === undefined) continue;
    const b = byEntity.get(cmd.id);
    if (!b) continue;
    windowOffsets(cmd, b.typeId).forEach(([dx, dy], n) => {
      const w = { key: `window:${b.id}:${n}`, x: cmd.x + dx * zoom, y: cmd.y + dy * zoom, strength };
      out.push(w);
      const k = `${Math.floor(w.x / CELL)},${Math.floor(w.y / CELL)}`;
      const bucket = cells.get(k);
      if (bucket) bucket.push(w);
      else cells.set(k, [w]);
    });
  }
  return out.filter((w) => !w.hidden).map(({ key, x, y, strength: s }) => ({ key, x, y, strength: s }));
}

/** Pixels at or below this alpha let window light through. */
const SEE_THROUGH_ALPHA = 64;

/** Alpha of loaded art sheets, read back once per sheet, for the window
 *  occlusion test. Sprites it cannot read (placeholders, art not loaded)
 *  count as opaque over their whole box. */
class ArtAlpha {
  private readonly sheets = new WeakMap<object, { w: number; h: number; data: Uint8ClampedArray } | null>();

  private read(source: PIXI.TextureSource): { w: number; h: number; data: Uint8ClampedArray } | null {
    if (this.sheets.has(source)) return this.sheets.get(source)!;
    let out: { w: number; h: number; data: Uint8ClampedArray } | null = null;
    try {
      const w = source.pixelWidth;
      const h = source.pixelHeight;
      const canvas = new OffscreenCanvas(w, h);
      const g = canvas.getContext('2d', { willReadFrequently: true });
      if (g) {
        g.drawImage(source.resource as CanvasImageSource, 0, 0);
        out = { w, h, data: g.getImageData(0, 0, w, h).data };
      }
    } catch {
      out = null;
    }
    this.sheets.set(source, out);
    return out;
  }

  sampler(art: ArtManifest | null): OpaqueAt {
    return (cmd, fx, fy) => {
      if (!art || cmd.texture === cmd.placeholder) return true;
      const texture = art.textureSync(cmd.texture);
      const sheet = texture ? this.read(texture.source) : null;
      if (!sheet) return true;
      const sx = (cmd.frame?.x ?? 0) + fx;
      const sy = (cmd.frame?.y ?? 0) + fy;
      if (sx < 0 || sy < (texture?.trim?.y ?? 0) || sx >= sheet.w || sy >= sheet.h) return false;
      return sheet.data[(sy * sheet.w + sx) * 4 + 3] > SEE_THROUGH_ALPHA;
    };
  }
}

/** Warm lamplight: a bright pane and a soft halo around it. */
const WINDOW_CORE = 0xffd27a;
const WINDOW_HALO = 0xff9a3c;

/** Where the lighting reads the sim's latest render state (the SimFeed). */
export interface RenderStateSource {
  readonly latest: SimRenderState | null;
}

/** Tints the world container every frame from the latest sim state, and
 *  draws lit windows on a layer just above it (outside the tint, so the
 *  lamplight stays warm against the blue night). */
export class LightingSystem implements RendererSystem {
  readonly name = 'lighting';
  private windows: PIXI.Graphics | null = null;
  private lit = 0;
  private readonly alpha = new ArtAlpha();

  constructor(private readonly source: RenderStateSource) {}

  onInit(ctx: RendererContext): void {
    const g = new PIXI.Graphics();
    g.eventMode = 'none';
    // Directly above the world, below weather and any later overlay.
    const at = ctx.stage.getChildIndex(ctx.worldContainer) + 1;
    ctx.stage.addChildAt(g, at);
    this.windows = g;
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[] = []): void {
    const s = this.source.latest;
    if (!s) return;
    ctx.worldContainer.tint = lightTint(s.timeOfDay, s.climate, s.season);
    const g = this.windows;
    if (!g) return;
    g.clear();
    const zoom = ctx.camera.state.zoom;
    const art = ctx.artReady ? ctx.art : null;
    const windows = litWindows(s, commands, zoom, art, this.alpha.sampler(art));
    this.lit = windows.length;
    // A floor on the size keeps the panes readable on the zoomed-out town.
    const pw = Math.max(3, 2 * zoom);
    const ph = Math.max(4, 3 * zoom);
    const halo = Math.max(8, 5 * zoom);
    for (const w of windows) {
      g.circle(w.x, w.y, halo);
      g.fill({ color: WINDOW_HALO, alpha: 0.28 * w.strength });
      g.rect(Math.round(w.x - pw / 2), Math.round(w.y - ph / 2), pw, ph);
      g.fill({ color: WINDOW_CORE, alpha: 0.95 * w.strength });
    }
  }

  onDestroy(): void {
    this.windows?.destroy();
    this.windows = null;
  }

  onOverlay(): string[] {
    const s = this.source.latest;
    if (!s) return [];
    const { sunrise, sunset } = s.climate;
    const clock = gameClockLabel;
    return [`light ${lightPhase(s.timeOfDay, s.climate)} ${clock(s.timeOfDay)}  sunrise ${clock(sunrise)}  sunset ${clock(sunset)}  ${this.lit} windows lit`];
  }
}
