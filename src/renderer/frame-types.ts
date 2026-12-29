/**
 * The data the pure frame compute (frame.ts) reads and writes: what is placed
 * on the map, the options of one frame, and the draw commands it produces.
 * Importers use frame.ts, which re-exports all of this.
 */

import type { World } from '../sim/worldgen.js';
import type { ArtLookup } from './art.js';
import type { FrameCache } from './frame-cache.js';

export const LAYER_FLOOR = 0;
export const LAYER_ENTITY = 1;

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

/** `field`: one crop tile of an economy field, ground cover drawn under
 *  everything else on its tile. */
export type EntityKind = 'tree' | 'animal' | 'villager' | 'trader' | 'building' | 'field';

/** The kinds that walk: drawn gliding from tile to tile (interpolate.ts).
 *  Every system that keeps a glide feeds it all of these. */
const MOVERS: ReadonlySet<EntityKind | undefined> = new Set<EntityKind>(['villager', 'animal', 'trader']);
export function isMover(kind: EntityKind | undefined): boolean {
  return MOVERS.has(kind);
}

export interface PlaceEntity {
  id: number;
  kind: EntityKind;
  tx: number;
  ty: number;
  /** Tile the entity was on in the previous sim state (villagers), so the
   *  renderer can interpolate a step from (prevTx, prevTy) to (tx, ty). */
  prevTx?: number;
  prevTy?: number;
  season: string;
  direction: number; // 0..7 (0 = south, clockwise)
  action: string; // 'idle' | 'walk' | 'carry' | 'chop' | ... ('' for non-actors)
  species?: string; // tree / animal species
  stage?: string; // tree age stage / building construction stage / crop growth stage
  crop?: string; // fields: crop id (unset when fallow; stage is then 'fallow')
  buildingType?: string;
  child?: boolean; // villagers: drawn smaller
  // Villagers: what picks the art variant (game-id.ts villagerVariant).
  ageYears?: number;
  sex?: string;
  health?: number; // needs.health, 0..1
  // Villagers: what their work looks like (game-id.ts villagerAnimation inputs).
  work?: string; // skill practised at 'work at job'
  carrying?: boolean; // hauling a load
  stepTicks?: number; // villagers walking under a load: sim ticks a step takes (interpolate.ts)
  asleep?: boolean; // villagers: sleeping indoors, kept for follow/inspect but not drawn (game-id.ts isDrawn)
  indoors?: boolean; // villagers: awake in its house of an evening, not drawn either
}

export interface DrawCommand {
  key: string; // sprite key for pooling
  layer: number;
  tx: number;
  ty: number;
  x: number; // screen x of the tile foot (pre-anchor)
  y: number; // screen y of the tile foot (pre-anchor)
  zIndex: number;
  texture: string; // atlas frame name (placeholder) or manifest game id (art)
  placeholder: string; // atlas frame name used when art texture is unavailable
  frame: { x: number; y: number; w: number; h: number } | null; // source rect, null = whole texture
  /** Pivot in pixels from the frame top-left, placed on (x, y). Manifest art
   *  gets art.ts footAnchor() of its foot anchor, so the foot lands on the
   *  tile foot whatever the frame size. */
  anchor: [number, number];
  tint: number;
  alpha: number;
  kind: 'floor' | 'cliff' | 'entity';
  id?: number; // set for entities only
  entityKind?: EntityKind; // set for entities only
  stepTicks?: number; // the entity's (PlaceEntity)
}

/** The selected tile and, when known, what on it was selected. Nothing is
 *  recoloured for it: the ring and pointer (systems/selection.ts) are the mark. */
export interface SelectedTile {
  tx: number;
  ty: number;
  /** Absent: whoever stands on the tile (follow mode). */
  kind?: EntityKind | 'tile';
}

export interface FrameOptions {
  cameraX: number; // world-space center x (tile units)
  cameraY: number; // world-space center y (tile units)
  zoom: number; // integer pixel scale, or HALF_ZOOM (camera.ts)
  world: World;
  entities: PlaceEntity[];
  seasonIndex: number; // index into SEASONS
  artReady: boolean; // manifest art is loaded; art is only used when true
  /** The PixelLab manifest; keys are looked up by the game-id.ts convention.
   *  Null or absent: every sprite is a placeholder. */
  art?: ArtLookup | null;
  screenW: number;
  screenH: number;
  selected: SelectedTile | null;
  renderTime: number; // ms, drives animation frame cycling
  /** Climate snow cover: snow lies on the ground above snowLine() (terrain-tiles.ts). */
  snowCover?: number;
  /** Road tiles as "x,y" (sim council roads). */
  roads?: ReadonlySet<string>;
  /** Floor chunks kept from earlier frames (the Renderer's). Absent: this
   *  frame computes every chunk it draws. Same commands either way. */
  cache?: FrameCache;
}

export interface VisibleFrame {
  /** One per sprite: keys are unique within a frame. */
  commands: DrawCommand[];
}

/** Stable back-to-front order of draw commands: depth, then world x, then world y. */
export function drawOrder(a: DrawCommand, b: DrawCommand): number {
  return a.zIndex - b.zIndex || a.tx - b.tx || a.ty - b.ty;
}
