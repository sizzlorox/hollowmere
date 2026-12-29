/** Which tiles the town has built on, as sets of tileKey (position.ts). */
import { Building } from './building.js';
import { campGround, type CampLayout } from './camp.js';
import { World, type Rows } from './ecs.js';
import { Position, tileKey } from './position.js';
import { remember } from './remember.js';

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Something standing on the map; one with no footprint covers its own tile. */
export interface Placed extends Point {
  readonly footprint?: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
}

/** The tiles `placed` covers. */
export function coveredTiles({ x, y, footprint }: Placed): Point[] {
  return footprint === undefined ? [{ x, y }] : footprint.map((f) => ({ x: x + f.dx, y: y + f.dy }));
}

/** Whether something may stand where `placed` is: every tile it covers is free. */
export function footprintFits(placed: Placed, isFree: (x: number, y: number) => boolean): boolean {
  return coveredTiles(placed).every((t) => isFree(t.x, t.y));
}

/** The tiles under all of `placed`. */
export function tilesUnder(placed: Iterable<Placed>): Set<number> {
  const under = new Set<number>();
  for (const one of placed) for (const t of coveredTiles(one)) under.add(tileKey(t.x, t.y));
  return under;
}

const buildings = World.standing(Building, Position);

const underBuildings = remember((rows: Rows<[Building, Position]>): ReadonlySet<number> =>
  tilesUnder(rows.map(([, b, pos]) => ({ x: pos.x, y: pos.y, footprint: b.footprint }))),
);

/** The tiles under every building of `world`, ordered and ruined ones too. A
 *  building never moves or grows, so the set is the same until one comes, goes
 *  or is replaced by another. */
export function builtTiles(world: World): ReadonlySet<number> {
  return underBuildings(buildings(world));
}

const withCamp = remember(
  (built: ReadonlySet<number>, camp: CampLayout): ReadonlySet<number> =>
    new Set([...built, ...tilesUnder(campGround(camp))]),
);

/** `builtTiles` and the camp's own ground: where the town puts up nothing new. */
export function takenTiles(world: World, camp: CampLayout | null): ReadonlySet<number> {
  const built = builtTiles(world);
  return camp === null ? built : withCamp(built, camp);
}
