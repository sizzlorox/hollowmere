import type { RendererContext, RendererSystem } from './Renderer.js';
import type { DrawCommand, PlaceEntity } from './frame.js';
import { GLIDE_MS, Glide } from './interpolate.js';
import { ANIMAL_ENTITY_ID_OFFSET } from './sim-feed.js';

/** What the inspector has selected (ObserverUI.getSelected() fits). Villager
 *  ids are sim ids; animal ids are ecology ids. */
export interface FollowSelection {
  readonly kind: string;
  readonly id: number | null;
}

/** The entity a selection follows, or null for things that do not move. */
function followed(entities: ReadonlyArray<PlaceEntity>, s: FollowSelection): PlaceEntity | null {
  if (s.id === null) return null;
  if (s.kind === 'villager') return entities.find((e) => e.kind === 'villager' && e.id === s.id) ?? null;
  if (s.kind === 'animal') {
    const id = ANIMAL_ENTITY_ID_OFFSET + s.id;
    return entities.find((e) => e.kind === 'animal' && e.id === id) ?? null;
  }
  return null;
}

function keyOf(s: FollowSelection): string | null {
  return (s.kind === 'villager' || s.kind === 'animal') && s.id !== null ? `${s.kind}:${s.id}` : null;
}

/**
 * Follow mode: keeps the selected villager or animal centred each frame at its
 * interpolated (gliding) position, the same glide the frame renderer draws.
 *
 * - Selecting a new villager or animal turns follow on (`ctx.follow`).
 * - Any camera move it did not make (a drag or arrow-key pan) turns it off;
 *   the camera stays where the user put it.
 * - Turning `ctx.follow` back on (the F key) recentres on the selection.
 * Buildings, trees and tiles do not move, so selecting one never moves the camera.
 */
export class FollowSystem implements RendererSystem {
  readonly name = 'follow';
  private readonly selection: () => FollowSelection;
  private readonly glide = new Glide(GLIDE_MS);
  private targetKey: string | null = null;
  /** Camera pan count when follow last held the camera; null when it did not. */
  private pansSeen: number | null = null;

  constructor(selection: () => FollowSelection) {
    this.selection = selection;
  }

  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    this.update(ctx, typeof performance === 'undefined' ? Date.now() : performance.now());
  }

  /** One frame at time `now` (ms). */
  update(ctx: RendererContext, now: number): void {
    const selection = this.selection();
    const key = keyOf(selection);
    if (key !== this.targetKey) {
      this.targetKey = key;
      this.glide.prune(new Set());
      this.pansSeen = null;
      if (key !== null) ctx.follow = true;
    }
    if (!ctx.follow || key === null) {
      this.pansSeen = null;
      return;
    }
    const pans = ctx.camera.panCount;
    if (this.pansSeen !== null && pans !== this.pansSeen) {
      ctx.follow = false; // the user panned away
      this.pansSeen = null;
      return;
    }
    this.pansSeen = pans;
    const entity = followed(ctx.entities, selection);
    if (!entity) return; // gone for now (died, culled): hold the camera
    const p = this.glide.at(key, entity.tx, entity.ty, now);
    // Drawn where computeVisibleFrame puts it: at its tile's elevation on the
    // placeholder ground, unlifted on autotiled terrain art (terrain-tiles.ts).
    const flat = ctx.artReady && ctx.art !== null;
    const elevation = flat ? 0 : ctx.world.getTile(entity.tx, entity.ty)?.elevation ?? 0;
    ctx.camera.centreOnTile(p.x, p.y, elevation);
    ctx.selected = { tx: entity.tx, ty: entity.ty };
  }
}
