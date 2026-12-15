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

import {
  TILE_WIDTH,
  TILE_HEIGHT,
  depthKey,
  visibleTileRange,
} from './iso.js';
import { entityArt } from './art.js';
import { isDrawn } from './game-id.js';
import { buildingFootprint, placeholderFrameName, placeholderSpecs, type PlaceholderSpec } from './atlas.js';
import { snowLine, worldGroundGrid, type GroundGrid } from './terrain-tiles.js';
import { waterTint } from './tile-shade.js';
import { EntityChunks, chunkRange, tileOnScreen } from './culling.js';
import { FrameCache, type FloorChunk } from './frame-cache.js';
import { floorChunk, worldToScreenFoot } from './frame-floor.js';
import { fadeOccluders } from './see-through.js';
import {
  LAYER_ENTITY,
  LAYER_FLOOR,
  SEASONS,
  type DrawCommand,
  type EntityKind,
  type FrameOptions,
  type PlaceEntity,
  type VisibleFrame,
} from './frame-types.js';

export {
  LAYER_ENTITY,
  LAYER_FLOOR,
  SEASONS,
  type DrawCommand,
  type EntityKind,
  type FrameOptions,
  type PlaceEntity,
  type VisibleFrame,
} from './frame-types.js';

/** Every entity draws above every floor tile and cliff. */
const ENTITY_DEPTH_BASE = depthKey(0, 0, LAYER_ENTITY);
/** Draw order among entities whose foot rows tie: a villager on a tree's or a
 *  building's front row stands in front of it. */
const ENTITY_SUBLAYER: Record<EntityKind, number> = { field: -0.5, building: 0, tree: 1, animal: 2, villager: 3 };
const SUBLAYERS = 4;

/** Placeholder specs by frame name (pure; the atlas draws the same specs). */
const PLACEHOLDERS: ReadonlyMap<string, PlaceholderSpec> = new Map(placeholderSpecs().map((s) => [s.name, s]));

/** Tint for a building that is no longer in good repair. */
const BUILDING_STAGE_TINT: Readonly<Record<string, number>> = {
  damaged: 0xd8b8a0,
  abandoned: 0xa0a0a0,
  ruin: 0x808080,
};

/** Stages whose manifest key is an alias of another stage's picture
 *  (building-manifest.js: abandoned is the damaged state), so only the tint
 *  tells them apart. */
const ALIASED_STAGES: ReadonlySet<string> = new Set(['abandoned']);

/**
 * Tint for a building at `stage` drawn with manifest key `gameId` (null: the
 * placeholder). Disrepair is tinted only where the art does not show it: on a
 * placeholder, on art borrowed from another stage, or on an aliased stage.
 */
export function buildingStageTint(stage: string, gameId: string | null): number {
  const tint = BUILDING_STAGE_TINT[stage];
  if (tint === undefined) return 0xffffff;
  const ownArt = gameId !== null && gameId.split('/')[2] === stage && !ALIASED_STAGES.has(stage);
  return ownArt ? 0xffffff : tint;
}

/**
 * zIndex of an entity whose front-most foot tile is (fx, fy); fractional while
 * gliding between tiles.
 *
 * Order is foot position, then layer: first the foot's screen row (fx + fy,
 * the "y" of the foot on screen), then the entity layer, then the foot's
 * screen column (fx - fy). The layer comes before the column on purpose: a 2x2
 * house sorts on its front corner, and a villager beside its front face can
 * share that corner's row while having a smaller column; the layer keeps it in
 * front, as the brief requires. Objects on the same row never overlap, so the
 * column only makes the order stable.
 */
export function entityDepth(fx: number, fy: number, kind: EntityKind): number {
  const column = (fx - fy + 4096) / 8192; // 0..1
  return ENTITY_DEPTH_BASE + (fx + fy) * SUBLAYERS + ENTITY_SUBLAYER[kind] + column * 0.5;
}

