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

export class Camera {
  private cx = 0;
  private cy = 0;
  private zoom = 1;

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

  /** Pan by world delta (tile units). */
  pan(dx: number, dy: number): void {
    this.cx += dx;
    this.cy += dy;
  }

  /** Set the world-space center. */
  moveTo(x: number, y: number): void {
    this.cx = x;
    this.cy = y;
  }

  /** Zoom to an integer level, clamped to [1, maxZoom]. */
  zoomTo(level: number): void {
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
