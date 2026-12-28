/** Where the council builds: how good a tile is, and the best one on the map. */
import type { BuildingType } from './building.js';
import type { SiteContext } from './council.js';
import { remember } from './remember.js';
import type { Tile } from './worldgen.js';

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Manhattan distance in tiles between two points. */
export function distance(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function nearest(point: Point, sites: ReadonlyArray<Point>): number {
  let best = Infinity;
  for (const site of sites) {
    const d = distance(point, site);
    if (d < best) {
      best = d;
    }
  }
  return best;
}

/** `context` with `changes`. Its candidates cover the whole map and are listed
 *  on first use; a spread would list them there and then. */
export function changedContext(
  context: SiteContext,
  changes: Partial<Pick<SiteContext, 'buildings' | 'purpose'>>,
): SiteContext {
  const { homes, storage, resources, roads, buildings, purpose } = context;
  return {
    homes,
    storage,
    resources,
    roads,
    buildings,
    purpose,
    ...changes,
    get candidates() {
      return context.candidates;
    },
  };
}

/** The highest-scoring candidate tile for a building of `type` (null: a
 *  project with no building, one tile). Ties break by position (lower x, then
 *  lower y). `claimed` ("x,y"): tiles already ordered at this meeting. */
export function bestSite(
  type: BuildingType | null,
  context: SiteContext,
  claimed: ReadonlySet<string>,
): { x: number; y: number } | null {
  const footprint = type?.footprint ?? [{ dx: 0, dy: 0 }];
  const covers = (tile: Point, tiles: ReadonlySet<string>): boolean =>
    footprint.some((f) => tiles.has(`${tile.x + f.dx},${tile.y + f.dy}`));
  let best: { x: number; y: number; score: number } | null = null;
  const roads = roadPoints(context.roads);
  // Nearest the homes first: most of the map is too far out to beat the best
  // found by then, and is never scored.
  for (const [homeDist, tiles] of ringsRoundHomes(context.candidates, context.homes).entries()) {
    if (best && homeFactor(homeDist) * ON_ROAD < best.score) break;
    for (const tile of tiles) {
      // The size first: with nothing claimed yet, building a key for every
      // footprint tile of every tile on the map was a fifth of the search.
      if (claimed.size > 0 && covers(tile, claimed)) continue;
      const score = siteScore(tile, context, roads, null);
      if (score <= 0) continue;
      const better =
        !best ||
        score > best.score ||
        (score === best.score && (tile.x < best.x || (tile.x === best.x && tile.y < best.y)));
      // The roads last: they hold for every tile of the footprint.
      if (better && !(type?.keepsOffRoads && covers(tile, context.roads))) {
        best = { x: tile.x, y: tile.y, score };
      }
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** The candidate tiles by distance to the nearest home; the last ring holds
 *  every tile from HOME_REACH out. */
const ringsRoundHomes = remember((candidates: SiteContext['candidates'], homes: SiteContext['homes']): Tile[][] => {
  const rings: Tile[][] = Array.from({ length: HOME_REACH + 1 }, () => []);
  for (const tile of candidates) rings[Math.min(HOME_REACH, homeDistance(tile, homes))].push(tile);
  return rings;
});

/** The "x,y" road keys as points, parsed once per site search. */
export function roadPoints(roads: ReadonlySet<string>): ReadonlyArray<Point> {
  return [...roads].map((key) => {
    const [x, y] = key.split(',').map(Number);
    return { x, y };
  });
}

/** Tiles to the nearest home; 5 while there is none. */
const homeDistance = (tile: Point, homes: ReadonlyArray<Point>): number => (homes.length ? nearest(tile, homes) : 5);
/** Tiles from a home at which closeness stops counting. */
const HOME_REACH = 20;
/** What a home `distance` tiles away leaves of a tile's score (0.5..1). */
const homeFactor = (distance: number): number => 0.5 + 0.5 * Math.max(0, 1 - distance / HOME_REACH);
/** The one factor of a site score above 1: a tile on a road. */
const ON_ROAD = 1.1;

/**
 * The site score behind `Council.scoreSite`. `reasons` is null when only the
 * number is wanted (site search scores every candidate tile):
 * `reasons?.push(...)` then skips building the reason strings, the bulk of
 * the cost.
 */
export function siteScore(
  tile: Tile,
  context: SiteContext,
  roads: ReadonlyArray<Point>,
  reasons: string[] | null,
): number {
  let score = 1.0;

  // Water is never buildable.
  if (tile.terrain === 'water' || tile.river || tile.lake) {
    reasons?.push('tile is water — not buildable');
    return 0;
  }

  // Distance to homes: closer is better (up to a cap).
  const homeDist = homeDistance(tile, context.homes);
  score *= homeFactor(homeDist);
  reasons?.push(
    `${homeDist} tile(s) to the nearest home (scored ${Math.max(0, 1 - homeDist / HOME_REACH).toFixed(2)})`,
  );

  // Distance to storage.
  const storageDist = context.storage.length ? nearest(tile, context.storage) : 5;
  const storageScore = Math.max(0, 1 - storageDist / 15);
  score *= 0.7 + 0.3 * storageScore;
  reasons?.push(`${storageDist} tile(s) to the nearest storage (scored ${storageScore.toFixed(2)})`);

  // Fertility matters most for fields.
  if (context.purpose === 'field') {
    const fert = tile.fertility;
    score *= 0.4 + 0.6 * fert;
    reasons?.push(`fertile soil: fertility ${fert.toFixed(2)}`);
  } else {
    reasons?.push(`fertility ${tile.fertility.toFixed(2)} (minor for ${context.purpose})`);
  }

  // Fire spacing: penalise sites right next to existing buildings.
  const buildingDist = context.buildings.length ? nearest(tile, context.buildings) : 10;
  if (buildingDist < 3) {
    score *= 0.6;
    reasons?.push(`only ${buildingDist} tile(s) from the nearest building — tight fire spacing`);
  } else {
    reasons?.push(`${buildingDist} tile(s) from the nearest building — acceptable fire spacing`);
  }

  // Road access: roads nearby speed hauling.
  const roadDist = nearest(tile, roads);
  if (roadDist === 0) {
    score *= ON_ROAD;
    reasons?.push('tile is on a road — good hauling access');
  } else if (roadDist <= 2) {
    reasons?.push('within 2 tiles of a road');
  } else {
    score *= 0.9;
    reasons?.push('no road access — hauling will be slow');
  }

  // Elevation: avoid extreme slopes.
  if (tile.elevation > 0.8) {
    score *= 0.7;
    reasons?.push(`steep elevation ${tile.elevation.toFixed(2)} — costly to build`);
  } else {
    reasons?.push(`elevation ${tile.elevation.toFixed(2)}`);
  }

  return Math.min(1, Math.max(0, score));
}
