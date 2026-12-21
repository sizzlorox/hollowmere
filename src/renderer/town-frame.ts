/**
 * The opening view: frame the whole settlement (every building and villager)
 * in the part of the canvas no panel covers, and keep it framed as the town
 * appears or grows until the player takes the camera.
 */

import type { Camera, CameraState, ScreenRect } from './camera.js';
import { buildingFootprint } from './atlas.js';
import type { PlaceEntity } from './frame-types.js';

/** Room around each building corner (unscaled pixels) so whole sprites,
 *  roofs and chimneys included, stay in the framed area. */
export const TOWN_PAD: ScreenRect = { left: 48, right: 48, top: 104, bottom: 32 };
/** Room around each villager foot: the biggest villager frame (80x80
 *  variant and work sheets, foot at 40,59) with its work bar and carried
 *  goods, plus a few pixels. Far less than a roof needs, so settlers spread
 *  round the camp on day 2 still fit at zoom 1 and stay followed. */
export const VILLAGER_PAD: ScreenRect = { left: 40, right: 40, top: 64, bottom: 24 };
/** The opening view zooms in on a small camp, but no further than this. */
export const TOWN_MAX_ZOOM = 2;

/** Every building's footprint corners and every villager's tile (padded as
 *  a villager sprite). */
function townPoints(entities: ReadonlyArray<PlaceEntity>): { x: number; y: number; pad?: ScreenRect }[] {
  const points: { x: number; y: number; pad?: ScreenRect }[] = [];
  for (const e of entities) {
    if (e.kind === 'villager') points.push({ x: e.tx, y: e.ty, pad: VILLAGER_PAD });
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
  private framed: { view: CameraState; size: number; clear: ScreenRect; fits: boolean } | null = null;
  /** The entity list last found to need no re-framing, and the view it was
   *  judged in. Lists are not changed in place (the sim feed sends a new one
   *  per state), so until either changes the answer stays "no": frames in
   *  between skip walking 20,000+ entities. */
  private settled: { list: ReadonlyArray<PlaceEntity>; view: CameraState } | null = null;

  /** One frame. `clearMap` measures the clear map (only called when the
   *  town is to be framed; null while it cannot be measured yet). True when
   *  it moved the camera. Also re-frames, the same way, when a villager has
   *  walked out of the framed view (the founders leaving the camp for their
   *  chores on day 1), judged against the clear map it last framed in. */
  update(camera: Camera, entities: ReadonlyArray<PlaceEntity>, clearMap: () => ScreenRect | null): boolean {
    const view = camera.state;
    // The player has the camera: nothing to do (and no list to walk).
    if (this.framed && !sameView(view, this.framed.view)) return false;
    if (this.settled && this.settled.list === entities && sameView(view, this.settled.view)) return false;
    let size = 0;
    for (const e of entities) if (e.kind === 'building' || e.kind === 'villager') size += 1;
    // A town too big to fit even at zoom 1 is not chased step by step.
    if (this.framed && size === this.framed.size && !(this.framed.fits && villagerOutOfView(camera, entities, this.framed.clear))) {
      this.settled = { list: entities, view };
      return false;
    }
    const clear = size > 0 ? clearMap() : null;
    if (!clear || !fitTown(camera, entities, clear)) return false;
    this.framed = { view: camera.state, size, clear, fits: !villagerOutOfView(camera, entities, clear) };
    return true;
  }
}

/** True when some villager's foot, padded like a villager sprite
 *  (VILLAGER_PAD), lies outside `clear` in the camera's current view. */
function villagerOutOfView(camera: Camera, entities: ReadonlyArray<PlaceEntity>, clear: ScreenRect): boolean {
  const z = camera.state.zoom;
  const pad = VILLAGER_PAD;
  for (const e of entities) {
    if (e.kind !== 'villager') continue;
    const s = camera.toScreen(e.tx, e.ty);
    if (s.x - pad.left * z < clear.left || s.x + pad.right * z > clear.right) return true;
    if (s.y - pad.top * z < clear.top || s.y + pad.bottom * z > clear.bottom) return true;
  }
  return false;
}
