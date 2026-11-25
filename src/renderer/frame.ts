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
import { animationFrame } from './art.js';

export const LAYER_FLOOR = 0;
export const LAYER_ENTITY = 1;
export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

export type EntityKind = 'tree' | 'animal' | 'villager' | 'building';

export interface PlaceEntity {
  id: number;
  kind: EntityKind;
  tx: number;
  ty: number;
  season: string;
  direction: number; // 0..7 (0 = south, clockwise)
  action: string; // 'idle' | 'walk' | 'carry' | 'chop' | ... ('' for non-actors)
  species?: string; // tree / animal species
  stage?: string; // tree age stage / building construction stage
  buildingType?: string;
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
}

export interface FrameOptions {
  cameraX: number; // world-space center x (tile units)
  cameraY: number; // world-space center y (tile units)
  zoom: number; // integer pixel scale
  world: World;
  entities: PlaceEntity[];
  seasonIndex: number; // index into SEASONS
  artReady: boolean; // manifest art is available (used to pick texture source)
  screenW: number;
  screenH: number;
  selected: { tx: number; ty: number } | null;
  renderTime: number; // ms, drives animation frame cycling
}

export interface VisibleFrame {
  commands: DrawCommand[];
  spriteCount: number; // distinct sprites required this frame
}

/** Deterministic pseudo-random hash from (seed, a, b). */
export function hash2(seed: number, a: number, b: number): number {
  let h = (seed * 2654435761 + a * 1597334677 + b * 873456791) | 0;
  h ^= h >>> 16;
  h = (h * 2246822519) | 0;
  h ^= h >>> 13;
  h = (h * 3266489909) | 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function pick<T>(seed: number, a: number, b: number, options: T[]): T {
  return options[Math.floor(hash2(seed, a, b) * options.length)];
}

/**
 * Deterministic pseudo-random entity placement from (seed, tx, ty).
 * Roughly one entity per 4x4 tile block, capped at `count`.
 */
export function placeEntities(world: World, seed: number, count: number): PlaceEntity[] {
  const entities: PlaceEntity[] = [];
  const actions = ['idle', 'walk', 'carry'];
  const treeSpecies = ['oak', 'birch', 'pine', 'apple'];
  const treeStages = ['sapling', 'young', 'mature', 'old'];
  const buildingTypes = [
    'tent',
    'wooden_house',
    'storehouse',
    'woodcutter',
    'hunters_lodge',
    'fishers_hut',
    'smithy',
  ];
  const buildingStages = [
    'planned',
    'cleared',
    'materials',
    'under-construction',
    'active',
    'damaged',
  ];
  let id = 0;
  for (let ty = 0; ty < world.height; ty += 4) {
    for (let tx = 0; tx < world.width; tx += 4) {
      if (id >= count) break;
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const kind: EntityKind = pick(seed, tx * 7 + 1, ty * 7 + 2, [
        'tree',
        'animal',
        'villager',
        'building',
      ]);
      const season = pick(seed, tx * 3 + 5, ty * 3 + 6, SEASONS);
      const direction = Math.floor(hash2(seed, tx * 11 + 9, ty * 11 + 10) * 8);
      let action = '';
      let species: string | undefined;
      let stage: string | undefined;
      let buildingType: string | undefined;
      if (kind === 'villager') {
        action = pick(seed, tx * 13 + 3, ty * 13 + 4, actions);
      } else if (kind === 'tree') {
        species = pick(seed, tx * 17 + 1, ty * 17 + 2, treeSpecies);
        stage = pick(seed, tx * 17 + 3, ty * 17 + 4, treeStages);
      } else if (kind === 'animal') {
        species = pick(seed, tx * 19 + 1, ty * 19 + 2, [
          'deer',
          'boar',
          'rabbit',
          'wolf',
        ]);
      } else if (kind === 'building') {
        buildingType = pick(seed, tx * 23 + 1, ty * 23 + 2, buildingTypes);
        stage = pick(seed, tx * 23 + 3, ty * 23 + 4, buildingStages);
      }
      entities.push({
        id: id++,
        kind,
        tx,
        ty,
        season,
        direction,
        action,
        species,
        stage,
        buildingType,
      });
    }
    if (id >= count) break;
  }
  return entities;
}

/** Resolve the manifest game id for a placed entity. */
export function entityGameId(e: PlaceEntity): string | null {
  switch (e.kind) {
    case 'tree':
      if (e.species && e.stage) return `tree/${e.species}/${e.stage}/${e.season}`;
      return null;
    case 'animal':
      if (e.species) return `animal/${e.species}/${e.season}`;
      return null;
    case 'villager':
      return 'character/villager_base';
    case 'building':
      if (e.buildingType && e.stage)
        return `building/${e.buildingType}/${e.stage}/${e.season}`;
      return null;
  }
  return null;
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

function frameForEntity(kind: EntityKind): string {
  return `entity/${kind}`;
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

function toRect(
  rect: { x: number; y: number; width: number; height: number } | null,
): DrawCommand['frame'] {
  if (!rect) return null;
  return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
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

  const range = visibleTileRange(cameraX, cameraY, screenW, screenH, zoom);

  const commands: DrawCommand[] = [];

  // Floor tiles for visible chunks (culled to the viewport range).
  for (let ty = range.minTy; ty <= range.maxTy; ty++) {
    for (let tx = range.minTx; tx <= range.maxTx; tx++) {
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const { x, y } = worldToScreenFoot(
        tx,
        ty,
        tile.elevation,
        cameraX,
        cameraY,
        zoom,
        screenW,
        screenH,
      );
      const floorTexture = frameForTile(tile.terrain);
      commands.push({
        key: `${LAYER_FLOOR}:${tx}:${ty}`,
        layer: LAYER_FLOOR,
        tx,
        ty,
        x,
        y,
        zIndex: depthKey(tx, ty, LAYER_FLOOR),
        texture: floorTexture,
        placeholder: floorTexture,
        frame: null,
        anchor: [0, 0],
        tint:
          selected?.tx === tx && selected?.ty === ty ? 0xffff00 : seasonTint(seasonIndex),
        alpha: 1 - Math.min(tile.elevation * 0.35, 0.5),
        kind: 'floor',
      });
    }
  }

  // Cliff sides: where a tile is higher than an orthogonal neighbour.
  const sides: [number, number][] = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ];
  for (let ty = range.minTy; ty <= range.maxTy; ty++) {
    for (let tx = range.minTx; tx <= range.maxTx; tx++) {
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      for (let sideIdx = 0; sideIdx < sides.length; sideIdx++) {
        const [dx, dy] = sides[sideIdx];
        const nb = world.getTile(tx + dx, ty + dy);
        if (!nb || nb.terrain === 'water') continue;
        if (!(tile.elevation > nb.elevation + 0.05)) continue;
        const { x, y } = worldToScreenFoot(
          tx,
          ty,
          tile.elevation,
          cameraX,
          cameraY,
          zoom,
          screenW,
          screenH,
        );
        const offsetX = dx < 0 ? -TILE_WIDTH / 2 : dx > 0 ? TILE_WIDTH / 2 : 0;
        const offsetY = dy < 0 ? -TILE_HEIGHT / 2 : dy > 0 ? TILE_HEIGHT / 2 : 0;
        commands.push({
          key: `cliff:${tx}:${ty}:${sideIdx}`,
          layer: LAYER_FLOOR,
          tx,
          ty,
          x: x + offsetX,
          y: y + offsetY - tile.elevation * TILE_HEIGHT,
          zIndex: depthKey(tx, ty, 0.5),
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

  // Entities: art when available, coloured placeholders otherwise.
  for (const e of entities) {
    if (
      e.tx < range.minTx - 1 ||
      e.tx > range.maxTx + 1 ||
      e.ty < range.minTy - 1 ||
      e.ty > range.maxTy + 1
    ) {
      continue;
    }
    const tile = world.getTile(e.tx, e.ty);
    if (!tile) continue;
    const { x: footX, y: footY } = worldToScreenFoot(
      e.tx,
      e.ty,
      tile.elevation,
      cameraX,
      cameraY,
      zoom,
      screenW,
      screenH,
    );
    const key = `${LAYER_ENTITY}:${e.tx}:${e.ty}:${e.id}`;

    let texture: string;
    let frame: DrawCommand['frame'] = null;
    const anchor: [number, number] = [0, 0];
    let tint = 0xffffff;

    const placeholder = frameForEntity(e.kind);
    if (artReady) {
      const gameId = entityGameId(e);
      if (gameId) {
        texture = gameId;
        const resolved = animationFrame(
          {
            frameWidth: 48,
            frameHeight: 48,
            frameCount: 4,
            directions: 8,
            seasons: 1,
            animations: {},
          },
          e.action,
          e.direction,
          renderTime,
        );
        if (resolved && resolved.rect) {
          frame = toRect(resolved.rect);
        }
        tint =
          selected && selected.tx === e.tx && selected.ty === e.ty
            ? 0xffaa00
            : 0xffffff;
      } else {
        texture = placeholder;
      }
    } else {
      texture = placeholder;
    }

    commands.push({
      key,
      layer: LAYER_ENTITY,
      tx: e.tx,
      ty: e.ty,
      x: footX,
      y: footY,
      zIndex: depthKey(e.tx, e.ty, LAYER_ENTITY),
      texture,
      placeholder,
      frame,
      anchor,
      tint,
      alpha: 1,
      kind: 'entity',
      id: e.id,
    });
  }

  // Stable back-to-front order: layer, then world y, then world x.
  commands.sort((a, b) => a.zIndex - b.zIndex || a.tx - b.tx || a.ty - b.ty);

  const spriteCount = new Set(commands.map((c) => c.key)).size;

  return { commands, spriteCount };
}
