/**
 * The opening view: frame the whole settlement (every building and villager)
 * in the part of the canvas no panel covers, and keep it framed as the town
 * appears or grows until the player takes the camera.
 */

import { HALF_ZOOM, fitScale, projectedBounds, type Camera, type CameraState, type ScreenRect } from './camera.js';
import { buildingFootprint } from './atlas.js';
import type { PlaceEntity } from './frame-types.js';

/** Room around each building corner (unscaled pixels) so whole sprites,
 *  roofs and chimneys included, stay in the framed area. */
export const TOWN_PAD: ScreenRect = { left: 48, right: 48, top: 104, bottom: 32 };
/** Room around each villager foot: the biggest villager frame (the 92x92
 *  fishing sheets, foot at 46,66) with its work bar and carried goods, plus
 *  a few pixels. Far less than a roof needs, so settlers spread round the
 *  camp on day 2 still fit at zoom 1 and stay followed. */
export const VILLAGER_PAD: ScreenRect = { left: 46, right: 46, top: 70, bottom: 26 };
/** The opening view zooms in on a small camp, but no further than this. */
export const TOWN_MAX_ZOOM = 2;

/** What the framing reads of an entity. */
export type Standing = Pick<PlaceEntity, 'kind' | 'tx' | 'ty' | 'buildingType'>;

/** A building's bounds (footprint corners, room for its roof) or a villager's
 *  (its tile, room for its sprite), as projectedBounds gives them. */
function entityBounds(e: Standing): ScreenRect {
  if (e.kind === 'villager') return projectedBounds([tileCentre(e.tx, e.ty)], VILLAGER_PAD);
  const { w, h } = buildingFootprint(e.buildingType);
  const right = e.tx + w - 1;
  const front = e.ty + h - 1;
  return projectedBounds(
    [tileCentre(e.tx, e.ty), tileCentre(right, e.ty), tileCentre(e.tx, front), tileCentre(right, front)],
    TOWN_PAD,
  );
}

/** The world point that projects to the middle of tile (tx, ty) as drawn,
 *  where sprites have their foot (art.ts footAnchor, Camera.centreOnTile). */
function tileCentre(tx: number, ty: number): { x: number; y: number } {
  return { x: tx + 1, y: ty };
}

function union(a: ScreenRect, b: ScreenRect): ScreenRect {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

/** The zoom that shows all of `list` in `clear`: a whole step up to
 *  TOWN_MAX_ZOOM, else HALF_ZOOM; 0 when not even that does. */
function zoomShowing(list: readonly ScreenRect[], clear: ScreenRect): number {
  const fit = fitScale(list.reduce(union), clear);
  return fit >= 1 ? Math.min(Math.floor(fit), TOWN_MAX_ZOOM) : fit >= HALF_ZOOM ? HALF_ZOOM : 0;
}

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[values.length >> 1]!;
}

/** `list` from the middle of the town (the median of `core`, which a far-off
 *  site does not move) outwards. */
function fromMiddle(list: readonly ScreenRect[], core: readonly ScreenRect[]): ScreenRect[] {
  const midX = (b: ScreenRect): number => (b.left + b.right) / 2;
  const midY = (b: ScreenRect): number => (b.top + b.bottom) / 2;
  const x = median(core.map(midX));
  const y = median(core.map(midY));
  const distance = (b: ScreenRect): number => Math.hypot(midX(b) - x, midY(b) - y);
  return [...list].sort((a, b) => distance(a) - distance(b));
}

/**
 * Frame the settlement in `clear` (the map no panel covers). False when
 * nobody is placed yet.
 *
 * The view goes as far out as it takes to show everyone and everything, down
 * to HALF_ZOOM. When someone is too far off even for that, the buildings alone
 * set the zoom (1 at most, to keep more people in view), and what does not
 * fit is left out farthest first, villagers before buildings: the view holds
 * the town and not the ground beside it.
 */
