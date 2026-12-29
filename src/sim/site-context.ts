/**
 * What ground the town may build on, and the council's site-scoring context,
 * built from the generated world and the settlement's council-placed buildings
 * and roads. Shared by the worker and the headless balance harness so both
 * place buildings the same way.
 */
import { buildingType } from './building.js';
import { tilesUnder } from './built-tiles.js';
import type { SiteContext } from './council.js';
import { roadPoints } from './council-site.js';
import { tileKey } from './position.js';
import type { World, Tile } from './worldgen.js';

/** The slice of a settlement the site context reads. */
export interface SiteSource {
  getBuildings(): ReadonlyArray<{ readonly x: number; readonly y: number; readonly typeId: string }>;
  getRoadTiles(): ReadonlySet<string>;
  getCamp(): { readonly x: number; readonly y: number };
  /** The tiles under every building on the map (built-tiles.ts `builtTiles`). */
  getBuiltTiles(): ReadonlySet<number>;
  /** Those and the founders' camp ground (built-tiles.ts `takenTiles`). */
  getTakenTiles(): ReadonlySet<number>;
}

type IsFree = (x: number, y: number) => boolean;

/** Dry land of the map that is not in `taken` (tileKeys). */
function dryGround(map: Pick<World, 'getTile'>, taken: ReadonlySet<number>): IsFree {
  return (x, y) => {
    const tile = map.getTile(x, y);
    return tile !== undefined && !(tile.terrain === 'water' || tile.river || tile.lake) && !taken.has(tileKey(x, y));
  };
}

/** Where a building may stand: dry land, off everything `taken` (built-tiles.ts
 *  `takenTiles`) and off the roads. Ask `footprintFits` about each site. */
export function buildableGround(
  map: Pick<World, 'getTile'>,
  taken: ReadonlySet<number>,
  roads: ReadonlySet<string>,
): IsFree {
  return dryGround(map, new Set([...taken, ...tilesUnder(roadPoints(roads))]));
}

/** The town as the council's site search sees it; candidates are the buildable tiles. */
export function buildSiteContext(settlement: SiteSource, world: World): SiteContext {
  const homes: Array<{ x: number; y: number }> = [];
  const storage: Array<{ x: number; y: number }> = [];
  const buildings: Array<{ x: number; y: number }> = [];
  for (const b of settlement.getBuildings()) {
    buildings.push({ x: b.x, y: b.y });
    const category = buildingType(b.typeId).category;
    if (category === 'housing') homes.push({ x: b.x, y: b.y });
    else if (category === 'storage') storage.push({ x: b.x, y: b.y });
  }
  // Until the town has homes, the founders' camp is home: the first buildings
  // go up beside the settlers instead of at the map's (0,0) corner.
  if (homes.length === 0) {
    const camp = settlement.getCamp();
    homes.push({ x: camp.x, y: camp.y });
  }
  // Listed on first use: it covers the whole map, and most council meetings
  // order nothing that needs a site.
  let candidates: Tile[] | null = null;
  const listCandidates = (): Tile[] => {
    const isFree = buildableGround(world, settlement.getTakenTiles(), settlement.getRoadTiles());
    return world.tiles.filter((t) => isFree(t.x, t.y));
  };
  return {
    homes,
    storage,
    resources: [],
    roads: settlement.getRoadTiles(),
    buildings,
    purpose: 'workshop',
    canPave: dryGround(world, settlement.getBuiltTiles()),
    get candidates() {
      return (candidates ??= listCandidates());
    },
  };
}
