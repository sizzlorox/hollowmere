/**
 * See-through: buildings and trees drawn in front of the selected (or
 * followed) villager or animal fade, so the one being watched is never hidden
 * behind a house or a pine. Pure: works on the sorted draw commands of one
 * frame (frame.ts), no PixiJS.
 */

import { placeholderSpecs } from './atlas.js';
import { spritePlacement } from './camera.js';
import type { DrawCommand, EntityKind } from './frame-types.js';

/** Alpha of a building or tree standing in front of the watched one. */
export const SEE_THROUGH_ALPHA = 0.35;

/** What fades in front of the watched one: things tall enough to hide it. */
const OCCLUDERS: ReadonlySet<EntityKind | undefined> = new Set(['building', 'tree']);
/** What the selection watches, best first when several share its tile. */
const WATCHED: ReadonlyArray<EntityKind> = ['villager', 'animal'];

const SPEC_SIZE: ReadonlyMap<string, { w: number; h: number }> = new Map(
  placeholderSpecs().map((s) => [s.name, { w: s.w, h: s.h }]),
);

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Screen rectangle of an entity's sprite, placed as the frame renderer places it. */
function spriteRect(cmd: DrawCommand, zoom: number): Rect {
  const p = spritePlacement(cmd.x, cmd.y, cmd.anchor, zoom);
  const size = SPEC_SIZE.get(cmd.placeholder);
  const w = (cmd.frame?.w ?? size?.w ?? 0) * p.scale;
  const h = (cmd.frame?.h ?? size?.h ?? 0) * p.scale;
  return { left: p.x, top: p.y, right: p.x + w, bottom: p.y + h };
}

/** Does `r` cover the point (x, y)? */
function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}

/** The villager (else animal) command standing on the selected tile, if any. */
function watched(commands: ReadonlyArray<DrawCommand>, selected: { tx: number; ty: number }): DrawCommand | null {
  for (const kind of WATCHED) {
    const hit = commands.find(
      (c) => c.kind === 'entity' && c.entityKind === kind && c.tx === selected.tx && c.ty === selected.ty,
    );
    if (hit) return hit;
  }
  return null;
}

/**
 * Fade (in place) every building and tree drawn after the villager or animal
 * on the `selected` tile whose sprite covers its body (the centre of its
 * sprite). Sprite frames carry transparent margins, so testing a point, not
 * box overlap, keeps a house that only grazes the watched one solid.
 * Commands must be in draw order, back to front.
 */
export function fadeOccluders(
  commands: DrawCommand[],
  selected: { tx: number; ty: number } | null,
  zoom: number,
): void {
  if (!selected) return;
  const focus = watched(commands, selected);
  if (!focus) return;
  const body = spriteRect(focus, zoom);
  const x = (body.left + body.right) / 2;
  const y = (body.top + body.bottom) / 2;
  for (const c of commands) {
    if (c.kind !== 'entity' || !OCCLUDERS.has(c.entityKind) || c.zIndex <= focus.zIndex) continue;
    if (contains(spriteRect(c, zoom), x, y)) c.alpha = Math.min(c.alpha, SEE_THROUGH_ALPHA);
  }
}