export function fitTown(camera: Camera, entities: ReadonlyArray<Standing>, clear: ScreenRect): boolean {
  const buildings = entities.filter((e) => e.kind === 'building').map(entityBounds);
  const villagers = entities.filter((e) => e.kind === 'villager').map(entityBounds);
  const all = [...buildings, ...villagers];
  if (all.length === 0) return false;
  const core = buildings.length > 0 ? buildings : villagers;
  const zoom = zoomShowing(all, clear) || Math.min(zoomShowing(core, clear), 1) || HALF_ZOOM;
  const [first, ...rest] = [...fromMiddle(buildings, core), ...fromMiddle(villagers, core)];
  let framed = first!;
  for (const b of rest) {
    const wider = union(framed, b);
    if (fitScale(wider, clear) >= zoom) framed = wider;
  }
  camera.frame(framed, clear, zoom);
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
  private framed: { view: CameraState; canvas: string; size: number; clear: ScreenRect; fits: boolean } | null = null;
  /** The entity list last found to need no re-framing, and the view it was
   *  judged in. Lists are not changed in place (the sim feed sends a new one
   *  per state), so until either changes the answer stays "no": frames in
   *  between skip walking 20,000+ entities. */
  private settled: { list: ReadonlyArray<PlaceEntity>; view: CameraState } | null = null;
  private entities: ReadonlyArray<PlaceEntity> = [];
  private clearMap: () => ScreenRect | null = () => null;
  private camera: Camera | null = null;

  /** One frame. `clearMap` measures the clear map (only called when the
   *  town is to be framed; null while it cannot be measured yet). True when
   *  it moved the camera. Also re-frames, the same way, when a villager has
   *  walked out of the framed view (the founders leaving the camp for their
   *  chores on day 1), judged against the clear map it last framed in, and
   *  when the canvas changes size. `drawn` gives the villagers where they were
   *  last drawn, to be kept in view there as well as on their tiles. */
  update(
    camera: Camera,
    entities: ReadonlyArray<PlaceEntity>,
    clearMap: () => ScreenRect | null,
    drawn: () => ReadonlyArray<Standing> = () => [],
  ): boolean {
    this.entities = entities;
    this.clearMap = clearMap;
    if (this.camera !== camera) {
      this.camera = camera;
      camera.halfZoomWhen(() => this.tooWideForFullSize());
    }
    const view = camera.state;
    // The player has the camera: nothing to do (and no list to walk).
    if (this.framed && !sameView(view, this.framed.view)) return false;
    const canvas = `${camera.width}x${camera.height}`;
    const resized = this.framed !== null && this.framed.canvas !== canvas;
    if (!resized && this.settled && this.settled.list === entities && sameView(view, this.settled.view)) return false;
    let size = 0;
    for (const e of entities) if (e.kind === 'building' || e.kind === 'villager') size += 1;
    const was = drawn();
    const standing: ReadonlyArray<Standing> = was.length > 0 ? [...entities, ...was] : entities;
    // A town too big to fit even at zoom 1 is not chased step by step.
    if (
      this.framed &&
      !resized &&
      size === this.framed.size &&
      !(this.framed.fits && villagerOutOfView(camera, standing, this.framed.clear))
    ) {
      this.settled = { list: entities, view };
      return false;
    }
    const clear = size > 0 ? clearMap() : null;
    if (!clear || !fitTown(camera, standing, clear)) return false;
    this.framed = { view: camera.state, canvas, size, clear, fits: !villagerOutOfView(camera, standing, clear) };
    return true;
  }

  private tooWideForFullSize(): boolean {
    const clear = this.clearMap();
    const town = this.entities.filter((e) => e.kind === 'building' || e.kind === 'villager').map(entityBounds);
    return clear !== null && town.length > 0 && fitScale(town.reduce(union), clear) < 1;
  }
}

/** True when some villager's foot, padded like a villager sprite
 *  (VILLAGER_PAD), lies outside `clear` in the camera's current view. */
function villagerOutOfView(camera: Camera, entities: ReadonlyArray<Standing>, clear: ScreenRect): boolean {
  const z = camera.state.zoom;
  const pad = VILLAGER_PAD;
  for (const e of entities) {
    if (e.kind !== 'villager') continue;
    const foot = tileCentre(e.tx, e.ty);
    const s = camera.toScreen(foot.x, foot.y);
    if (s.x - pad.left * z < clear.left || s.x + pad.right * z > clear.right) return true;
    if (s.y - pad.top * z < clear.top || s.y + pad.bottom * z > clear.bottom) return true;
  }
  return false;
}
