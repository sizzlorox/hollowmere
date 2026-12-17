/**
 * Pure per-frame compute for the Hollowmere isometric renderer.
 *
 * Extracted from `Renderer.render()` so the visible-chunk culling, depth
 * sorting and batching logic can be tested headlessly (no DOM, no WebGL). It
 * produces a sorted list of draw commands; the `Renderer` applies them to pooled
 * sprites. No simulation state is mutated and no PixiJS call is made here, so
 * the cost of one frame can be measured directly.
 *
 * Batching: every command names a single texture (an atlas frame for placeholders
 * or a manifest game id for PixelLab art). The renderer groups consecutive
 * commands sharing the same `texture` in a single atlas batch.
 *
 * The data types live in frame-types.ts and the floor in frame-floor.ts; this
 * module re-exports the types, so importers use frame.ts alone.
 */

import { TILE_WIDTH, TILE_HEIGHT, visibleTileRange } from './iso.js';
import { snowLine, worldGroundGrid, type GroundGrid } from './terrain-tiles.js';
import { waterTint } from './tile-shade.js';
import { FrameCache, type FloorView } from './frame-cache.js';
import { floorChunk, floorCommands } from './frame-floor.js';
import { entityCommands, entityDepth } from './frame-entities.js';
import { fadeOccluders } from './see-through.js';
import {
  SEASONS,
  drawOrder,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
  type VisibleFrame,
} from './frame-types.js';

export { buildingStageTint, entityDepth } from './frame-entities.js';

export {
  drawOrder,
  LAYER_ENTITY,
  LAYER_FLOOR,
  SEASONS,
  type DrawCommand,
  type EntityKind,
  type FrameOptions,
  type PlaceEntity,
  type VisibleFrame,
} from './frame-types.js';

/**
 * The same command drawn at the fractional tile (gx, gy) instead of its tile:
 * shifts the sprite on screen and re-sorts it, so interpolated villagers and
 * animals glide (see interpolate.ts). `zoom` is the camera's pixel scale.
 */
export function glideCommand(cmd: DrawCommand, gx: number, gy: number, zoom: number): DrawCommand {
  const dx = gx - cmd.tx;
  const dy = gy - cmd.ty;
  const kind = cmd.entityKind ?? 'villager';
  return {
    ...cmd,
    x: cmd.x + Math.round((dx - dy) * (TILE_WIDTH / 2) * zoom),
    y: cmd.y + Math.round((dx + dy) * (TILE_HEIGHT / 2) * zoom),
    zIndex: entityDepth(gx, gy, kind),
  };
}

/** Where the camera should start: the centre of the camp's buildings, else
 *  of its villagers; null before the sim has placed anyone. */
export function campFocus(entities: ReadonlyArray<PlaceEntity>): { x: number; y: number } | null {
  for (const kind of ['building', 'villager'] as const) {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (const e of entities) {
      if (e.kind !== kind) continue;
      n += 1;
      sx += e.tx;
      sy += e.ty;
    }
    if (n > 0) return { x: Math.round(sx / n), y: Math.round(sy / n) };
  }
  return null;
}

const NO_ROADS: ReadonlySet<string> = new Set();

/**
 * Compute one visible frame: cull tiles and entities to the viewport, resolve
 * art/placeholder texture and frame, assign depth zIndex, and return commands
 * sorted by zIndex (back to front).
 *
 * The returned commands are grouped so the renderer can draw consecutive
 * commands sharing the same `texture` in a single atlas batch.
 */
export function computeVisibleFrame(options: FrameOptions): VisibleFrame {
  const {
    cameraX,
    cameraY,
    zoom,
    world,
    entities,
    seasonIndex,
    artReady,
    screenW,
    screenH,
    selected,
    renderTime,
  } = options;
  const art = artReady ? options.art ?? null : null;
  const season = SEASONS[seasonIndex] ?? SEASONS[1];

  const range = visibleTileRange(cameraX, cameraY, screenW, screenH, zoom);

  // With art, the ground is autotiled (transitions, terrace banks, roads) on
  // the flat 2:1 grid: terrace tiles paint height inside their own diamond,
  // so floor and everything standing on it is drawn unlifted.
  const roads = options.roads ?? NO_ROADS;
  const snowCover = options.snowCover ?? 0;

  // Floor tiles and cliff sides, chunk by chunk (culling.ts): each chunk's
  // autotiling is cached until what it reads changes; per frame only the
  // screen position of the tiles that can reach the screen is computed.
  const cache = options.cache ?? new FrameCache();
  cache.floor.use([
    world,
    art,
    season,
    seasonIndex,
    season === 'Summer' ? Infinity : snowLine(snowCover),
    cache.fieldsKey(entities),
    cache.roadsKey(roads),
  ]);
  let ground: GroundGrid | null | undefined;
  const groundGrid = (): GroundGrid | null =>
    (ground ??= art ? worldGroundGrid(world, { season, snowCover, entities, roads }) : null);
  const view: FloorView = {
    cameraX,
    cameraY,
    zoom,
    screenW,
    screenH,
    selTx: selected ? selected.tx : NaN,
    selTy: selected ? selected.ty : NaN,
  };
  const kept = cache.floorFrameFor(view);
  if (kept) {
    // Same camera, selection and ground as last frame: the same commands;
    // only the water's ripple moves with time.
    for (let i = 0; i < kept.water.length; i++) {
      const c = kept.water[i];
      c.tint = waterTint(kept.waterDepth[i], c.tx, c.ty, renderTime);
    }
  }
  const floor =
    kept ??
    floorCommands(
      range,
      view,
      (cx, cy) => cache.floor.get(cx, cy, () => floorChunk(world, art, season, seasonIndex, groundGrid(), cx, cy)),
      world,
      renderTime,
    );
  if (!kept) cache.keepFloorFrame(floor);

  // Entities near the camera, in draw order (frame-entities.ts): art when
  // available, coloured placeholders otherwise.
  const entityList = entityCommands({
    world,
    entities,
    art,
    range,
    cameraX,
    cameraY,
    zoom,
    screenW,
    screenH,
    selected,
    renderTime,
    cache,
  });

  // Stable back-to-front order: layer, then world y, then world x. Floor and
  // entities each come sorted; merge the two.
  const commands = mergeSorted(floor.commands, entityList);
  // Houses and trees in front of the watched villager fade (see-through.ts).
  fadeOccluders(commands, selected, zoom);

  return { commands };
}

/** Two lists each in drawOrder as one, as a stable sort of `first` followed
 *  by `second` would order them (ties keep `first`'s command first). */
export function mergeSorted(first: readonly DrawCommand[], second: readonly DrawCommand[]): DrawCommand[] {
  const out: DrawCommand[] = new Array(first.length + second.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < first.length && j < second.length) {
    out[k++] = drawOrder(second[j], first[i]) < 0 ? second[j++] : first[i++];
  }
  while (i < first.length) out[k++] = first[i++];
  while (j < second.length) out[k++] = second[j++];
  return out;
}
