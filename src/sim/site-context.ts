/**
 * The council's site-scoring context, built from the generated world and the
 * settlement's council-placed buildings and roads. Shared by the worker and
 * the headless balance harness so both place buildings the same way.
 */
import { buildingType } from './building.js';
import type { SiteContext } from './council.js';
import type { World, Tile } from './worldgen.js';

/** The slice of a settlement the site context reads. */
export interface SiteSource {
  getBuildings(): ReadonlyArray<{ readonly x: number; readonly y: number; readonly typeId: string }>;
  getRoadTiles(): ReadonlySet<string>;
  getCamp(): { readonly x: number; readonly y: number };
  /** Tiles of the founders' camp (fire, tents, stockpile, settler spots): no
   *  building site goes on them. Optional for sources with no camp. */
  getCampTiles?(): ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

/** Candidates are buildable tiles (no water, river or lake) not already occupied by a building or the camp. */
export function buildSiteContext(settlement: SiteSource, world: World): SiteContext {
  const occupied = new Set<string>();
  const homes: Array<{ x: number; y: number }> = [];
  const storage: Array<{ x: number; y: number }> = [];
  const buildings: Array<{ x: number; y: number }> = [];
  for (const t of settlement.getCampTiles?.() ?? []) occupied.add(`${t.x},${t.y}`);
  for (const b of settlement.getBuildings()) {
    occupied.add(`${b.x},${b.y}`);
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
  const candidates: Tile[] = [];
  for (const tile of world.tiles) {
    if (tile.terrain === 'water' || tile.river || tile.lake || occupied.has(`${tile.x},${tile.y}`)) {
      continue;
    }
    candidates.push(tile);
  }
  return {
    homes,
    storage,
    resources: [],
    roads: settlement.getRoadTiles(),
    buildings,
    purpose: 'workshop',
    candidates,
  };
}
