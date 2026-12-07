/**
 * Chunked visible-tile culling for the renderer (BRIEF: "render only visible
 * chunks").
 *
 * The map is cut into CHUNK_SIZE x CHUNK_SIZE tile chunks. Per frame the
 * renderer visits only the chunks the camera's tile range touches, and:
 *
 *  - floor tiles: their autotile pick (terrain-tiles.ts: corner grounds,
 *    terraces, roads) is computed once per chunk and kept in a ChunkCache
 *    until what it reads changes (world, art, season, snow line, fields,
 *    roads). Recomputing it for every visible tile every frame was most of
 *    the frame time;
 *  - each tile is then kept only when its sprite can reach the screen
 *    (tileOnScreen): the camera's tile range is an axis-aligned box around a
 *    screen rectangle that is a diamond in tile space, so about half of it is
 *    off screen;
 *  - entities are bucketed by chunk once per entity list (EntityChunks), so a
 *    frame looks at the entities near the camera, not all 14,000 trees.
 *
 * Pure: no PixiJS, no DOM.
 */
import { TILE_HEIGHT, TILE_WIDTH } from './iso.js';

/** Tiles per chunk side. */
export const CHUNK_SIZE = 16;

/** Inclusive tile range, as iso.ts visibleTileRange returns. */
export interface TileRange {
  readonly minTx: number;
  readonly maxTx: number;
  readonly minTy: number;
  readonly maxTy: number;
}

/** Inclusive chunk range. */
export interface ChunkRange {
  readonly minCx: number;
  readonly maxCx: number;
  readonly minCy: number;
  readonly maxCy: number;
}

/** Chunks covering `range`, clamped to a `width` x `height` tile map (empty,
 *  min > max, when the range misses the map). */
export function chunkRange(range: TileRange, width: number, height: number): ChunkRange {
  const lastCx = Math.floor((width - 1) / CHUNK_SIZE);
  const lastCy = Math.floor((height - 1) / CHUNK_SIZE);
  return {
    minCx: Math.max(0, Math.floor(range.minTx / CHUNK_SIZE)),
    maxCx: Math.min(lastCx, Math.floor(range.maxTx / CHUNK_SIZE)),
    minCy: Math.max(0, Math.floor(range.minTy / CHUNK_SIZE)),
    maxCy: Math.min(lastCy, Math.floor(range.maxTy / CHUNK_SIZE)),
  };
}

/** How far past the screen edge a floor sprite's foot may lie and still show,
 *  in unzoomed pixels. A floor sprite is one 64x32 diamond: drawn centred on
 *  its foot (terrain art, anchor [32,16]) or from it (placeholder, anchor
 *  [0,0]), lifted by up to one tile of elevation (placeholder terrain), with
 *  cliff sides offset half a tile. 1.5 tiles across and 2 tiles down cover
 *  every case (tests/renderer/culling.test.ts checks the sprite boxes). */
export const FLOOR_MARGIN_X = TILE_WIDTH * 1.5;
export const FLOOR_MARGIN_Y = TILE_HEIGHT * 2;

/** True when a floor tile whose foot is at screen (x, y) can reach a
 *  `screenW` x `screenH` viewport at integer `zoom`. */
export function tileOnScreen(x: number, y: number, zoom: number, screenW: number, screenH: number): boolean {
  const mx = FLOOR_MARGIN_X * zoom;
  const my = FLOOR_MARGIN_Y * zoom;
  return x >= -mx && x <= screenW + mx && y >= -my && y <= screenH + my;
}

/** Anything placed on a tile. */
export interface Placed {
  readonly tx: number;
  readonly ty: number;
}

/**
 * Entities bucketed by chunk. Built once per entity list (the sim feed hands
 * the renderer a new list per state, not per frame; `EntityChunks.of` keeps
 * one index per list). `within` returns the entities in the chunks covering a
 * tile range in their original list order, so draw order among entities that
 * sort equal is the same as without the index.
 */
export class EntityChunks<T extends Placed> {
  private static readonly cache = new WeakMap<readonly Placed[], EntityChunks<Placed>>();
  /** chunk key -> indices into `entities`, ascending. */
  private readonly buckets = new Map<number, number[]>();

  constructor(private readonly entities: readonly T[]) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const key = chunkKey(Math.floor(e.tx / CHUNK_SIZE), Math.floor(e.ty / CHUNK_SIZE));
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = [];
        this.buckets.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  /** The index for `entities`, built on first use. */
  static of<T extends Placed>(entities: readonly T[]): EntityChunks<T> {
    let index = EntityChunks.cache.get(entities) as EntityChunks<T> | undefined;
    if (!index) {
      index = new EntityChunks(entities);
      EntityChunks.cache.set(entities, index as unknown as EntityChunks<Placed>);
    }
    return index;
  }

  /** Entities whose tile lies in `range`, in list order. */
  within(range: TileRange): T[] {
    const minCx = Math.floor(range.minTx / CHUNK_SIZE);
    const maxCx = Math.floor(range.maxTx / CHUNK_SIZE);
    const minCy = Math.floor(range.minTy / CHUNK_SIZE);
    const maxCy = Math.floor(range.maxTy / CHUNK_SIZE);
    const hits: number[] = [];
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.buckets.get(chunkKey(cx, cy));
        if (!bucket) continue;
        for (const i of bucket) {
          const e = this.entities[i];
          if (e.tx >= range.minTx && e.tx <= range.maxTx && e.ty >= range.minTy && e.ty <= range.maxTy) hits.push(i);
        }
      }
    }
    hits.sort((a, b) => a - b);
    return hits.map((i) => this.entities[i]);
  }
}

/** One number per chunk; chunks may lie off the map (negative coordinates). */
function chunkKey(cx: number, cy: number): number {
  return (cy + 4096) * 8192 + (cx + 4096);
}

/**
 * Per-chunk results kept until any input they were computed from changes.
 * `use(signature)` is called once per frame with those inputs; when any
 * element differs (by identity) from last frame's, every chunk is dropped.
 */
export class ChunkCache<T> {
  private signature: readonly unknown[] = [];
  private readonly chunks = new Map<number, T>();
  /** Chunks computed since construction (for tests and the devlog). */
  builds = 0;

  use(signature: readonly unknown[]): void {
    const same =
      signature.length === this.signature.length && signature.every((v, i) => Object.is(v, this.signature[i]));
    if (!same) {
      this.chunks.clear();
      this.signature = [...signature];
    }
  }

  get(cx: number, cy: number, build: () => T): T {
    const key = chunkKey(cx, cy);
    let chunk = this.chunks.get(key);
    if (chunk === undefined) {
      chunk = build();
      this.builds++;
      this.chunks.set(key, chunk);
    }
    return chunk;
  }
}
