/**
 * Movement system: moves villagers toward a destination tile, one tile per
 * tick, along an HPA*-computed path.
 *
 * The system is stepped once per tick from the settlement registry. It owns
 * the `Movement` component: it resolves a path to `destination` (cached on
 * the component) and advances `pathIndex` one tile per tick until the
 * villager arrives, at which point it clears the movement and advances the
 * villager's current plan step.
 *
 * Movement cost (terrain) shapes the path through the `CostGrid`, so
 * villagers prefer roads/dirt over forest and cannot walk through water.
 * Carried weight, age and health factor into `movementSpeed` (pathfind.ts);
 * with the fixed tick a villager moves one tile per tick when unladen,
 * adult and healthy.
 *
 * Deterministic: no Math.random, no Date.now, no iteration-order dependence.
 */

import { Entity, World } from './ecs.js';
import { Position, tileKey } from './position.js';
import { Villager, Movement } from './villager.js';
import { MindComponent, advance } from './mind.js';
import { CostGrid, PathCache, hpaFindPath, syncAst, type PathResult } from './pathfind.js';
import { Building } from './building.js';
import { Hauling } from './haul.js';

type Pt = [number, number];

const walkers = World.standing(Position, Movement, Villager, MindComponent);

/** Ticks a villager waits behind another before squeezing past. */
const BLOCKED_PATIENCE = 3;

/**
 * Villagers per tile for one tick. Counts live in a flat array over the grid,
 * stamped with the tick's generation, so starting a new tick is one increment
 * rather than clearing a map: this runs every game minute. A position off the
 * grid (none should be) is counted in a map.
 */
export class TileOccupancy {
  private readonly stamp: Uint32Array;
  private readonly count: Uint16Array;
  private readonly offGrid = new Map<number, number>();
  private generation = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
  ) {
    this.stamp = new Uint32Array(width * height);
    this.count = new Uint16Array(width * height);
  }

  /** Forget every count: a new tick. */
  reset(): void {
    this.generation++;
    if (this.generation === 0xffffffff) {
      this.stamp.fill(0);
      this.generation = 1;
    }
    if (this.offGrid.size > 0) this.offGrid.clear();
  }

  private index(x: number, y: number): number {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height
      ? y * this.width + x
      : -1;
  }

  /** Count one more villager on tile (x, y). */
  enter(x: number, y: number): void {
    const i = this.index(x, y);
    if (i < 0) {
      const key = tileKey(x, y);
      this.offGrid.set(key, (this.offGrid.get(key) ?? 0) + 1);
    } else if (this.stamp[i] !== this.generation) {
      this.stamp[i] = this.generation;
      this.count[i] = 1;
    } else {
      this.count[i]++;
    }
  }

  /** Count one villager fewer on tile (x, y). */
  leave(x: number, y: number): void {
    const i = this.index(x, y);
    if (i < 0) {
      const key = tileKey(x, y);
      const n = (this.offGrid.get(key) ?? 1) - 1;
      if (n > 0) this.offGrid.set(key, n);
      else this.offGrid.delete(key);
    } else if (this.stamp[i] === this.generation && this.count[i] > 0) {
      this.count[i]--;
    }
  }

  /** True when some villager stands on tile (x, y). */
  has(x: number, y: number): boolean {
    const i = this.index(x, y);
    if (i < 0) return this.offGrid.has(tileKey(x, y));
    return this.stamp[i] === this.generation && this.count[i] > 0;
  }
}
/** Trips up to this many tiles (Manhattan) use flat A* rather than HPA*. */
const SHORT_TRIP_TILES = 32;
/** Bound on remembered paths; past it the cache starts over. */
const MAX_CACHED_PATHS = 20000;

/** World-shape needed to build a cost grid: width, height and tile lookup. */
interface WorldTiles {
  readonly width: number;
  readonly height: number;
  getTile(x: number, y: number): { readonly terrain: string } | undefined;
}

/** Build a movement cost grid from the generated world's terrain. */
export function buildCostGrid(world: WorldTiles): CostGrid {
  return new CostGrid(world.width, world.height, (x, y) => {
    const tile = world.getTile(x, y);
    if (!tile) return { walkable: false, cost: 0 };
    switch (tile.terrain) {
      case 'dirt':
        return { walkable: true, cost: 0.75 }; // roads / cleared ground: fast
      case 'grass':
        return { walkable: true, cost: 1.0 };
      case 'water':
        return { walkable: false, cost: 0 }; // impassable without a bridge or ford
    }
    return { walkable: true, cost: 1.0 };
  });
}

