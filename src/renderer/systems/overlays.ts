import * as PIXI from 'pixi.js';
import { LAYER_ENTITY, type DrawCommand } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import { HALF_TH, HALF_TW, TILE_HEIGHT, TILE_WIDTH, depthKey } from '../iso.js';
import type { OverlayGrid, OverlayId } from '../../ui/types.js';

/**
 * Debug overlays: each active overlay is drawn as a translucent per-tile tint
 * over the visible floor diamonds, coloured by its own ramp. The per-tile
 * grids come from the worker (src/worker/overlay-grids.ts) on request; the
 * overlays panel toggles which are active. Pure presentation.
 */

/** Ramp colour stops (0xRRGGBB), low value first. Brightness rises steadily
 *  along most ramps so small differences still read over grass and forest. */
export const OVERLAY_RAMPS: Readonly<Record<OverlayId, readonly number[]>> = {
  fertility: [0x3a1808, 0xb06a20, 0xe8d040, 0xb8ff60],
  forestAge: [0xe8ffb0, 0x60b040, 0x104a20, 0x081808],
  temperature: [0x1830c0, 0x60b0f0, 0xf8f0d0, 0xf07030, 0xb01010],
  disease: [0x204020, 0xe0d040, 0xe06020, 0xa00060],
  pathHeatmap: [0x200840, 0x8a2070, 0xe85030, 0xfff070],
  jobDemand: [0x103850, 0x20a0a0, 0xe0e040, 0xff40a0],
  buildingCondition: [0xc01010, 0xe8a020, 0xe8e040, 0x30d050],
  councilSiteScoring: [0x2a0850, 0x3a5a9a, 0x20a090, 0xf8f030],
};

/** Tint value for a tile with nothing to show (left untinted). */
export const NO_TINT = -1;
/** How opaque an overlay tint is over the world. */
export const OVERLAY_ALPHA = 0.62;
/** Draw order of the overlay layer inside the world container. */
export const OVERLAY_Z = depthKey(0, 0, LAYER_ENTITY) - 0.5;
/** Tints are quantised to this many levels so tiles batch into few fills. */
const LEVELS = 32;

function lerpChannel(a: number, b: number, shift: number, k: number): number {
  const ca = (a >> shift) & 0xff;
  const cb = (b >> shift) & 0xff;
  return Math.round(ca + (cb - ca) * k);
}

/** The ramp colour for `t` in 0..1 (clamped), interpolated between stops. */
export function rampColour(id: OverlayId, t: number): number {
  const stops = OVERLAY_RAMPS[id];
  const k = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  const pos = k * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = stops[i];
  const b = stops[i + 1];
  return (lerpChannel(a, b, 16, f) << 16) | (lerpChannel(a, b, 8, f) << 8) | lerpChannel(a, b, 0, f);
}

/** One tint per tile: the grid normalised from its min..max (log1p for
 *  log-scaled grids) through the overlay's ramp; NO_TINT where empty. */
export function overlayTints(grid: OverlayGrid): Int32Array {
  const out = new Int32Array(grid.values.length);
  const f = grid.scale === 'log' ? Math.log1p : (v: number): number => v;
  const lo = f(Math.max(grid.min, grid.scale === 'log' ? 0 : grid.min));
  const span = f(grid.max) - lo;
  const palette: number[] = [];
  for (let level = 0; level < LEVELS; level++) palette.push(rampColour(grid.id, level / (LEVELS - 1)));
  for (let i = 0; i < out.length; i++) {
    const v = grid.values[i];
    if (!Number.isFinite(v)) {
      out[i] = NO_TINT;
      continue;
    }
    const t = span > 0 ? (f(v) - lo) / span : 0;
    out[i] = palette[Math.round(Math.min(1, Math.max(0, t)) * (LEVELS - 1))];
  }
  return out;
}

/** What the overlay layer drew, for app checks (canvas data-overlays-drawn):
 *  each drawn grid's id and how many visible floor tiles it tinted, e.g.
 *  "fertility:812 pathHeatmap:40". Empty when no overlay is drawn. */
export function overlayDrawReport(grids: readonly OverlayGrid[], commands: readonly DrawCommand[]): string {
  return grids
    .map((grid) => {
      let tinted = 0;
      for (const c of commands) {
        if (c.kind !== 'floor' || c.tx >= grid.width || c.ty >= grid.height) continue;
        if (Number.isFinite(grid.values[c.ty * grid.width + c.tx])) tinted++;
      }
      return `${grid.id}:${tinted}`;
    })
    .join(' ');
}

