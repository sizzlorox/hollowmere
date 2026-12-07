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
 */

import { World } from '../sim/worldgen.js';
import {
  TILE_WIDTH,
  TILE_HEIGHT,
  depthKey,
  visibleTileRange,
} from './iso.js';
import { entityArt, terrainArt, type ArtLookup } from './art.js';
import { buildingFootprint, placeholderFrameName, placeholderSpecs, type PlaceholderSpec } from './atlas.js';
import { pickTerrain, snowLine, worldGroundGrid, type GroundGrid } from './terrain-tiles.js';
import { CHUNK_SIZE, EntityChunks, chunkRange, tileOnScreen } from './culling.js';
import { FrameCache, type CliffSide, type FloorChunk, type FloorTile } from './frame-cache.js';

export const LAYER_FLOOR = 0;
export const LAYER_ENTITY = 1;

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
export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

/** `field`: one crop tile of an economy field, ground cover drawn under
 *  everything else on its tile. */
export type EntityKind = 'tree' | 'animal' | 'villager' | 'building' | 'field';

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
  anchor: [number, number]; // foot pivot in pixels from the frame top-left
  tint: number;
  alpha: number;
  kind: 'floor' | 'cliff' | 'entity';
  id?: number; // set for entities only
  entityKind?: EntityKind; // set for entities only
}

export interface FrameOptions {
  cameraX: number; // world-space center x (tile units)
  cameraY: number; // world-space center y (tile units)
  zoom: number; // integer pixel scale
  world: World;
  entities: PlaceEntity[];
  seasonIndex: number; // index into SEASONS
  artReady: boolean; // manifest art is loaded; art is only used when true
  /** The PixelLab manifest; keys are looked up by the game-id.ts convention.
   *  Null or absent: every sprite is a placeholder. */
  art?: ArtLookup | null;
  screenW: number;
  screenH: number;
  selected: { tx: number; ty: number } | null;
  renderTime: number; // ms, drives animation frame cycling
  /** Climate snow cover: snow lies on the ground above snowLine() (terrain-tiles.ts). */
  snowCover?: number;
  /** Road tiles as "x,y" (sim council roads). */
  roads?: ReadonlySet<string>;
  /** Floor chunks kept from earlier frames (the Renderer's). Absent: this
   *  frame computes every chunk it draws. Same commands either way. */
  cache?: FrameCache;
}

const NO_ROADS: ReadonlySet<string> = new Set();

export interface VisibleFrame {
  commands: DrawCommand[];
  spriteCount: number; // distinct sprites required this frame
}

function seasonTint(seasonIndex: number): number {
  switch (SEASONS[seasonIndex]) {
    case 'Spring':
      return 0x9dd28a; // light green
    case 'Summer':
      return 0x7a9e5d; // saturated green
    case 'Autumn':
      return 0xc78f4a; // golden orange
    case 'Winter':
    default:
      return 0xd9e2ec; // pale snow
  }
}

function frameForTile(terrain: string): string {
  switch (terrain) {
    case 'grass':
      return 'floor/grass';
    case 'dirt':
      return 'floor/dirt';
    case 'water':
      return 'floor/water';
    case 'stone':
      return 'floor/stone';
  }
  return 'floor/grass';
}

/** World -> screen for a tile foot, matching Camera.toScreen (integer pixels). */
function worldToScreenFoot(
  tx: number,
  ty: number,
  elevation: number,
  cameraX: number,
  cameraY: number,
  zoom: number,
  screenW: number,
  screenH: number,
): { x: number; y: number } {
  const x = (tx - ty) * (TILE_WIDTH / 2);
  const y = (tx + ty) * (TILE_HEIGHT / 2) - elevation * TILE_HEIGHT;
  const centerX = (cameraX - cameraY) * (TILE_WIDTH / 2);
  const centerY = (cameraX + cameraY) * (TILE_HEIGHT / 2);
  return {
    x: Math.round((x - centerX) * zoom) + screenW / 2,
    y: Math.round((y - centerY) * zoom) + screenH / 2,
  };
}

/** Orthogonal neighbours a placeholder cliff side can face. */
const CLIFF_SIDES: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

/**
 * The floor of one map chunk: each tile's autotile pick (or placeholder) and,
 * where no terrain art covers a tile, the cliff sides toward lower
 * neighbours. Camera-independent, so the FrameCache keeps it across frames.
 */
function floorChunk(
  world: World,
  art: ArtLookup | null,
  season: string,
  seasonIndex: number,
  ground: GroundGrid | null,
  cx: number,
  cy: number,
): FloorChunk {
  const tiles: FloorTile[] = [];
  const cliffs: CliffSide[] = [];
  const hasArt = (key: string): boolean => art!.entry(key) !== null;
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  for (let ty = y0; ty < y0 + CHUNK_SIZE; ty++) {
    for (let tx = x0; tx < x0 + CHUNK_SIZE; tx++) {
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const pick = ground ? pickTerrain(ground, tx, ty, season, hasArt) : null;
      const floorPlaceholder = frameForTile(tile.terrain);
      const pickEntry = pick ? art!.entry(pick.key) : null;
      const floorArt = pick && pickEntry
        ? { gameId: pick.key, frame: null, anchor: pickEntry.anchor }
        : art ? terrainArt(art, tile.terrain, season) : null;
      tiles.push({
        tx,
        ty,
        standElevation: art ? 0 : tile.elevation,
        texture: floorArt?.gameId ?? floorPlaceholder,
        placeholder: floorPlaceholder,
        frame: floorArt?.frame ?? null,
        anchor: floorArt?.anchor ?? [0, 0],
        // PixelLab tiles carry their own season and light: no wash over them,
        // and opaque so neighbouring tiles leave no dark seams.
        tint: floorArt ? 0xffffff : seasonTint(seasonIndex),
        alpha: floorArt ? 1 : 1 - Math.min(tile.elevation * 0.35, 0.5),
      });
      // Tiles drawn by terrain art paint their own banks: no cliff sides.
      if (floorArt) continue;
      // Cliff sides: where a tile is higher than an orthogonal neighbour.
      for (let sideIdx = 0; sideIdx < CLIFF_SIDES.length; sideIdx++) {
        const [dx, dy] = CLIFF_SIDES[sideIdx];
        const nb = world.getTile(tx + dx, ty + dy);
        if (!nb || nb.terrain === 'water') continue;
        if (!(tile.elevation > nb.elevation + 0.05)) continue;
        cliffs.push({
          tx,
          ty,
          sideIdx,
          offsetX: dx < 0 ? -TILE_WIDTH / 2 : dx > 0 ? TILE_WIDTH / 2 : 0,
          offsetY: dy < 0 ? -TILE_HEIGHT / 2 : dy > 0 ? TILE_HEIGHT / 2 : 0,
          elevation: tile.elevation,
        });
      }
    }
  }
  return { tiles, cliffs };
}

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
          tint: isSelected ? 0xffff00 : t.tint,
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

  const spriteCount = new Set(commands.map((c) => c.key)).size;

  return { commands, spriteCount };
}
