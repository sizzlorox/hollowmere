/**
 * The founders' campfire: a ring of stones with flames in it while anyone
 * camps, glowing coals when the camp is struck, then cold ash (render-state
 * `camp.fireState`). Unlike a blaze it stands on the ground among the
 * villagers, so it is drawn at its tile's depth, not over whoever warms
 * themselves at it.
 */
import * as PIXI from 'pixi.js';
import type { RenderCamp, SimRenderState } from '../../worker/render-state.js';
import type { AssetEntry } from '../art.js';
import type { DrawCommand } from '../frame.js';
import { entityDepth } from '../frame-entities.js';
import { HALF_TH, HALF_TW } from '../iso.js';
import type { RendererContext } from '../Renderer.js';
import { stripFrame, type EffectPainter, type EffectSprite } from './effect-sprites.js';
import type { Emitter } from './smoke-field.js';

type FireState = RenderCamp['fireState'];

/** Screen px (zoom 1) above the fire's foot where its smoke starts: the tip of
 *  the flames (lower, the blaze hides most of the short plume), or the coals.
 *  A cold pit has none. */
const SMOKE_RISE_PX: Readonly<Record<FireState, number | null>> = { lit: 24, embers: 3, cold: null };

/** The pit's art in each state (assets/manifest.d/campfire-pit.json): flames
 *  burn over the glowing coals. */
const PIT_ART: Readonly<Record<FireState, string>> = {
  lit: 'effect/campfire-embers',
  embers: 'effect/campfire-embers',
  cold: 'effect/campfire-cold',
};

/** The founders' campfire when its tile is in view: the pit on the tile centre
 *  (`pit`), the flame in it (`fire`) and where it smokes from (`smoke`). All
 *  empty without a camp or with the tile off screen. */
export function campfireEmitters(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
): { pit: Emitter[]; fire: Emitter[]; smoke: Emitter[] } {
  const { camp } = state;
  const floor =
    camp && commands.find((cmd) => cmd.kind === 'floor' && cmd.tx === camp.fire.x && cmd.ty === camp.fire.y);
  if (!camp || !floor) return { pit: [], fire: [], smoke: [] };
  const at: Emitter = { key: 'campfire', x: floor.x + HALF_TW * zoom, y: floor.y + HALF_TH * zoom };
  const rise = SMOKE_RISE_PX[camp.fireState];
  return {
    pit: [at],
    fire: camp.fireState === 'lit' ? [at] : [],
    smoke: rise === null ? [] : [{ ...at, y: at.y - rise * zoom }],
  };
}

/** Depth of the campfire on tile (tx, ty): behind whoever stands on that tile
 *  or in front of it, before everything further back. */
export function campfireDepth(tx: number, ty: number): number {
  return entityDepth(tx, ty, 'field');
}

/** The pit's sprite in the camp's fire state, or nothing without its art. */
export function pitSprite(
  state: SimRenderState,
  pit: ReadonlyArray<Emitter>,
  art: (gameId: string) => AssetEntry | null,
): EffectSprite | undefined {
  if (!state.camp || pit.length === 0) return undefined;
  const gameId = PIT_ART[state.camp.fireState];
  const entry = art(gameId);
  return entry
    ? { gameId, x: pit[0].x, y: pit[0].y, frame: stripFrame(entry, 0), anchor: entry.anchor, alpha: 1 }
    : undefined;
}

/** The campfire in the depth-sorted world: its pit, and the flame over it. */
export class CampfireSprite {
  private sprites: { pit: PIXI.Sprite; flame: PIXI.Sprite } | null = null;

  /** Show `pit` and `flame` at the camp's fire tile, or nothing. */
  draw(
    ctx: RendererContext,
    painter: EffectPainter,
    state: SimRenderState,
    { pit, flame }: { pit: EffectSprite | undefined; flame: EffectSprite | undefined },
    zoom: number,
  ): void {
    this.sprites ??= { pit: addSprite(ctx), flame: addSprite(ctx) };
    if (state.camp) {
      const depth = campfireDepth(state.camp.fire.x, state.camp.fire.y);
      this.sprites.pit.zIndex = depth;
      this.sprites.flame.zIndex = depth;
    }
    painter.place(ctx, this.sprites.pit, pit, zoom);
    painter.place(ctx, this.sprites.flame, flame, zoom);
  }

  destroy(): void {
    this.sprites?.pit.destroy();
    this.sprites?.flame.destroy();
    this.sprites = null;
  }
}

function addSprite(ctx: RendererContext): PIXI.Sprite {
  const sprite = new PIXI.Sprite();
  sprite.eventMode = 'none';
  ctx.worldContainer.addChild(sprite);
  return sprite;
}