/** Which overlays are on, and where their grids come from. */
export interface OverlaySource {
  active(): readonly OverlayId[];
  grid(id: OverlayId): OverlayGrid | null | undefined;
}

/** Draws every active overlay over the visible floor tiles, above the world
 *  and below the weather. Redraws only when the camera, the visible tiles or
 *  a grid changes. */
export class OverlayLayerSystem implements RendererSystem {
  readonly name = 'debug-overlays';
  private graphics: PIXI.Graphics | null = null;
  private drawnKey = '';
  private readonly tints = new WeakMap<OverlayGrid, Int32Array>();
  private readonly gridIds = new WeakMap<OverlayGrid, number>();
  private nextGridId = 1;

  constructor(private readonly source: OverlaySource) {}

  onInit(ctx: RendererContext): void {
    const g = new PIXI.Graphics();
    g.eventMode = 'none';
    // Over every floor tile, under every entity: the depth key's layer is its
    // most significant part, so this sorts between the two layers.
    g.zIndex = OVERLAY_Z;
    ctx.worldContainer.addChild(g);
    this.graphics = g;
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    const g = this.graphics;
    if (!g) return;
    const grids = this.activeGrids(ctx);
    const s = ctx.camera.state;
    const key = `${s.x},${s.y},${s.zoom},${ctx.screenW}x${ctx.screenH},${commands.length}|${grids.map((x) => this.gridId(x)).join(',')}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    this.report(ctx, overlayDrawReport(grids, commands));
    g.clear();
    const z = s.zoom;
    for (const grid of grids) {
      const tints = this.tintsFor(grid);
      const byColour = new Map<number, DrawCommand[]>();
      for (const c of commands) {
        if (c.kind !== 'floor') continue;
        const colour = tints[c.ty * grid.width + c.tx];
        if (colour === undefined || colour === NO_TINT) continue;
        let list = byColour.get(colour);
        if (!list) byColour.set(colour, (list = []));
        list.push(c);
      }
      for (const [colour, list] of byColour) {
        for (const c of list) {
          // Floor sprites sit at (x, y) top-left with a TILE_WIDTH x TILE_HEIGHT diamond.
          g.poly([
            c.x + HALF_TW * z,
            c.y,
            c.x + TILE_WIDTH * z,
            c.y + HALF_TH * z,
            c.x + HALF_TW * z,
            c.y + TILE_HEIGHT * z,
            c.x,
            c.y + HALF_TH * z,
          ]);
        }
        g.fill({ color: colour, alpha: OVERLAY_ALPHA });
      }
    }
  }

  onOverlay(ctx: RendererContext): string[] {
    return this.activeGrids(ctx).map(
      (g) =>
        `overlay ${g.id}: ${g.label}  range ${fmt(g.min)}..${fmt(g.max)}${g.scale === 'log' ? ' (log colour scale)' : ''}`,
    );
  }

  onDestroy(): void {
    this.graphics?.destroy();
    this.graphics = null;
  }

  /** Mirror what was drawn onto the canvas so a page check can see it. */
  private report(ctx: RendererContext, drawn: string): void {
    const canvas = ctx.app?.canvas as HTMLCanvasElement | undefined;
    if (!canvas?.dataset) return;
    if (drawn === '') delete canvas.dataset.overlaysDrawn;
    else canvas.dataset.overlaysDrawn = drawn;
  }

  /** Grids of the active overlays that match the drawn world. */
  private activeGrids(ctx: RendererContext): OverlayGrid[] {
    const out: OverlayGrid[] = [];
    for (const id of this.source.active()) {
      const grid = this.source.grid(id);
      if (grid && grid.width === ctx.world.width && grid.height === ctx.world.height) out.push(grid);
    }
    return out;
  }

  private tintsFor(grid: OverlayGrid): Int32Array {
    let t = this.tints.get(grid);
    if (!t) this.tints.set(grid, (t = overlayTints(grid)));
    return t;
  }

  private gridId(grid: OverlayGrid): number {
    let id = this.gridIds.get(grid);
    if (id === undefined) this.gridIds.set(grid, (id = this.nextGridId++));
    return id;
  }
}

function fmt(v: number): string {
  return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
}
