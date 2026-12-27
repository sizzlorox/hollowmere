/** The town's buildings sorted out by kind. */
import { Building } from './building.js';
import { World, type Rows } from './ecs.js';
import { Position } from './position.js';
import { remember } from './remember.js';

type PlacedRows = Rows<[Building, Position]>;

const placed = World.standing(Building, Position);
const NONE: PlacedRows = Object.freeze([]);

/** A building never changes its kind, so this holds until one comes, goes or
 *  is replaced by another. */
const byType = remember((rows: PlacedRows): ReadonlyMap<string, PlacedRows> => {
  const sorted = new Map<string, PlacedRows[number][]>();
  for (const row of rows) {
    const { typeId } = row[1];
    const same = sorted.get(typeId);
    if (same) same.push(row);
    else sorted.set(typeId, [row]);
  }
  return sorted;
});

/** Every building of kind `typeId`, ordered and ruined ones too, in entity order. */
export function buildingsOf(world: World, typeId: string): PlacedRows {
  return byType(placed(world)).get(typeId) ?? NONE;
}
