/**
 * The opening view: frame the whole settlement (every building and villager)
 * in the part of the canvas no panel covers, and keep it framed as the town
 * appears or grows until the player takes the camera.
 */

import type { Camera, CameraState, ScreenRect } from './camera.js';
import { buildingFootprint } from './atlas.js';
import type { PlaceEntity } from './frame-types.js';

/** Room around each building corner and villager foot (unscaled pixels) so
 *  whole sprites, roofs and chimneys included, stay in the framed area. */
export const TOWN_PAD: ScreenRect = { left: 48, right: 48, top: 104, bottom: 32 };
/** The opening view zooms in on a small camp, but no further than this. */
export const TOWN_MAX_ZOOM = 2;

/** Every building's footprint corners and every villager's tile. */
function townPoints(entities: ReadonlyArray<PlaceEntity>): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (const e of entities) {
    if (e.kind === 'villager') points.push({ x: e.tx, y: e.ty });
    if (e.kind !== 'building') continue;
    const { w, h } = buildingFootprint(e.buildingType);
    points.push({ x: e.tx, y: e.ty }, { x: e.tx + w - 1, y: e.ty }, { x: e.tx, y: e.ty + h - 1 }, { x: e.tx + w - 1, y: e.ty + h - 1 });
  }
  return points;
}

/** Frame the settlement in `clear` (the map no panel covers). False when
 *  nobody is placed yet. */
export function fitTown(camera: Camera, entities: ReadonlyArray<PlaceEntity>, clear: ScreenRect): boolean {
  const points = townPoints(entities);
  if (points.length === 0) return false;
  camera.fitTo(points, clear, TOWN_PAD, TOWN_MAX_ZOOM);
  return true;
}

function sameView(a: CameraState, b: CameraState): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

/**
 * Keeps the town framed while the camera is still where the framing left it.
 * The world arrives in steps (the founding camp, then the date a URL fast-
 * forwards to) and grows, so it re-frames whenever the number of buildings
 * or villagers changes. Once anything else moves the camera (a drag, the
 * wheel, follow, a chronicle jump) the view is the player's and stays put.
 */
export class TownFraming {
  private framed: { view: CameraState; size: number } | null = null;

  /** One frame. `clearMap` measures the clear map (only called when the
   *  town is to be framed; null while it cannot be measured yet). True when
   *  it moved the camera. */
  update(camera: Camera, entities: ReadonlyArray<PlaceEntity>, clearMap: () => ScreenRect | null): boolean {
    let size = 0;
    for (const e of entities) if (e.kind === 'building' || e.kind === 'villager') size += 1;
    if (this.framed) {
      if (size === this.framed.size || !sameView(camera.state, this.framed.view)) return false;
    }
    const clear = size > 0 ? clearMap() : null;
    if (!clear || !fitTown(camera, entities, clear)) return false;
    this.framed = { view: camera.state, size };
    return true;
  }
}
