import { TILE_WIDTH, TILE_HEIGHT } from '../iso.js';
import { SEASONS } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** Wires up pointer/keyboard input: drag to pan, wheel to zoom, click to
 *  inspect, F to toggle follow, S to cycle seasons, arrows to pan. */
export class InputSystem implements RendererSystem {
  readonly name = 'input';
  private readonly canvas: HTMLCanvasElement;
  private ctx: RendererContext | null = null;
  private dragPointerId: number | null = null;
  private dragLastX = 0;
  private dragLastY = 0;
  private dragging = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.attach();
  }

  onInit(ctx: RendererContext): void {
    this.ctx = ctx;
  }

  /** Let every registered system see the input event first; if any claims it
   *  (returns true), the built-in camera/selection behaviour is skipped so an
   *  integration system (e.g. the Observer UI) can own the interaction without
   *  editing Renderer.ts. */
  private claimed(evt: PointerEvent): boolean {
    if (!this.ctx) return false;
    for (const system of this.ctx.systems) {
      if (system.onInput?.(this.ctx, evt)) return true;
    }
    return false;
  }

  private attach(): void {
    const toCanvasPos = (evt: PointerEvent): { x: number; y: number } => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    };

    const startDrag = (evt: PointerEvent) => {
      if (evt.button !== 0) return;
      if (this.claimed(evt)) return;
      this.dragPointerId = evt.pointerId;
      this.dragging = false;
      const p = toCanvasPos(evt);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
      this.canvas.setPointerCapture(evt.pointerId);
    };

    const doDrag = (p: { x: number; y: number }) => {
      if (!this.ctx) return;
      this.dragging = true;
      const z = this.ctx.camera.state.zoom;
      const dx = (this.dragLastX - p.x) / z;
      const dy = (this.dragLastY - p.y) / z;
      const wdx = (dx / TILE_WIDTH + dy / TILE_HEIGHT) / 2;
      const wdy = (dy / TILE_HEIGHT - dx / TILE_WIDTH) / 2;
      this.ctx.camera.pan(wdx, wdy);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
    };

    this.canvas.addEventListener('pointerdown', startDrag);

    window.addEventListener('pointermove', (evt) => {
      if (this.dragPointerId === null || evt.pointerId !== this.dragPointerId) return;
      const rect = this.canvas.getBoundingClientRect();
      doDrag({ x: evt.clientX - rect.left, y: evt.clientY - rect.top });
    });

    window.addEventListener('pointerup', (evt) => {
      if (this.dragPointerId !== null && evt.pointerId === this.dragPointerId) {
        this.canvas.releasePointerCapture(evt.pointerId);
        this.dragPointerId = null;
      }
      if (this.dragging) {
        this.dragging = false;
        return;
      }
      if (this.claimed(evt)) return;
      if (!this.ctx) return;
      const p = toCanvasPos(evt);
      const { tx, ty } = this.ctx.camera.toWorld(p.x, p.y);
      this.select(p, tx, ty);
    });

    this.canvas.addEventListener('wheel', (evt) => {
      if (this.claimed(evt as unknown as PointerEvent)) return;
      evt.preventDefault();
      if (!this.ctx) return;
      this.ctx.camera.zoomTo(this.ctx.camera.state.zoom + (evt.deltaY > 0 ? -1 : 1));
    }, { passive: false });

    window.addEventListener('keydown', (evt) => {
      if (!this.ctx) return;
      if (this.claimed(evt as unknown as PointerEvent)) return;
      if (evt.key === 'f' || evt.key === 'F') {
        this.ctx.follow = !this.ctx.follow;
        if (this.ctx.follow && this.ctx.selected) {
          this.ctx.camera.focus(this.ctx.selected.tx, this.ctx.selected.ty);
        }
        return;
      }
      if (evt.key === 's' || evt.key === 'S') {
        // Cycle through the four seasons for visual verification.
        this.ctx.seasonIndex = (this.ctx.seasonIndex + 1) % SEASONS.length;
        return;
      }
      if (
        evt.key === 'ArrowUp' ||
        evt.key === 'ArrowDown' ||
        evt.key === 'ArrowLeft' ||
        evt.key === 'ArrowRight'
      ) {
        evt.preventDefault();
        const step = 2;
        if (evt.key === 'ArrowUp') this.ctx.camera.pan(0, -step);
        if (evt.key === 'ArrowDown') this.ctx.camera.pan(0, step);
        if (evt.key === 'ArrowLeft') this.ctx.camera.pan(-step, 0);
        if (evt.key === 'ArrowRight') this.ctx.camera.pan(step, 0);
      }
    });
  }

  private select(_p: { x: number; y: number }, tx: number, ty: number): void {
    if (!this.ctx) return;
    this.ctx.selected = { tx, ty };
    this.ctx.follow = true;
    this.ctx.camera.focus(tx, ty);
  }
}
