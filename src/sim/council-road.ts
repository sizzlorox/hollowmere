/** The road the council lays to a building it orders. */
import simData from '../../data/tuning.js';
import type { BuildingType } from './building.js';
import { coveredTiles, tilesUnder } from './built-tiles.js';
import type { SiteContext } from './council.js';
import { roadPoints } from './council-site.js';
import { SIDES } from './flood.js';
import { tileKey } from './position.js';

/** The longest road the council lays to one site. */
const MAX_ROAD_TILES = Math.max(simData.gathering.siteReach, simData.stonework.siteReach);

/** A tile reached from the building, and the one it was reached from. */
interface Step {
  readonly x: number;
  readonly y: number;
  readonly from: Step | null;
  /** Tiles from the building; its own have 0. */
  readonly length: number;
}

/** The shortest road ("x,y" tiles, from the town outward) that joins a building
 *  of `type` on `site` to the nearest road or home, round water, buildings and
 *  what is `claimed` (tileKeys) at this meeting. Empty when it is joined already,
 *  or when nothing is in reach. */
export function roadTo(
  site: { readonly x: number; readonly y: number },
  type: BuildingType,
  context: SiteContext,
  claimed: ReadonlySet<number>,
): string[] {
  const joined = tilesUnder([...context.homes, ...roadPoints(context.roads)]);
  const reached = new Map<number, Step>();
  for (const { x, y } of coveredTiles({ x: site.x, y: site.y, footprint: type.footprint })) {
    reached.set(tileKey(x, y), { x, y, from: null, length: 0 });
  }
  // A Map visits keys added while it is walked, in order: a queue.
  for (const [at, step] of reached) {
    if (joined.has(at)) return tilesOutward(step.from);
    for (const [dx, dy] of SIDES) {
      const x = step.x + dx;
      const y = step.y + dy;
      const key = tileKey(x, y);
      if (reached.has(key)) continue;
      const canPave = step.length < MAX_ROAD_TILES && context.canPave(x, y) && !claimed.has(key);
      if (canPave || joined.has(key)) reached.set(key, { x, y, from: step, length: step.length + 1 });
    }
  }
  return [];
}

function tilesOutward(last: Step | null): string[] {
  const tiles: string[] = [];
  for (let step = last; step !== null && step.length > 0; step = step.from) tiles.push(`${step.x},${step.y}`);
  return tiles;
}
