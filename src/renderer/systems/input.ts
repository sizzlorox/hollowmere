import type { RendererContext, RendererSystem } from '../Renderer.js';
import { HUD_DEBUG_KEY } from '../hud.js';

/** Squared pointer travel (px) above which a press becomes a drag; matches the
 *  click slop in inspect.ts. */
const DRAG_SLOP_SQ = 16;

/** Wires up pointer/keyboard input: drag to pan, wheel to zoom (integer
 *  steps), F to toggle follow (follow.ts), arrows to pan.
 *  There is no season key: the drawn season is always the sim's (sim-feed.ts).
 *  Clicks go to the registered systems first; ClickToInspectSystem
 *  (inspect.ts) claims every click that lands on something. */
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
      if (!this.dragging) {
        // Hand jitter under the click slop is still a click, not a pan.
        const mx = p.x - this.dragLastX;
        const my = p.y - this.dragLastY;
        if (mx * mx + my * my <= DRAG_SLOP_SQ) return;
        this.dragging = true;
      }
      this.ctx.camera.dragBy(p.x - this.dragLastX, p.y - this.dragLastY);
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
      // A click: click-to-inspect claims it when anything is under the cursor;
      // a click off the map clears the selection.
      if (this.claimed(evt)) return;
      if (this.ctx) this.ctx.selected = null;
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
        // FollowSystem (follow.ts) recentres on the selected villager/animal.
        this.ctx.follow = !this.ctx.follow;
        return;
      }
      if (evt.key === HUD_DEBUG_KEY) {
        // The HUD's debug detail (hud.ts): camera, sprites, fps, particles.
        this.ctx.hudDebug = !this.ctx.hudDebug;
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
}
