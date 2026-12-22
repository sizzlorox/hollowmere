import type { RendererContext, RendererSystem } from './Renderer.js';
import type { DrawCommand, PlaceEntity, SelectedTile } from './frame.js';
import { walkGlide, type GlidePoint } from './interpolate.js';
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

/** The zoom follow takes when it starts on a new selection and the user has
 *  not chosen a zoom: wide enough that a grown town (seed 42 at Y2 M5: 12
 *  villagers over a 8x13-tile spread) keeps most of its people in view
 *  around the followed one, the inspector open. The opening framing's zoom 2
 *  showed a corner of it. */
export const FOLLOW_ZOOM = 1;

function keyOf(s: FollowSelection): string | null {
  return (s.kind === 'villager' || s.kind === 'animal') && s.id !== null ? `${s.kind}:${s.id}` : null;
}

/**
 * Follow mode: keeps the selected villager or animal centred each frame at its
 * interpolated (gliding) position, the same glide the frame renderer draws.
 *
 * - Selecting a new villager or animal turns follow on (`ctx.follow`) and,
 *   unless the user has zoomed, zooms out to FOLLOW_ZOOM so the town around
 *   it stays in view.
 * - Any camera move it did not make (a drag or arrow-key pan) turns it off;
 *   the camera stays where the user put it.
 * - Turning `ctx.follow` back on (the F key) recentres on the selection.
 * Buildings, trees and tiles do not move, so selecting one never moves the camera.
 */
export class FollowSystem implements RendererSystem {
  readonly name = 'follow';
  private readonly selection: () => FollowSelection;
  /** A twin of frame-render's glide, fed every mover: a glide judges the pace
   *  of the stream by all the steps it sees, so one fed only the followed
   *  villager trailed its sprite by tiles at 30x and 100x. */
  private readonly glide = walkGlide();
  private readonly gliding = new Set<string>();
  private targetKey: string | null = null;
  /** Camera pan count when follow last held the camera; null when it did not. */
  private pansSeen: number | null = null;
  /** Tile the followed entity stood on last frame, while following. */
  private lastTile: string | null = null;
  /** The selected tile as this system last set it, to tell it from a click's. */
  private marked: SelectedTile | null = null;
  private steps = 0;
  private reported: string | null = null;

  constructor(selection: () => FollowSelection) {
    this.selection = selection;
  }

  /** Tile steps the camera has followed the selection through since follow
   *  last took it (a selection, or F); 0 when not following. */
  get followedSteps(): number {
    return this.steps;
  }

  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    this.update(ctx, typeof performance === 'undefined' ? Date.now() : performance.now());
    this.report(ctx);
  }

  /** One frame at time `now` (ms). */
  update(ctx: RendererContext, now: number): void {
    const selection = this.selection();
    const key = keyOf(selection);
    const p = this.glideMovers(ctx.entities, key, now);
    if (key !== this.targetKey) {
      this.targetKey = key;
      this.stopFollowing();
      // Its own mark goes with the old target, or the house just picked would
      // still fade for whoever stands there; a click's newer mark stays.
      if (ctx.selected === this.marked) ctx.selected = null;
      this.marked = null;
      if (key !== null) {
        ctx.follow = true;
        // A zoom the user wheeled to is theirs; a framing zoom is not.
        if (ctx.camera.zoomCount === 0) ctx.camera.setViewZoom(Math.min(ctx.camera.state.zoom, FOLLOW_ZOOM));
      }
    }
    if (!ctx.follow || key === null) {
      this.stopFollowing();
      return;
    }
    const pans = ctx.camera.panCount;
    if (this.pansSeen !== null && pans !== this.pansSeen) {
      ctx.follow = false; // the user panned away
      this.stopFollowing();
      return;
    }
    this.pansSeen = pans;
    const entity = followed(ctx.entities, selection);
    if (!entity || !p) return; // gone for now (died, culled): hold the camera
    const tile = `${entity.tx},${entity.ty}`;
    if (this.lastTile !== null && tile !== this.lastTile) this.steps += 1;
    this.lastTile = tile;
    // Drawn where computeVisibleFrame puts it: at its tile's elevation on the
    // placeholder ground, unlifted on autotiled terrain art (terrain-tiles.ts).
    const flat = ctx.artReady && ctx.art !== null;
    const elevation = flat ? 0 : ctx.world.getTile(entity.tx, entity.ty)?.elevation ?? 0;
    ctx.camera.centreOnTile(p.x, p.y, elevation);
    ctx.selected = this.marked = { tx: entity.tx, ty: entity.ty };
  }

  /** Glide every villager and animal; where `key`'s one is drawn, if here. */
  private glideMovers(entities: ReadonlyArray<PlaceEntity>, key: string | null, now: number): GlidePoint | null {
    let mine: GlidePoint | null = null;
    this.gliding.clear();
    for (const e of entities) {
      if (e.kind !== 'villager' && e.kind !== 'animal') continue;
      const own = `${e.kind}:${e.kind === 'animal' ? e.id - ANIMAL_ENTITY_ID_OFFSET : e.id}`;
      this.gliding.add(own);
      const p = this.glide.at(own, e.tx, e.ty, now);
      if (own === key) mine = p;
    }
    this.glide.prune(this.gliding);
    return mine;
  }

  private stopFollowing(): void {
    this.pansSeen = null;
    this.lastTile = null;
    this.steps = 0;
  }

  /** Mirror follow onto the canvas for page checks: `data-follow` names what
   *  the camera follows, `data-follow-moved` appears once it has followed it
   *  through a step. */
  private report(ctx: RendererContext): void {
    const following = ctx.follow && this.targetKey !== null && this.pansSeen !== null;
    const state = following ? `${this.targetKey}|${this.steps > 0}` : null;
    if (state === this.reported) return;
    this.reported = state;
    const canvas = ctx.app?.canvas as HTMLCanvasElement | undefined;
    if (!canvas?.dataset) return;
    if (following) canvas.dataset.follow = this.targetKey!;
    else delete canvas.dataset.follow;
    if (following && this.steps > 0) canvas.dataset.followMoved = this.targetKey!;
    else delete canvas.dataset.followMoved;
  }
}