/**
 * Steps every villager with a travel target one tile toward it. Villagers
 * whose current plan step is `go home` are automatically assigned their home
 * tile as the destination; other callers (hauling, the council, ...) set
 * `Movement.destination` directly.
 */
export class MovementSystem {
  readonly name = 'movement';
  private readonly grid: CostGrid;
  /** The tile `entity` stands on at its job (src/sim/jobs.ts), or null. */
  private readonly workTile: (entity: Entity) => Pt | null;
  /** Ticks each villager has waited behind an occupied tile. Saved: a loaded
   *  villager that forgot it would wait longer than a continuous run's. */
  private readonly waited = new Map<Entity, number>();

  /** Ticks `entity` has waited behind an occupied tile (0 when not blocked). */
  waitedTicks(entity: Entity): number {
    return this.waited.get(entity) ?? 0;
  }

  /** Replace every wait count (a load: the entities are new). */
  restoreWaited(waits: Iterable<readonly [Entity, number]>): void {
    this.waited.clear();
    for (const [entity, ticks] of waits) if (ticks > 0) this.waited.set(entity, ticks);
  }
  /** Villagers walk the same routes (home, job) every day. Only setTile edits
   *  the grid (a bridge opening or lost), and it drops every cached path. */
  private readonly paths: PathCache;
  /** Unfinished building sites this tick, gathered on first need. */
  private sites: Pt[] | null = null;
  /** Villagers per tile this tick (tick() resets and refills it). */
  private readonly occupied: TileOccupancy;

  constructor(
    grid: CostGrid,
    workTile: (entity: Entity) => Pt | null = () => null,
    /** Where a town system sends `entity` for a plan action (town-types.ts
     *  SimSystem.placeFor); undefined when none claims the action. */
    private readonly placeFor: (entity: Entity, actionId: string) => Pt | null | undefined = () => undefined,
  ) {
    this.grid = grid;
    this.occupied = new TileOccupancy(grid.width, grid.height);
    this.workTile = workTile;
    this.paths = new PathCache((from, to) => this.search(from, to));
  }

  /** The (cached) path villagers take from `from` to `to`. */
  route(from: Pt, to: Pt): PathResult {
    return this.paths.get(from, to);
  }

  /** Change one tile's walkability and cost (a bridge built over water, or
   *  lost). Every cached path is dropped: a tile that opens can shorten, or
   *  make possible, routes that never touched it. */
  setTile(x: number, y: number, cost: { walkable: boolean; cost: number }): void {
    this.grid.setTile(x, y, cost);
    this.paths.invalidateAll();
  }

