/**
 * 2:1 dimetric (isometric) projection math for Hollowmere.
 *
 * Floor tiles are 64x32 diamonds. World coordinates are tile indices (tx, ty)
 * with the flat map at elevation 0; elevation lifts a tile up on screen.
 *
 * All functions are pure and deterministic so they can be unit tested without
 * the DOM or PixiJS.
 */

export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;
export const HALF_TW = TILE_WIDTH / 2; // 32
export const HALF_TH = TILE_HEIGHT / 2; // 16

/** One tile step in world Y raises the screen position by half a tile height. */

/**
 * Convert world tile coordinates (tx, ty) plus elevation to screen space
 * (pre-camera, pre-zoom). Elevation is in tile units; higher = higher on screen.
 */
export function worldToScreen(tx: number, ty: number, elevation = 0): { x: number; y: number } {
  const x = (tx - ty) * HALF_TW;
  const y = (tx + ty) * HALF_TH - elevation * TILE_HEIGHT;
  return { x, y };
}

/** The four corners of the floor diamond for a tile whose screen center is (cx, cy). */
export function diamondCorners(cx: number, cy: number): [number, number][] {
  return [
    [cx, cy - HALF_TH], // top
    [cx + HALF_TW, cy], // right
    [cx, cy + HALF_TH], // bottom
    [cx - HALF_TW, cy], // left
  ];
}

/**
 * Convert screen coordinates back to world tile coordinates (floor, elevation 0).
 * Inverse of worldToScreen with elevation 0.
 */
export function screenToWorld(sx: number, sy: number): { tx: number; ty: number } {
  const tx = Math.floor((sx / HALF_TW + sy / HALF_TH) / 2);
  const ty = Math.floor((sy / HALF_TH - sx / HALF_TW) / 2);
  return { tx, ty };
}

/**
 * Depth-sort key for an object at world foot position (tx, ty) on a given layer.
 * Sort ascending, draw in that order (back to front). Composite number so a single
 * numeric zIndex can drive Container.sortChildren: layer is most significant, then
 * world Y, then world X, matching the spec "y, then x, then layer".
 */
export function depthKey(tx: number, ty: number, layer = 0): number {
  return ((layer * 4096 + ty) * 4096 + tx) >>> 0;
}

/**
 * Screen-space rectangle of the visible world area for a camera, in world tile units.
 * `cx, cy` is the world-space centre of the camera.
 */
export function visibleTileRange(
  cx: number,
  cy: number,
  screenW: number,
  screenH: number,
  zoom: number,
): { minTx: number; maxTx: number; minTy: number; maxTy: number } {
  // The camera centre in pre-camera screen space is the world centre projected.
  const center = worldToScreen(cx, cy, 0);
  // Screen space is scaled by zoom; unscale to the pre-zoom world space.
  const hw = screenW / (2 * zoom);
  const hh = screenH / (2 * zoom);
  // Project all four viewport corners back to world space. screenToWorld floors,
  // so take the bounding box of every corner (not just a diagonal pair) and pad:
  // one tile covers the tile's screen diamond at elevation 0, and one extra tile
  // row on either axis covers elevation lifting a tile up by up to TILE_HEIGHT (worldgen
  // elevation is 0..1). screenToWorld derives tx from sy, so that vertical lift
  // shifts both tx and ty, hence both axes are padded by 2. This keeps the range
  // conservative, guaranteeing no tile whose screen diamond overlaps the
  // viewport is culled, even with a fractional centre at high zoom.
  const corners = [
    screenToWorld(center.x - hw, center.y - hh),
    screenToWorld(center.x + hw, center.y - hh),
    screenToWorld(center.x - hw, center.y + hh),
    screenToWorld(center.x + hw, center.y + hh),
  ];
  const minTx = Math.min(...corners.map((c) => c.tx)) - 2;
  const maxTx = Math.max(...corners.map((c) => c.tx)) + 2;
  const minTy = Math.min(...corners.map((c) => c.ty)) - 2;
  const maxTy = Math.max(...corners.map((c) => c.ty)) + 2;
  return { minTx, maxTx, minTy, maxTy };
}
