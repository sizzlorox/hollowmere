/**
 * What computeVisibleFrame keeps between frames: the floor of each map chunk
 * (culling.ts ChunkCache), so terrain autotiling runs once per chunk instead
 * of once per visible tile per frame. The Renderer owns one FrameCache;
 * without one (tests, one-off frames) every frame computes from scratch and
 * draws the same commands.
 */
import { ChunkCache } from './culling.js';
import { LAYER_ENTITY, type DrawCommand, type PlaceEntity } from './frame-types.js';

/** One floor tile as the chunk cache stores it: everything but its screen
 *  position (camera). */
export interface FloorTile {
  readonly tx: number;
  readonly ty: number;
  /** Sprite key and depth, made once here instead of every frame. */
  readonly key: string;
  readonly zIndex: number;
  /** Elevation the tile is drawn lifted by (0 when terrain art is flat). */
  readonly standElevation: number;
  readonly texture: string;
  readonly placeholder: string;
  readonly frame: { x: number; y: number; w: number; h: number } | null;
  readonly anchor: [number, number];
  readonly tint: number;
  readonly alpha: number;
  /** Open-water depth (terrain-tiles waterDepth) when the tile is drawn
   *  with water art, else -1; the frame tints it by waterTint each frame. */
  readonly waterDepth: number;
}

/** One cliff sprite laid over its tile's ground: the bank of a terrace edge, or
 *  a placeholder side where no terrain art covers the tile. */
export interface CliffSide {
  readonly tx: number;
  readonly ty: number;
  readonly texture: string;
  readonly anchor: [number, number];
  /** Sprite key and depth, made once here instead of every frame. */
  readonly key: string;
  readonly zIndex: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly elevation: number;
}

export interface FloorChunk {
  /** Row-major within the chunk. */
  readonly tiles: readonly FloorTile[];
  /** Per tile row-major, sides in side order. */
  readonly cliffs: readonly CliffSide[];
}

/** What the floor commands of a frame depend on besides the floor chunks. */
export interface FloorView {
  readonly cameraX: number;
  readonly cameraY: number;
  readonly zoom: number;
  readonly screenW: number;
  readonly screenH: number;
}

/** The floor commands of the last frame, sorted back to front, and the
 *  water ones among them with their depth: their tint ripples with time. */
export interface FloorFrame {
  readonly generation: number;
  readonly view: FloorView;
  readonly commands: readonly DrawCommand[];
  readonly water: readonly DrawCommand[];
  readonly waterDepth: readonly number[];
}

function sameView(a: FloorView, b: FloorView): boolean {
  return (
    a.cameraX === b.cameraX &&
    a.cameraY === b.cameraY &&
    a.zoom === b.zoom &&
    a.screenW === b.screenW &&
    a.screenH === b.screenH
  );
}

export class FrameCache {
  readonly floor = new ChunkCache<FloorChunk>();
  /** Under a still camera the floor commands are the same every frame (the
   *  bench, and the game whenever nobody pans): computeVisibleFrame keeps
   *  them here and only re-tints the water. */
  private floorFrame: FloorFrame | null = null;

  /** Last frame's floor commands when nothing they depend on changed. */
  floorFrameFor(view: FloorView): FloorFrame | null {
    const f = this.floorFrame;
    return f && f.generation === this.floor.generation && sameView(f.view, view) ? f : null;
  }

  keepFloorFrame(frame: Omit<FloorFrame, 'generation'>): void {
    this.floorFrame = { ...frame, generation: this.floor.generation };
  }
  private sitesOf: readonly PlaceEntity[] | null = null;
  private sitesKeyValue = '';
  private roadsOf: ReadonlySet<string> | null = null;
  private roadsKeyValue = '';
  /** Entity sprite keys by kind and id, kept across frames: the same string
   *  each frame, so the sprite and glide maps hash it once, not per frame. */
  private readonly entityKeys = new Map<string, Map<number, string>>();

  /** The sprite key `${LAYER_ENTITY}:${kind}:${id}` of an entity: one stable
   *  sprite per entity (ids are unique within a kind), whatever its tile. */
  entityKey(kind: string, id: number): string {
    let byId = this.entityKeys.get(kind);
    if (!byId) {
      byId = new Map();
      this.entityKeys.set(kind, byId);
    }
    let key = byId.get(id);
    if (key === undefined) {
      key = `${LAYER_ENTITY}:${kind}:${id}`;
      byId.set(id, key);
    }
    return key;
  }

  /** A string that changes exactly when the road tiles change. The road set
   *  arrives anew with every sim state, so its identity is no signal. */
  roadsKey(roads: ReadonlySet<string>): string {
    if (roads !== this.roadsOf) {
      this.roadsKeyValue = [...roads].sort().join(';');
      this.roadsOf = roads;
    }
    return this.roadsKeyValue;
  }

  /** A string that changes exactly when the field tiles (and what grows on
   *  them) or the building plots change: fields are ground the autotiler
   *  draws, and a plot is levelled. Recomputed once per entity list, not per
   *  frame. */
  sitesKey(entities: readonly PlaceEntity[]): string {
    if (entities !== this.sitesOf) {
      const parts: string[] = [];
      for (const e of entities) {
        if (e.kind === 'field') parts.push(`${e.tx},${e.ty},${!e.crop || e.stage === 'fallow' ? 't' : 'p'}`);
        else if (e.kind === 'building') parts.push(`${e.tx},${e.ty},${e.buildingType}`);
      }
      this.sitesKeyValue = parts.join(';');
      this.sitesOf = entities;
    }
    return this.sitesKeyValue;
  }
}
