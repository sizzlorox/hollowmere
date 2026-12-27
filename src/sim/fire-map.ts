/**
 * What on the disaster system's fire grid can burn: the camp's tents and
 * stores around the camp fire in the middle of the grid, and every finished
 * building with wood in it; and the finished wells that bucket lines draw from.
 * Rebuilt from the live buildings before each use (a pure function of them), so
 * it needs no save state.
 */
import { buildingType, isStanding } from './building.js';
import type { Disasters } from './disasters.js';

/** How far the camp cluster reaches each way from the middle of the grid. */
const CAMP_REACH = 2;

const WOODEN = ['log', 'plank'] as const;

/** A building tile on the fire grid. */
export interface FireSite {
  readonly gx: number;
  readonly gy: number;
  readonly typeId: string;
  readonly state: string;
  /** A well's bucket line, as a share of a full one (0..1); none when absent. */
  readonly bucketLine?: number;
}

/** What a building burns like: 'wood' or 'stone' by which it is mostly built
 *  of, or null when nothing in it burns (a field, a stone-lined well). */
export function fireMaterial(typeId: string): 'wood' | 'stone' | null {
  const { materials } = buildingType(typeId);
  let wood = 0;
  let other = 0;
  for (const [id, qty] of materials) {
    if ((WOODEN as readonly string[]).includes(id)) wood += qty;
    else other += qty;
  }
  if (wood === 0 || typeId === 'well') return null;
  return wood >= other ? 'wood' : 'stone';
}

/** Lay the fire grid out over the camp and the standing buildings: only what
 *  can burn is laid, the rest of the grid being bare ground. */
export function layFireMap(disasters: Disasters, sites: ReadonlyArray<FireSite>): void {
  const width = disasters.gridWidth;
  const height = disasters.gridHeight;
  const burns = (gx: number, gy: number, material: 'wood' | 'stone'): void =>
    disasters.configureTile(gy * width + gx, gx, gy, { flammable: true, material, hasBuilding: true });

  disasters.clearTiles();
  const [campX, campY] = [width / 2 - CAMP_REACH, height / 2 - CAMP_REACH];
  for (let y = 0; y < 2 * CAMP_REACH; y++) {
    for (let x = 0; x < 2 * CAMP_REACH; x++) burns(campX + x, campY + y, 'wood');
  }
  for (const { gx, gy, typeId, state, bucketLine } of sites) {
    if (!isStanding(state)) continue;
    // Wells reach into the grid from wherever they stand, on it or off.
    if (typeId === 'well') disasters.buckets.set(gx, gy, bucketLine ?? 0);
    if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
    const material = fireMaterial(typeId);
    if (material !== null) burns(gx, gy, material);
    // Built or repaired since it burnt: there is something to burn again.
    if (state === 'active') disasters.clearBurnt(gy * width + gx);
  }
}