/** Front-most foot tile of an entity: a building sorts on its footprint's front edge. */
function frontTile(e: PlaceEntity): { fx: number; fy: number } {
  if (e.kind !== 'building') return { fx: e.tx, fy: e.ty };
  const { w, h } = buildingFootprint(e.buildingType);
  return { fx: e.tx + w - 1, fy: e.ty + h - 1 };
}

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

  const commands: DrawCommand[] = [];

  // With art, the ground is autotiled (transitions, terrace banks, roads) on
  // the flat 2:1 grid: terrace tiles paint height inside their own diamond,
  // so floor and everything standing on it is drawn unlifted.
  const standElevation = (elevation: number): number => (art ? 0 : elevation);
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
  const buildChunk = (cx: number, cy: number): FloorChunk =>
    floorChunk(world, art, season, seasonIndex, groundGrid(), cx, cy);
  const chunks = chunkRange(range, world.width, world.height);
  const inRange = (tx: number, ty: number): boolean =>
    tx >= range.minTx && tx <= range.maxTx && ty >= range.minTy && ty <= range.maxTy;
  for (let cy = chunks.minCy; cy <= chunks.maxCy; cy++) {
    for (let cx = chunks.minCx; cx <= chunks.maxCx; cx++) {
      const chunk = cache.floor.get(cx, cy, () => buildChunk(cx, cy));
      for (const t of chunk.tiles) {
        if (!inRange(t.tx, t.ty)) continue;
        const { x, y } = worldToScreenFoot(t.tx, t.ty, t.standElevation, cameraX, cameraY, zoom, screenW, screenH);
        if (!tileOnScreen(x, y, zoom, screenW, screenH)) continue;
        const isSelected = selected?.tx === t.tx && selected?.ty === t.ty;
        commands.push({
          key: `${LAYER_FLOOR}:${t.tx}:${t.ty}`,
          layer: LAYER_FLOOR,
          tx: t.tx,
          ty: t.ty,
          x,
          y,
          zIndex: depthKey(t.tx, t.ty, LAYER_FLOOR),
          texture: t.texture,
          placeholder: t.placeholder,
          frame: t.frame,
          anchor: t.anchor,
          // Open water darkens with depth and ripples (tile-shade waterTint).
          tint: isSelected ? 0xffff00 : t.waterDepth > 0 ? waterTint(t.waterDepth, t.tx, t.ty, renderTime) : t.tint,
          alpha: t.alpha,
          kind: 'floor',
        });
      }
      for (const c of chunk.cliffs) {
        if (!inRange(c.tx, c.ty)) continue;
        const { x, y } = worldToScreenFoot(c.tx, c.ty, c.elevation, cameraX, cameraY, zoom, screenW, screenH);
        if (!tileOnScreen(x, y, zoom, screenW, screenH)) continue;
        commands.push({
          key: `cliff:${c.tx}:${c.ty}:${c.sideIdx}`,
          layer: LAYER_FLOOR,
          tx: c.tx,
          ty: c.ty,
          x: x + c.offsetX,
          y: y + c.offsetY - c.elevation * TILE_HEIGHT,
          zIndex: depthKey(c.tx, c.ty, 0.5),
          texture: 'cliff/side',
          placeholder: 'cliff/side',
          frame: null,
          // Atlas-only placeholder (no manifest art): drawn from its
          // top-left, offset by the side it faces.
          anchor: [0, 0],
          tint: 0xffffff,
          alpha: 1,
          kind: 'cliff',
        });
      }
    }
  }

  // Entities near the camera (chunk index), art when available, coloured
  // placeholders otherwise.
  const entityRange = {
    minTx: range.minTx - 1,
    maxTx: range.maxTx + 1,
    minTy: range.minTy - 1,
    maxTy: range.maxTy + 1,
  };
  for (const e of EntityChunks.of(entities).within(entityRange)) {
    if (!isDrawn(e)) continue;
    const tile = world.getTile(e.tx, e.ty);
    if (!tile) continue;
    const { x: footX, y: footY } = worldToScreenFoot(
      e.tx,
      e.ty,
      standElevation(tile.elevation),
      cameraX,
      cameraY,
      zoom,
      screenW,
      screenH,
    );
    // One stable sprite per entity: ids are unique within a kind, and the key
    // does not change when the entity moves.
    const key = `${LAYER_ENTITY}:${e.kind}:${e.id}`;

    const placeholder = placeholderFrameName(e);
    const spec = PLACEHOLDERS.get(placeholder);
    // Placeholder pivot: the spec's foot pixel lands on the tile centre, which
    // is half a tile right and down of the floor sprite's top-left.
    const placeholderAnchor: [number, number] = spec
      ? [spec.foot[0] - TILE_WIDTH / 2, spec.foot[1] - TILE_HEIGHT / 2]
      : [0, 0];
    const sprite = art ? entityArt(art, e, renderTime) : null;
    const texture = sprite?.gameId ?? placeholder;
    const frame = sprite?.frame ?? null;
    const anchor = sprite?.anchor ?? placeholderAnchor;
    // Disrepair keeps its tint only where the art does not show it.
    const stageTint = e.kind === 'building' && e.stage ? buildingStageTint(e.stage, sprite?.gameId ?? null) : 0xffffff;
    const tint = sprite && selected && selected.tx === e.tx && selected.ty === e.ty ? 0xffaa00 : stageTint;

    const front = frontTile(e);
    commands.push({
      key,
      layer: LAYER_ENTITY,
      tx: e.tx,
      ty: e.ty,
      x: footX,
      y: footY,
      zIndex: entityDepth(front.fx, front.fy, e.kind),
      texture,
      placeholder,
      frame,
      anchor,
      tint,
      alpha: 1,
      kind: 'entity',
      id: e.id,
      entityKind: e.kind,
    });
  }

  // Stable back-to-front order: layer, then world y, then world x.
  commands.sort((a, b) => a.zIndex - b.zIndex || a.tx - b.tx || a.ty - b.ty);
  // Houses and trees in front of the watched villager fade (see-through.ts).
  fadeOccluders(commands, selected, zoom);

  return { commands };
}