  /** A path from `from` to `to`: short trips take flat A* (exact), long ones
   *  HPA*, which searches a graph of the map's clusters first. */
  private search(from: Pt, to: Pt): PathResult | null {
    const trip = Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]);
    return trip <= SHORT_TRIP_TILES ? syncAst(this.grid, from, to) : hpaFindPath(this.grid, from, to);
  }

  tick(world: World): void {
    // Occupied tiles: every villager's current position, refreshed as we move
    // so later villagers in the same tick see the updated positions.
    // Counted, because a villager squeezing past shares a tile for a tick.
    // One grid reused across ticks (reset, not reallocated): this runs every
    // game minute. The query result is a frozen snapshot, so it is iterated
    // directly even if a step below adds or removes a component.
    // Filled on the first step that needs it: positions change only by a step
    // below, so until then they are the positions at the start of the tick,
    // and on most ticks nobody steps at all.
    const occupied = this.occupied;
    const entries = walkers(world);
    let counted = false;

    // Unfinished building sites, gathered at most once per tick.
    this.sites = null;

    const hauling = world.column(Hauling);
    for (let i = 0; i < entries.length; i++) {
      const row = entries[i];
      const entity = row[0];
      const pos = row[1];
      const move = row[2];
      const villager = row[3];
      const mind = row[4];
      if (villager.dead) continue;
      // A hauler is walked by the haul system; two systems stepping one
      // villager would move it two tiles a tick. Its own route starts where it
      // left off, not where the haul will end.
      const haulJob = hauling[entity]?.jobEntity;
      if (haulJob !== null && haulJob !== undefined) {
        if (move.destination !== null) Object.assign(move, new Movement());
        continue;
      }

      const step = mind.currentPlan[mind.planStepIndex];
      // Jobs are reassigned hourly: a worker walking to a tile that is no
      // longer their job turns toward the new one.
      // So does one a system calls (to the tavern) on its way somewhere else.
      if (move.destination !== null && step) {
        const claimed = this.placeFor(entity, step.actionId);
        const place = claimed === undefined && step.actionId === 'work at job' ? this.workTile(entity) : claimed;
        if (place && (place[0] !== move.destination[0] || place[1] !== move.destination[1])) {
          move.destination = null;
        }
      }

      // Resolve a destination from the current plan step when none is set.
      if (move.destination === null) {
        const dest = step ? this.destinationFor(world, step.actionId, entity, villager, pos) : null;
        if (dest === null) continue; // nothing to travel to this tick
        move.destination = dest;
        move.path = [];
        move.pathIndex = 0;
      }

      // Already at the destination: the travel step is complete.
      if (pos.x === move.destination[0] && pos.y === move.destination[1]) {
        move.destination = null;
        move.path = [];
        move.pathIndex = 0;
        advance(mind);
        continue;
      }

      // Ensure we have a path to the destination.
      if (move.path.length === 0 || move.pathIndex >= move.path.length) {
        if (this.paths.size() > MAX_CACHED_PATHS) this.paths.invalidateAll();
        const result = this.paths.get([pos.x, pos.y], move.destination!);
        if (!result.found || result.path.length < 2) {
          // Unreachable or already there: wait rather than walk off-grid.
          move.destination = null;
          move.path = [];
          move.pathIndex = 0;
          continue;
        }
        move.path = result.path;
        move.pathIndex = 1; // path[0] is the current tile
      }

      // Step one tile along the path. The intended tile is adjacent to the
      // villager's current tile, so stepping onto it is always exactly one
      // tile per tick. A villager never steps onto an off-path alternative:
      // that would let it jump multiple tiles or bypass a blocker in a
      // single tick. When the next tile is occupied it waits, keeping the
      // path valid; a villager who stands still there (at work, at home)
      // would block it forever, so after BLOCKED_PATIENCE ticks it squeezes
      // past onto the shared tile, still one tile per tick.
      const intended = move.path[move.pathIndex];
      if (!counted) {
        counted = true;
        occupied.reset();
        for (let k = 0; k < entries.length; k++) occupied.enter(entries[k][1].x, entries[k][1].y);
      }
      if (occupied.has(intended[0], intended[1])) {
        const waited = (this.waited.get(entity) ?? 0) + 1;
        if (waited <= BLOCKED_PATIENCE) {
          this.waited.set(entity, waited);
          continue;
        }
      }
      this.waited.delete(entity);
      occupied.leave(pos.x, pos.y);
      pos.x = intended[0];
      pos.y = intended[1];
      occupied.enter(pos.x, pos.y);
      move.pathIndex++;
    }
  }

  private destinationFor(
    world: World,
    actionId: string,
    entity: Entity,
    villager: Villager,
    from: Position,
  ): Pt | null {
    const claimed = this.placeFor(entity, actionId);
    if (claimed !== undefined) return claimed;
    // Leisure and waiting for work happen at home (a founder's spot by the
    // camp fire), not on the building site where the last job ended.
    if (actionId === 'go home' || actionId === 'idle' || actionId === 'look for work') return villager.homeTile;
    // A worker goes to their job. Construction only advances while a
    // villager stands on the site, so one with no job goes and builds.
    if (actionId === 'work at job')
      return this.workTile(entity) ?? nearest((this.sites ??= unfinishedSites(world)), from);
    return null;
  }
}

/** Tiles of every site with builder work (unfinished, or damaged with a
 *  repair order), in entity order. */
function unfinishedSites(world: World): Pt[] {
  const out: Pt[] = [];
  for (const [entity, building] of world.query(Building)) {
    if (!building.wantsBuilder()) continue;
    const pos = world.getComponent(entity, Position);
    if (pos) out.push([pos.x, pos.y]);
  }
  return out;
}

/** The nearest tile to `from` (Manhattan; ties keep the first, i.e. the
 *  lowest entity id), or null when there are none. */
function nearest(tiles: readonly Pt[], from: Position): Pt | null {
  let best: Pt | null = null;
  let bestDist = Infinity;
  for (const tile of tiles) {
    const dist = Math.abs(tile[0] - from.x) + Math.abs(tile[1] - from.y);
    if (dist < bestDist) {
      bestDist = dist;
      best = tile;
    }
  }
  return best;
}
