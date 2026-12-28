/**
 * How a trader reaches the trading post: on foot from the edge of the map, by
 * the way that is quickest to walk ("by road"), or along the river where one
 * runs off the map ("by river"). Pure: reads the map and the walking grid.
 */
import { FlowField, type CostGrid, type Pt } from './pathfind.js';

export type TraderWay = 'road' | 'river';

/** The way in, first tile on the map's edge, last tile at the post. */
export interface TraderRoute {
  readonly way: TraderWay;
  readonly path: readonly Pt[];
}

/** The map slice the search reads. */
export interface RiverMap {
  getTile(x: number, y: number): { readonly river: boolean } | undefined;
}

/** Every tile on the edge of a `width` x `height` map, each once. */
function edgeTiles(width: number, height: number): Pt[] {
  const out: Pt[] = [];
  for (let x = 0; x < width; x++) out.push([x, 0], [x, height - 1]);
  for (let y = 1; y < height - 1; y++) out.push([0, y], [width - 1, y]);
  return out;
}

const SIDES: readonly Pt[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Every way in to `gate`, at most one of each kind: none when water cuts the
 *  post off from the whole edge of the map. */
export function traderRoutes(map: RiverMap, grid: CostGrid, gate: Pt): TraderRoute[] {
  const field = new FlowField(grid, gate[0], gate[1]);
  const walk = (from: Pt): Pt[] => {
    const path: Pt[] = [from];
    let [x, y] = from;
    for (let step = field.gradient(x, y); step !== null; step = field.gradient(x, y)) {
      x += step[0];
      y += step[1];
      path.push([x, y]);
    }
    return path;
  };
  const shortest: Partial<Record<TraderWay, Pt[]>> = {};
  for (const tile of edgeTiles(grid.width, grid.height)) {
    if (!field.isReachable(tile[0], tile[1])) continue;
    const river = SIDES.some(([dx, dy]) => map.getTile(tile[0] + dx, tile[1] + dy)?.river === true);
    const way: TraderWay = river ? 'river' : 'road';
    const path = walk(tile);
    if (path.length < (shortest[way]?.length ?? Infinity)) shortest[way] = path;
  }
  return (['road', 'river'] as const).flatMap((way) => (shortest[way] ? [{ way, path: shortest[way] }] : []));
}
