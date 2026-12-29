/**
 * The ways people walk over the land of one town: round water and buildings,
 * over bridges, along roads where that is quicker. Everyone who walks
 * (movement.ts, haul.ts, systems/rounds.ts) takes a way from here.
 *
 * Pure in the ground: the land's tiles, the buildings and the roads. Nothing
 * here is saved, and a loaded town finds the ways a continuous run does.
 */
import { Building, buildingType } from './building.js';
import { coveredTiles } from './built-tiles.js';
import { World, type Rows } from './ecs.js';
import { CostGrid, PathCache, TERRAIN_COST, hpaFindPath, syncAst, type PathResult, type Pt } from './pathfind.js';
import { Position, tileKey } from './position.js';
import { remember } from './remember.js';

/** Trips up to this many tiles (Manhattan) use flat A* rather than HPA*. */
const SHORT_TRIP_TILES = 32;
/** Bound on remembered paths; past it the cache starts over. */
const MAX_CACHED_PATHS = 20000;
const NO_WAY: PathResult = { found: false, path: [], cost: 0 };
const SIDES: readonly Pt[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Tile (tileKey) -> every tile of the building that stands on it. */
type Walls = ReadonlyMap<number, readonly Pt[]>;

const buildings = World.standing(Building, Position);

/** The tiles under every building nobody walks through. */
const wallsOf = remember((rows: Rows<[Building, Position]>): Walls => {
  const walls = new Map<number, readonly Pt[]>();
  for (const [, { typeId, footprint }, { x, y }] of rows) {
    if (buildingType(typeId).openGround) continue;
    const tiles = coveredTiles({ x, y, footprint }).map((t): Pt => [t.x, t.y]);
    for (const [tx, ty] of tiles) walls.set(tileKey(tx, ty), tiles);
  }
  return walls;
});

/** Which stretch of land each tile belongs to, 1 and up: people can walk
 *  between two tiles of one stretch and of no two others. 0: not walkable. */
const stretchesOf = remember((land: CostGrid, _revision: number): Uint32Array => {
  const { width, height } = land;
  const stretches = new Uint32Array(width * height);
  const queue: number[] = [];
  let last = 0;
  for (let start = 0; start < stretches.length; start++) {
    if (stretches[start] !== 0 || !land.isWalkable(start % width, Math.floor(start / width))) continue;
    stretches[start] = ++last;
    queue.push(start);
    while (queue.length > 0) {
      const i = queue.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      for (const [dx, dy] of SIDES) {
        if (!land.isWalkable(x + dx, y + dy)) continue;
        const next = land.idx(x + dx, y + dy);
        if (stretches[next] !== 0) continue;
        stretches[next] = last;
        queue.push(next);
      }
    }
  }
  return stretches;
});

/** The way over open ground without a map: the longer side first. */
function straightWay(from: Pt, to: Pt): PathResult {
  const path: Pt[] = [from];
  let [x, y] = from;
  while (x !== to[0] || y !== to[1]) {
    if (Math.abs(to[0] - x) >= Math.abs(to[1] - y)) x += Math.sign(to[0] - x);
    else y += Math.sign(to[1] - y);
    path.push([x, y]);
  }
  return { found: true, path, cost: path.length - 1 };
}

export class Walkways {
  /** `land` with the buildings closed and the roads laid. */
  private readonly streets: CostGrid | null;
  private walls: Walls = new Map();
  /** The roads last taken in, and how many there were: a town adds to its set
   *  of them, a load brings another set. */
  private roads: ReadonlySet<string> = new Set();
  private roadsLaid = 0;
  /** People walk the same routes (home, job, yard) every day. Dropped whenever
   *  the ground changes: a tile that opens can shorten, or make possible,
   *  routes that never touched it. */
  private readonly paths = new PathCache((from, to) => this.search(from, to));

  /** @param land the terrain; null for a town without a map, all open ground. */
  constructor(private readonly land: CostGrid | null) {
    this.streets = land && new CostGrid(land.width, land.height, (x, y) => land.cost(x, y));
  }

  /** Change one tile's walkability and cost (a bridge built over water, or lost). */
  setTile(x: number, y: number, cost: { walkable: boolean; cost: number }): void {
    this.land?.setTile(x, y, cost);
    this.relay([[x, y]]);
  }

  /** Take in what has been built since: `world`'s buildings and the `roads`
   *  ("x,y"). Cheap while nothing has. */
  update(world: World, roads: ReadonlySet<string>): void {
    if (!this.land) return;
    const changed: Pt[] = [];
    const old = this.walls;
    const walls = wallsOf(buildings(world));
    if (walls !== old) {
      this.walls = walls;
      for (const [key, tiles] of old) if (!walls.has(key)) changed.push(...tiles);
      for (const [key, tiles] of walls) if (!old.has(key)) changed.push(...tiles);
    }
    if (roads !== this.roads || roads.size !== this.roadsLaid) {
      for (const road of new Set([...this.roads, ...roads])) changed.push(road.split(',').map(Number) as Pt);
      this.roads = roads;
      this.roadsLaid = roads.size;
    }
    if (changed.length > 0) this.relay(changed);
  }

  /** Work the `tiles` of the streets out anew from the land, the buildings and
   *  the roads. */
  private relay(tiles: readonly Pt[]): void {
    const { land, streets } = this;
    if (!land || !streets) return;
    for (const [x, y] of tiles) {
      const { walkable, cost } = land.cost(x, y);
      streets.setTile(x, y, {
        walkable: walkable && !this.walls.has(tileKey(x, y)),
        cost: this.roads.has(`${x},${y}`) ? Math.min(cost, TERRAIN_COST.dirt) : cost,
      });
    }
    this.paths.invalidateAll();
  }

  /** The way people take from `from` to `to`. */
  route(from: Pt, to: Pt): PathResult {
    if (!this.land) return straightWay(from, to);
    if (this.paths.size() > MAX_CACHED_PATHS) this.paths.invalidateAll();
    return this.paths.get(from, to);
  }

  /** Whether there is a way from `from` to `to`. No search: cheap to ask of
   *  every villager. */
  isConnected(from: Pt, to: Pt): boolean {
    if (!this.land) return true;
    const there = this.stretchAt(to);
    const here = this.stretchAt(from);
    return there !== 0 && (here === there || (here === 0 && this.land.inBounds(from[0], from[1])));
  }

  /** How dear a step onto (x, y) is; open grass is 1. */
  costAt([x, y]: Pt): number {
    return this.streets?.cost(x, y).cost || 1;
  }

  /** Whether someone on `from` bound for `to` may step onto `tile`: no water,
   *  and no building but the one it is in or going to. */
  isOpen(tile: Pt, from: Pt, to: Pt): boolean {
    if (!this.isLand(tile)) return false;
    const building = this.wallAt(tile);
    return building === undefined || building === this.wallAt(from) || building === this.wallAt(to);
  }

  /** Whether `tile` can be stood on: no water. */
  isLand([x, y]: Pt): boolean {
    return this.land === null || this.land.isWalkable(x, y);
  }

  private wallAt([x, y]: Pt): readonly Pt[] | undefined {
    return this.walls.get(tileKey(x, y));
  }

  /** The stretch of land `tile` is on; 0 in the water and off the map. On the
   *  streets instead, one that buildings do not cut either. */
  private stretchAt([x, y]: Pt, grid = this.land): number {
    return grid?.inBounds(x, y) ? stretchesOf(grid, grid.revision)[grid.idx(x, y)] : 0;
  }

  private search(from: Pt, to: Pt): PathResult {
    if (!this.isConnected(from, to)) return NO_WAY;
    if (this.stretchAt(from) === 0) return this.wayAshore(from, to);
    // Shut in by buildings on every side: between them, then.
    if (!this.hasWayRound(from, to)) return findWay(this.land!, from, to);
    const doors = [...this.groundOf(from), ...this.groundOf(to)];
    return this.streets!.withOpen(doors, (streets) => findWay(streets, from, to));
  }

  /** `tile`, or all the ground of the building on it. */
  private groundOf(tile: Pt): readonly Pt[] {
    return this.wallAt(tile)?.filter((t) => this.isLand(t)) ?? [tile];
  }

  /** Whether there is a way that passes no building but those on `from` and
   *  `to`: they touch, or come out on the same stretch of the streets. */
  private hasWayRound(from: Pt, to: Pt): boolean {
    const goal = new Set(this.groundOf(to).map(([x, y]) => tileKey(x, y)));
    const comesOutOn = new Set<number>();
    for (const tile of this.withSides(from)) {
      if (goal.has(tileKey(...tile))) return true;
      comesOutOn.add(this.stretchAt(tile, this.streets));
    }
    comesOutOn.delete(0);
    return this.withSides(to).some((tile) => comesOutOn.has(this.stretchAt(tile, this.streets)));
  }

  /** The ground of `tile` and every tile beside it. */
  private withSides(tile: Pt): Pt[] {
    return this.groundOf(tile).flatMap(([x, y]): Pt[] => [[x, y], ...SIDES.map(([dx, dy]): Pt => [x + dx, y + dy])]);
  }

  /** From the water (a bridge gone from underfoot) by the shortest way onto the
   *  land `to` is on, and on from there. */
  private wayAshore(from: Pt, to: Pt): PathResult {
    const land = this.land!;
    const goal = this.stretchAt(to);
    const cameFrom = new Map<number, Pt | null>([[tileKey(...from), null]]);
    const queue: Pt[] = [from];
    for (const tile of queue) {
      if (this.stretchAt(tile) === goal) {
        const wade: Pt[] = [];
        for (let at = cameFrom.get(tileKey(...tile)); at; at = cameFrom.get(tileKey(...at))) wade.unshift(at);
        const onLand = this.route(tile, to);
        return { found: true, path: [...wade, ...onLand.path], cost: wade.length + onLand.cost };
      }
      for (const [dx, dy] of SIDES) {
        const next: Pt = [tile[0] + dx, tile[1] + dy];
        if (!land.inBounds(...next) || cameFrom.has(tileKey(...next))) continue;
        cameFrom.set(tileKey(...next), tile);
        queue.push(next);
      }
    }
    return NO_WAY;
  }
}

/** Short trips take flat A* (exact), long ones HPA*, which searches a graph of
 *  the map's clusters first. That graph knows no open doors, so what it cannot
 *  find is looked for tile by tile. */
function findWay(grid: CostGrid, from: Pt, to: Pt): PathResult {
  const trip = Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]);
  return (trip > SHORT_TRIP_TILES && hpaFindPath(grid, from, to)) || syncAst(grid, from, to);
}
