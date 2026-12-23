/**
 * The founders' campfire: where its flame and smoke are, and the flame's
 * sprite. Unlike a blaze it stands on the ground among the villagers, so it
 * is drawn at its tile's depth, not over whoever warms themselves at it.
 */
import * as PIXI from 'pixi.js';
import type { SimRenderState } from '../../worker/render-state.js';
import type { DrawCommand } from '../frame.js';
import { entityDepth } from '../frame-entities.js';
import { HALF_TH, HALF_TW } from '../iso.js';
import type { RendererContext } from '../Renderer.js';
import type { EffectPainter, EffectSprite } from './effect-sprites.js';
import type { Emitter } from './smoke-field.js';

/** Screen px (zoom 1) above the fire's foot where campfire smoke starts: the
 *  tip of the flames. Lower, the blaze hides most of the short plume. */
const CAMPFIRE_SMOKE_RISE_PX = 24;

/** The founders' campfire (render-state `camp.fire`) when its tile is in
 *  view: a flame on the tile centre (`fire`) and the smoke rising from the
 *  flames (`smoke`). Both empty without a camp or with the tile off screen. */
export function campfireEmitters(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
): { fire: Emitter[]; smoke: Emitter[] } {
  const at = state.camp?.fire;
  if (!at) return { fire: [], smoke: [] };
  for (const cmd of commands) {
    if (cmd.kind !== 'floor' || cmd.tx !== at.x || cmd.ty !== at.y) continue;
    const x = cmd.x + HALF_TW * zoom;
    const y = cmd.y + HALF_TH * zoom;
    return { fire: [{ key: 'campfire', x, y }], smoke: [{ key: 'campfire', x, y: y - CAMPFIRE_SMOKE_RISE_PX * zoom }] };
  }
  return { fire: [], smoke: [] };
}

/** Depth of the campfire on tile (tx, ty): behind whoever stands on that tile
 *  or in front of it, before everything further back. */
export function campfireDepth(tx: number, ty: number): number {
  return entityDepth(tx, ty, 'field');
}

/** The campfire's flame in the depth-sorted world. */
export class CampfireSprite {
  private sprite: PIXI.Sprite | null = null;

  /** Show `flame` at the camp's fire tile, or nothing. */
  draw(ctx: RendererContext, painter: EffectPainter, state: SimRenderState, flame: EffectSprite | undefined, zoom: number): void {
    if (!this.sprite) {
      this.sprite = new PIXI.Sprite();
      this.sprite.eventMode = 'none';
      ctx.worldContainer.addChild(this.sprite);
    }
    if (state.camp) this.sprite.zIndex = campfireDepth(state.camp.fire.x, state.camp.fire.y);
    painter.place(ctx, this.sprite, flame, zoom);
  }

  destroy(): void {
    this.sprite?.destroy();
    this.sprite = null;
  }
}
