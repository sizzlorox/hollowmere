/**
 * Isometric camera: pan + zoom at integer pixel scales.
 *
 * Zoom levels are integers (1, 2, 3, ...) so the renderer can use nearest-neighbour
 * filtering and snap to integer pixels. The camera offset is kept at integer pixels
 * for crisp pixel art.
 */

import { HALF_TH, HALF_TW, worldToScreen } from './iso.js';

export interface CameraState {
  x: number; // world-space center x (tile units)
  y: number; // world-space center y (tile units)
  zoom: number; // integer pixel scale
}

/**
 * Where a sprite goes on screen at an integer zoom: scaled by `zoom`
 * (nearest-neighbour, so every source pixel becomes a zoom x zoom block) with
 * its pivot pixel `anchor` (pixels from the frame top-left, unscaled) on the
 * screen point (x, y). The frame renderer places sprites with this and the
 * click hit test reads sprite bounds with it, so a click lands on what is drawn.
 */
export function spritePlacement(
  x: number,
  y: number,
  anchor: readonly [number, number],
  zoom: number,
): { x: number; y: number; scale: number } {
  return { x: x - anchor[0] * zoom, y: y - anchor[1] * zoom, scale: zoom };
}

/** A screen rectangle (px), or per-side insets when used as padding. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Pixels fitTo leaves spare so toScreen rounding cannot push a point out. */
const FIT_SLACK = 2;

export class Camera {
  private cx = 0;
  private cy = 0;
  private zoom = 1;
  private pans = 0;
  private zooms = 0;

  constructor(
    private readonly screenW: number,
    private readonly screenH: number,
  ) {}

  get state(): CameraState {
    return { x: this.cx, y: this.cy, zoom: this.zoom };
  }

  get width(): number {
    return this.screenW;
  }

  get height(): number {
    return this.screenH;
  }

  /** How many times the user has panned (drag, arrow keys). Follow mode
   *  watches it to stop following; programmatic moves (focus, moveTo) do not
   *  count. */
  get panCount(): number {
    return this.pans;
  }

  /** Pan by world delta (tile units): the user moving the view. */
  pan(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.cx += dx;
    this.cy += dy;
    this.pans += 1;
  }

  /** The user dragged the map by (dx, dy) screen pixels: pan so the world
   *  point under the cursor moves with it (inverse of the iso projection at
   *  the current zoom). */
  dragBy(dx: number, dy: number): void {
    const sx = -dx / this.zoom;
    const sy = -dy / this.zoom;
    this.pan(sx / (2 * HALF_TW) + sy / (2 * HALF_TH), sy / (2 * HALF_TH) - sx / (2 * HALF_TW));
  }

  /** Centre the view on the middle of tile (tx, ty) as drawn; fractional
   *  while an entity glides. A floor sprite's top-left sits on its tile's
   *  projected point, so the diamond's centre is half a tile right and half a
   *  tile down of it: the projection of (tx + 1, ty). A tile at `elevation`
   *  is drawn elevation * TILE_HEIGHT higher, which is a world shift of
   *  (-elevation, -elevation). */
  centreOnTile(tx: number, ty: number, elevation = 0): void {
    this.moveTo(tx + 1 - elevation, ty - elevation);
  }

  /** Set the world-space center. */
  moveTo(x: number, y: number): void {
    this.cx = x;
    this.cy = y;
  }

  /** How many times the user has changed the zoom (the wheel: zoomTo,
   *  zoomIn, zoomOut). Follow reads it to leave a zoom the user chose alone;
   *  framing and follow set theirs with setViewZoom, which does not count. */
  get zoomCount(): number {
    return this.zooms;
  }

  /** The user zooms to an integer level, clamped to [1, 8]. */
  zoomTo(level: number): void {
    const before = this.zoom;
    this.setViewZoom(level);
    if (this.zoom !== before) this.zooms += 1;
  }

  /** Set the zoom to an integer level, clamped to [1, 8], without counting
   *  it as the user's (town framing, follow). */
  setViewZoom(level: number): void {
    let z = Math.floor(level);
    if (!Number.isFinite(z)) {
      z = 1;
    }
    this.zoom = Math.min(Math.max(z, 1), 8);
  }

