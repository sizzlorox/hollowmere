/**
 * The floor of the frame compute (frame.ts): each map chunk's tiles, the
 * cliffs over them, and the world -> screen foot every command uses.
 */

import type { World } from '../sim/worldgen.js';
import { TILE_WIDTH, TILE_HEIGHT, depthKey } from './iso.js';
import { footAnchor, terrainArt, type ArtLookup, type SpriteArt } from './art.js';
import { flatGround, waterDepth, type GroundGrid } from './terrain-tiles.js';
import { bankShade } from './banks.js';
import { shadeTint, waterTint } from './tile-shade.js';
import { pickSeasonGround } from './season-ground.js';
import { CHUNK_SIZE, chunkRange, tileOnScreen, type TileRange } from './culling.js';
import type { CliffSide, FloorChunk, FloorFrame, FloorTile, FloorView } from './frame-cache.js';
import { LAYER_FLOOR, SEASONS, drawOrder, type DrawCommand } from './frame-types.js';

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
 *  the plain terrain key (null draws the placeholder), and on a cliff tile the
 *  bank laid over that ground. Every pivot is footAnchor() of the manifest
 *  foot anchor, as for every entity, so the ground and what stands on it share
 *  one tile foot. */
function floorArt(
  art: ArtLookup | null,
  ground: { readonly terraced: GroundGrid; readonly flat: GroundGrid } | null,
  tx: number,
  ty: number,
  terrain: string,
  season: string,
): { ground: SpriteArt | null; bank: SpriteArt | null } {
  if (!art) return { ground: null, bank: null };
  const pickOn = (grid: GroundGrid): { cliff: boolean; sprite: SpriteArt } | null => {
    const pick = pickSeasonGround(grid, tx, ty, season, (key) => art.entry(key) !== null);
    const entry = pick && art.entry(pick.key);
    if (!pick || !entry) return null;
    return {
      cliff: pick.kind === 'cliff',
      sprite: { gameId: pick.key, frame: null, anchor: footAnchor(entry.anchor) },
    };
  };
  const top = ground && pickOn(ground.terraced);
  const under = top?.cliff ? pickOn(ground!.flat) : top;
  return {
    ground: under?.sprite ?? terrainArt(art, terrain, season),
    bank: top?.cliff ? top.sprite : null,
  };
}

/** Tint of a tile's ground art: white, or shaded in front of a bank. */
function groundTint(ground: GroundGrid | null, tx: number, ty: number, season: string): number {
  if (!ground?.bank) return 0xffffff;
  return shadeTint(bankShade(ground.bank, tx, ty), season === 'Winter' || ground.ground(tx, ty) === 'snow');
}

/**
 * The floor of one map chunk: each tile's autotile pick (or placeholder), the
 * banks of its terrace edges and, where no terrain art covers a tile, the
 * placeholder cliff sides toward lower neighbours. Camera-independent, so the
 * FrameCache keeps it across frames.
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
  const grounds = ground && { terraced: ground, flat: flatGround(ground) };
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  for (let ty = y0; ty < y0 + CHUNK_SIZE; ty++) {
    for (let tx = x0; tx < x0 + CHUNK_SIZE; tx++) {
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const floorPlaceholder = frameForTile(tile.terrain);
      const { ground: sprite, bank } = floorArt(art, grounds, tx, ty, tile.terrain, season);
      tiles.push({
        tx,
        ty,
        key: `${LAYER_FLOOR}:${tx}:${ty}`,
        zIndex: depthKey(tx, ty, LAYER_FLOOR),
        standElevation: art ? 0 : tile.elevation,
        texture: sprite?.gameId ?? floorPlaceholder,
        placeholder: floorPlaceholder,
        frame: sprite?.frame ?? null,
        // A placeholder floor diamond is drawn from its top-left: (x, y) is
        // the tile's top-left, as footAnchor() assumes.
        anchor: sprite?.anchor ?? [0, 0],
        // PixelLab tiles carry their own season and light: only a bank shades
        // them, and they are opaque so neighbouring tiles leave no dark seams.
        tint: sprite ? groundTint(ground, tx, ty, season) : seasonTint(seasonIndex),
        alpha: sprite ? 1 : 1 - Math.min(tile.elevation * 0.35, 0.5),
        waterDepth: sprite && ground ? waterDepth(ground, tx, ty) : -1,
      });
      if (bank) {
        cliffs.push({
          tx,
          ty,
          texture: bank.gameId,
          anchor: bank.anchor,
          key: `cliff:${tx}:${ty}`,
          zIndex: depthKey(tx, ty, 0.5),
          offsetX: 0,
          offsetY: 0,
          elevation: 0,
        });
      }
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
          texture: 'cliff/side',
          // Atlas-only placeholder (no manifest art): drawn from its
          // top-left, offset by the side it faces.
          anchor: [0, 0],
          key: `cliff:${tx}:${ty}:${sideIdx}`,
          zIndex: depthKey(tx, ty, 0.5),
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
 * The floor and cliff commands of a frame, in drawOrder: every floor tile and
 * cliff side of the chunks covering `range` whose sprite can reach the
 * screen (culling.ts). `chunk` returns a chunk's cached floor. Water
 * commands are listed apart, with their depth, so a still frame can re-tint
 * them without rebuilding the rest.
 */
