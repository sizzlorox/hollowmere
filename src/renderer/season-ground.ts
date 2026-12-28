/**
 * Which season's ground art a sim season draws. The generated autumn tilesets
 * (assets/terrain/*-autumn) came out a flat saturated orange that swallows
 * roads and grass, and their terrace has no bank, so the brief's earthy
 * autumn is drawn as a palette shift instead (BRIEF: "seasonal palettes ...
 * via tile variants or palette shifts"): the summer meadow, road and bank
 * art under the warm autumn daylight (systems/lighting.ts SEASON_DAY), which
 * turns the green grass green-ochre and leaves the brown roads readable. The
 * orange of autumn lives in the trees.
 *
 * Summer has no snow, so a tile with snow on or around it borrows spring's
 * grass-to-snow art instead: its grass is green too, so lying snow in late
 * autumn is not ringed with orange.
 */
import { pickTerrain, vertexGround, type GroundGrid, type TerrainPick } from './terrain-tiles.js';

/** Season art a sim season borrows for its ground: [no snow, with snow]. */
const BORROWED_GROUND: Readonly<Record<string, readonly [string, string]>> = {
  Autumn: ['Summer', 'Spring'],
};

/** Whether the tile at (tx, ty), or any of its corners, lies under snow. */
function touchesSnow(g: GroundGrid, tx: number, ty: number): boolean {
  if (g.ground(tx, ty) === 'snow') return true;
  for (const [vx, vy] of [
    [tx, ty],
    [tx + 1, ty],
    [tx, ty + 1],
    [tx + 1, ty + 1],
  ]) {
    if (vertexGround(g, vx, vy) === 'snow') return true;
  }
  return false;
}

/** The season whose ground art draws the tile at (tx, ty) in `season`. */
export function groundArtSeason(g: GroundGrid, tx: number, ty: number, season: string): string {
  const borrowed = BORROWED_GROUND[season];
  if (!borrowed) return season;
  return touchesSnow(g, tx, ty) ? borrowed[1] : borrowed[0];
}

/** pickTerrain in the season whose ground art draws this tile in `season`;
 *  falls back to the season's own art when the borrowed art is missing. */
export function pickSeasonGround(
  g: GroundGrid,
  tx: number,
  ty: number,
  season: string,
  has: (key: string) => boolean,
): TerrainPick | null {
  const art = groundArtSeason(g, tx, ty, season);
  return (art !== season ? pickTerrain(g, tx, ty, art, has) : null) ?? pickTerrain(g, tx, ty, season, has);
}
