/**
 * See-through: a building or tree that really hides the selected (or
 * followed) villager or animal fades a little, so the one being watched is
 * never lost behind a house or a pine. Pure: works on the sorted draw
 * commands of one frame (frame.ts), no PixiJS.
 *
 * "Really hides" is judged on shapes, not sprite rectangles: art frames carry
 * wide transparent margins (and un-framed art has no size in its command),
 * so a rectangle test ghosted houses beside or well in front of the watched
 * villager. A building is its footprint diamond raised into a prism as tall
 * as its art; a tree is a crown column over its foot. The occluder fades
 * when it covers most of the villager's body.
 */

import { buildingFootprint } from './atlas.js';
import { spritePlacement } from './camera.js';
import type { DrawCommand, EntityKind } from './frame-types.js';
import { HALF_TH, HALF_TW } from './iso.js';

/** Alpha of a building or tree hiding the watched one: still clearly solid,
 *  just enough to show who is behind it. */
export const SEE_THROUGH_ALPHA = 0.6;

/** Share of the watched one's body an occluder must hide before it fades. */
const COVER_SHARE = 0.5;
/** A building's walls stand this far (px at zoom 1) inside its footprint's
 *  side corners: the art rarely reaches the diamond's tips. */
const SIDE_INSET = HALF_TW / 4;
/** Half the width (px at zoom 1) of a tree's crown column. */
const CROWN_HALF_WIDTH = HALF_TW * 0.6;
/** Half the width (px at zoom 1) of a villager's or animal's body. */
const BODY_HALF_WIDTH = HALF_TW / 4;
/** Body rows, as shares of the sprite's height above its foot: the frame's
 *  top margin and the feet are not body. */
const BODY_TOP = 0.75;
const BODY_BOTTOM = 0.1;
/** Sample grid over the body. */
const SAMPLES = 5;

/** What the selection watches, best first when several share its tile. */
const WATCHED: ReadonlyArray<EntityKind> = ['villager', 'animal'];

interface Point {
  x: number;
  y: number;
}

/** Can a screen point be hidden by this occluder's drawing? */
type Shape = (p: Point) => boolean;

/** The foot of a 1x1 sprite: its tile centre (the command is at the tile's top-left). */
function foot(cmd: DrawCommand, zoom: number): Point {
  return { x: cmd.x + HALF_TW * zoom, y: cmd.y + HALF_TH * zoom };
}

/** Screen y of the sprite's top edge, wherever its frame is. */
function spriteTop(cmd: DrawCommand, zoom: number): number {
  return spritePlacement(cmd.x, cmd.y, cmd.anchor, zoom).y;
}

/**
 * A building as a prism: its footprint diamond, raised so its back corner
 * reaches the top of its art. Seen from above, the drawing can hide a point
 * between the prism's front edges and its raised back edges.
 */
function buildingShape(cmd: DrawCommand, zoom: number): Shape {
  const type = cmd.placeholder.split('/')[1];
  const { w, h } = buildingFootprint(type);
  const backX = cmd.x + HALF_TW * zoom; // the footprint's back corner
  const backY = cmd.y;
  const left = backX - h * HALF_TW * zoom + SIDE_INSET * zoom;
  const right = backX + w * HALF_TW * zoom - SIDE_INSET * zoom;
  const frontX = backX + (w - h) * HALF_TW * zoom;
  const frontY = backY + (w + h) * HALF_TH * zoom;
  const height = Math.max(0, backY - spriteTop(cmd, zoom));
  return ({ x, y }) => {
    if (x <= left || x >= right) return false;
    const backEdge = backY + Math.abs(x - backX) / 2;
    const frontEdge = frontY - Math.abs(x - frontX) / 2;
    return y >= backEdge - height && y <= frontEdge;
  };
}

/** A tree as a crown column over its foot, as tall as its art. */
function treeShape(cmd: DrawCommand, zoom: number): Shape {
  const f = foot(cmd, zoom);
  const top = spriteTop(cmd, zoom);
  const half = CROWN_HALF_WIDTH * zoom;
  return ({ x, y }) => Math.abs(x - f.x) < half && y >= top && y <= f.y;
}

function shapeOf(cmd: DrawCommand, zoom: number): Shape | null {
  if (cmd.entityKind === 'building') return buildingShape(cmd, zoom);
  if (cmd.entityKind === 'tree') return treeShape(cmd, zoom);
  return null;
}

/** A grid of points over the watched one's body, above its foot. */
function bodySamples(cmd: DrawCommand, zoom: number): Point[] {
  const f = foot(cmd, zoom);
  const tall = Math.max(0, f.y - spriteTop(cmd, zoom));
  const top = f.y - tall * BODY_TOP;
  const bottom = f.y - tall * BODY_BOTTOM;
  const half = BODY_HALF_WIDTH * zoom;
  const out: Point[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    for (let j = 0; j < SAMPLES; j++) {
      out.push({
        x: f.x - half + (2 * half * i) / (SAMPLES - 1),
        y: top + ((bottom - top) * j) / (SAMPLES - 1),
      });
    }
  }
  return out;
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
 * on the `selected` tile that hides most of its body. One that only grazes
 * it, stands beside it, or is drawn before it stays solid.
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
  const body = bodySamples(focus, zoom);
  const needed = Math.ceil(body.length * COVER_SHARE);
  for (const c of commands) {
    if (c.kind !== 'entity' || c.zIndex <= focus.zIndex) continue;
    const covers = shapeOf(c, zoom);
    if (!covers) continue;
    let hidden = 0;
    for (const p of body) if (covers(p)) hidden++;
    if (hidden >= needed) c.alpha = Math.min(c.alpha, SEE_THROUGH_ALPHA);  }
}