  zoomIn(): void {
    this.zoomTo(this.zoom + 1);
  }

  zoomOut(): void {
    this.zoomTo(this.zoom - 1);
  }

  /** Center the camera on a world tile. */
  focus(tx: number, ty: number): void {
    this.cx = tx;
    this.cy = ty;
  }

  /** Frame a set of world points (a town's buildings and people) in the
   *  screen rectangle `area` (the map no panel covers): the largest integer
   *  zoom, up to `maxZoom`, at which every point plus `pad` (unscaled sprite
   *  pixels around its foot: tall roofs need more above) fits, with their
   *  bounds centred in the area. A town too big for zoom 1 is still centred.
   *  A point with its own `pad` (a villager, far shorter than a roof) is
   *  padded by that instead. Programmatic, so it does not count as a user pan. */
  fitTo(
    points: ReadonlyArray<{ x: number; y: number; elevation?: number; pad?: ScreenRect }>,
    area: ScreenRect,
    pad: ScreenRect,
    maxZoom = 3,
  ): void {
    if (points.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      const s = worldToScreen(p.x, p.y, p.elevation ?? 0);
      const own = p.pad ?? pad;
      minX = Math.min(minX, s.x - own.left);
      maxX = Math.max(maxX, s.x + own.right);
      minY = Math.min(minY, s.y - own.top);
      maxY = Math.max(maxY, s.y + own.bottom);
    }
    // Two pixels of slack for toScreen's per-point rounding.
    const fit = Math.min((area.right - area.left - FIT_SLACK) / (maxX - minX), (area.bottom - area.top - FIT_SLACK) / (maxY - minY));
    this.setViewZoom(Math.min(Math.max(Math.floor(fit), 1), maxZoom));
    const ux = (minX + maxX) / 2;
    const uy = (minY + maxY) / 2;
    this.focusAt(
      (ux / HALF_TW + uy / HALF_TH) / 2,
      (uy / HALF_TH - ux / HALF_TW) / 2,
      (area.left + area.right) / 2,
      (area.top + area.bottom) / 2,
    );
  }

  /** Move the view so world point (tx, ty) is drawn on screen pixel (sx, sy):
   *  centre on it, then shift the centre by the screen offset from (sx, sy)
   *  to the screen centre, unprojected at the current zoom. */
  focusAt(tx: number, ty: number, sx: number, sy: number): void {
    const dx = (this.screenW / 2 - sx) / this.zoom;
    const dy = (this.screenH / 2 - sy) / this.zoom;
    this.cx = tx + (dx / HALF_TW + dy / HALF_TH) / 2;
    this.cy = ty + (dy / HALF_TH - dx / HALF_TW) / 2;
  }

  /** Convert a world point to an integer screen pixel (rounded for crisp rendering). */
  toScreen(wx: number, wy: number, elevation = 0): { x: number; y: number } {
    const { x, y } = worldToScreen(wx, wy, elevation);
    const centerX = (this.cx - this.cy) * HALF_TW;
    const centerY = (this.cx + this.cy) * HALF_TH;
    const rx = Math.round((x - centerX) * this.zoom) + this.screenW / 2;
    const ry = Math.round((y - centerY) * this.zoom) + this.screenH / 2;
    return { x: rx, y: ry };
  }

  /** Convert a screen pixel back to world tile coordinates. */
  toWorld(sx: number, sy: number): { tx: number; ty: number } {
    const centerX = (this.cx - this.cy) * HALF_TW;
    const centerY = (this.cx + this.cy) * HALF_TH;
    const ux = (sx - this.screenW / 2) / this.zoom + centerX;
    const uy = (sy - this.screenH / 2) / this.zoom + centerY;
    return {
      tx: Math.floor((ux / HALF_TW + uy / HALF_TH) / 2),
      ty: Math.floor((uy / HALF_TH - ux / HALF_TW) / 2),
    };
  }
}
