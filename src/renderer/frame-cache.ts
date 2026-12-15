/**
 * What computeVisibleFrame keeps between frames: the floor of each map chunk
 * (culling.ts ChunkCache), so terrain autotiling runs once per chunk instead
 * of once per visible tile per frame. The Renderer owns one FrameCache;
 * without one (tests, one-off frames) every frame computes from scratch and
 * draws the same commands.
 */
import { ChunkCache } from './culling.js';
import type { PlaceEntity } from './frame.js';

/** One floor tile as the chunk cache stores it: everything but its screen
 *  position (camera) and selection tint (input). */
export interface FloorTile {
  readonly tx: number;
  readonly ty: number;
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

/** One placeholder cliff side (only where no terrain art covers the tile). */
export interface CliffSide {
  readonly tx: number;
  readonly ty: number;
  readonly sideIdx: number;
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

export class FrameCache {
  readonly floor = new ChunkCache<FloorChunk>();
  private fieldsOf: readonly PlaceEntity[] | null = null;
  private fieldsKeyValue = '';
  private roadsOf: ReadonlySet<string> | null = null;
  private roadsKeyValue = '';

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
   *  them) change: fields are ground the autotiler draws. Recomputed once
   *  per entity list, not per frame. */
  fieldsKey(entities: readonly PlaceEntity[]): string {
    if (entities !== this.fieldsOf) {
      const parts: string[] = [];
      for (const e of entities) {
        if (e.kind === 'field') parts.push(`${e.tx},${e.ty},${!e.crop || e.stage === 'fallow' ? 't' : 'p'}`);
      }
      this.fieldsKeyValue = parts.join(';');
      this.fieldsOf = entities;
    }
    return this.fieldsKeyValue;
  }
}
