/**
 * What on the disaster system's fire grid can burn: the camp's tents and
 * stores around the camp fire, and every finished building of wood that stands
 * inside the grid; and the finished wells that bucket lines draw from. Rebuilt
 * from the live buildings before each use (a pure function of them), so it
 * needs no save state.
 */
import { buildingType } from './building.js';
import type { ReachingWell } from './bucket-reach.js';
import type { Disasters } from './disasters.js';

/** Half-open grid range of the camp cluster around its fire. */
const CAMP_FROM = 4;
const CAMP_TO = 8;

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

/** Lay the fire grid out over the camp and the standing buildings. */
export function layFireMap(disasters: Disasters, sites: ReadonlyArray<FireSite>): void {
  const width = disasters.gridWidth;
  const height = disasters.gridHeight;
  const byTile = new Map<number, FireSite>();
  const farWells: ReachingWell[] = [];
  for (const s of sites) {
    if (s.gx >= 0 && s.gy >= 0 && s.gx < width && s.gy < height) byTile.set(s.gy * width + s.gx, s);
    else if (s.typeId === 'well' && (s.state === 'active' || s.state === 'damaged')) {
      farWells.push({ x: s.gx, y: s.gy, share: s.bucketLine ?? 0 });
    }
  }
  disasters.buckets.setFar(farWells);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const site = byTile.get(index);
      const standing = site !== undefined && (site.state === 'active' || site.state === 'damaged');
      const material = standing ? fireMaterial(site.typeId) : null;
      const camp = x >= CAMP_FROM && x < CAMP_TO && y >= CAMP_FROM && y < CAMP_TO;
      disasters.configureTile(index, x, y, {
        flammable: material !== null || camp,
        material: material ?? (camp ? 'wood' : 'stone'),
        hasWell: standing && site.typeId === 'well',
        bucketLine: site?.bucketLine ?? 0,
        hasBuilding: material !== null || camp,
      });
      // Built or repaired since it burnt: there is something to burn again.
      if (standing && site.state === 'active') disasters.clearBurnt(index);
    }
  }
}