export function floorCommands(
  range: TileRange,
  view: FloorView,
  chunk: (cx: number, cy: number) => FloorChunk,
  world: { readonly width: number; readonly height: number },
  renderTime: number,
): Omit<FloorFrame, 'generation'> {
  const { cameraX, cameraY, zoom, screenW, screenH } = view;
  const commands: DrawCommand[] = [];
  const water: DrawCommand[] = [];
  const depths: number[] = [];
  const chunks = chunkRange(range, world.width, world.height);
  const inRange = (tx: number, ty: number): boolean =>
    tx >= range.minTx && tx <= range.maxTx && ty >= range.minTy && ty <= range.maxTy;
  for (let cy = chunks.minCy; cy <= chunks.maxCy; cy++) {
    for (let cx = chunks.minCx; cx <= chunks.maxCx; cx++) {
      const { tiles, cliffs } = chunk(cx, cy);
      for (const t of tiles) {
        if (!inRange(t.tx, t.ty)) continue;
        const { x, y } = worldToScreenFoot(t.tx, t.ty, t.standElevation, cameraX, cameraY, zoom, screenW, screenH);
        if (!tileOnScreen(x, y, zoom, screenW, screenH)) continue;
        const rippling = t.waterDepth > 0;
        const cmd: DrawCommand = {
          key: t.key,
          layer: LAYER_FLOOR,
          tx: t.tx,
          ty: t.ty,
          x,
          y,
          zIndex: t.zIndex,
          texture: t.texture,
          placeholder: t.placeholder,
          frame: t.frame,
          anchor: t.anchor,
          // Open water darkens with depth and ripples (tile-shade waterTint).
          tint: rippling ? waterTint(t.waterDepth, t.tx, t.ty, renderTime) : t.tint,
          alpha: t.alpha,
          kind: 'floor',
        };
        commands.push(cmd);
        if (rippling) {
          water.push(cmd);
          depths.push(t.waterDepth);
        }
      }
      for (const c of cliffs) {
        if (!inRange(c.tx, c.ty)) continue;
        const { x, y } = worldToScreenFoot(c.tx, c.ty, c.elevation, cameraX, cameraY, zoom, screenW, screenH);
        if (!tileOnScreen(x, y, zoom, screenW, screenH)) continue;
        commands.push({
          key: c.key,
          layer: LAYER_FLOOR,
          tx: c.tx,
          ty: c.ty,
          x: x + c.offsetX,
          y: y + c.offsetY - c.elevation * TILE_HEIGHT,
          zIndex: c.zIndex,
          texture: c.texture,
          placeholder: 'cliff/side',
          frame: null,
          anchor: c.anchor,
          tint: 0xffffff,
          alpha: 1,
          kind: 'cliff',
        });
      }
    }
  }
  commands.sort(drawOrder);
  return { view, commands, water, waterDepth: depths };
}
