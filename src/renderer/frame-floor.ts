/**
 * The floor of the frame compute (frame.ts): each map chunk's tiles and
 * placeholder cliff sides, and the world -> screen foot every command uses.
 */

import type { World } from '../sim/worldgen.js';
import { TILE_WIDTH, TILE_HEIGHT } from './iso.js';
import { footAnchor, terrainArt, type ArtLookup, type SpriteArt } from './art.js';
import { waterDepth, type GroundGrid } from './terrain-tiles.js';
import { pickSeasonGround } from './season-ground.js';
import { CHUNK_SIZE } from './culling.js';
import type { CliffSide, FloorChunk, FloorTile } from './frame-cache.js';
import { SEASONS } from './frame-types.js';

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
export function worldToScreenFoot(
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

/** Terrain art for a tile: the autotile pick when the manifest has it, else
 *  the plain terrain key; null draws the placeholder. Either way the pivot
 *  is footAnchor() of the manifest foot anchor, as for every entity, so the
 *  ground and what stands on it share one tile foot. */
function floorArt(
  art: ArtLookup | null,
  ground: GroundGrid | null,
  tx: number,
  ty: number,
  terrain: string,
  season: string,
): SpriteArt | null {
  if (!art) return null;
  const pick = ground ? pickSeasonGround(ground, tx, ty, season, (key) => art.entry(key) !== null) : null;
  const pickEntry = pick ? art.entry(pick.key) : null;
  if (pick && pickEntry) return { gameId: pick.key, frame: null, anchor: footAnchor(pickEntry.anchor) };
  return terrainArt(art, terrain, season);
}

/**
 * The floor of one map chunk: each tile's autotile pick (or placeholder) and,
 * where no terrain art covers a tile, the cliff sides toward lower
 * neighbours. Camera-independent, so the FrameCache keeps it across frames.
 */
export function floorChunk(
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
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  for (let ty = y0; ty < y0 + CHUNK_SIZE; ty++) {
    for (let tx = x0; tx < x0 + CHUNK_SIZE; tx++) {
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const floorPlaceholder = frameForTile(tile.terrain);
      const sprite = floorArt(art, ground, tx, ty, tile.terrain, season);
      tiles.push({
        tx,
        ty,
        standElevation: art ? 0 : tile.elevation,
        texture: sprite?.gameId ?? floorPlaceholder,
        placeholder: floorPlaceholder,
        frame: sprite?.frame ?? null,
        // A placeholder floor diamond is drawn from its top-left: (x, y) is
        // the tile's top-left, as footAnchor() assumes.
        anchor: sprite?.anchor ?? [0, 0],
        // PixelLab tiles carry their own season and light: no wash over them,
        // and opaque so neighbouring tiles leave no dark seams.
        tint: sprite ? 0xffffff : seasonTint(seasonIndex),
        alpha: sprite ? 1 : 1 - Math.min(tile.elevation * 0.35, 0.5),
        waterDepth: sprite && ground ? waterDepth(ground, tx, ty) : -1,
      });
      // Tiles drawn by terrain art paint their own banks: no cliff sides.
      if (sprite) continue;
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
