/**
 * Movement system: moves villagers toward a destination tile, at most one
 * tile per tick, along the way walkways.ts finds round water and buildings.
 *
 * It owns the `Movement` component: it resolves a path to `destination` and
 * advances `pathIndex` until the villager arrives. Once per tick it walks
 * everyone where their plan takes them (`tick`), then clears the movement and
 * advances the plan step on arrival. Whoever is on a haul is walked by the
 * same steps, but where the haul goes, by the haul system (`walkTo`).
 *
 * A villager with free hands walks a tile a tick; a load on its back makes a
 * step last longer, the less so on a road.
 *
 * Deterministic: no Math.random, no Date.now, no iteration-order dependence.
 */

import { Entity, World } from './ecs.js';
import { Position, tileKey } from './position.js';
import { Villager, Movement } from './villager.js';
import { MindComponent, advance } from './mind.js';
import { CostGrid, loadFactor, type PathResult, type Pt } from './pathfind.js';
import { Building } from './building.js';
import { Hauling } from './haul.js';
import { Walkways } from './walkways.js';

const walkers = World.standing(Position, Movement, Villager, MindComponent);
const placeOf = World.reader(Position);
const moveOf = World.reader(Movement);
const villagerOf = World.reader(Villager);

const NO_ROADS: ReadonlySet<string> = new Set();

/** Ticks a villager waits behind another before squeezing past. */
const BLOCKED_PATIENCE = 3;
/** What adding up shares of a tick may be off by and still be a whole one. */
const ROUNDING = 1e-9;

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
 * Steps every villager with a travel target toward it. Villagers whose
 * current plan step is `go home` are automatically assigned their home tile as
 * the destination.
 */
export class MovementSystem {
  readonly name = 'movement';
  private readonly ways: Walkways;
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
  /** Unfinished building sites this tick, gathered on first need. */
  private sites: Pt[] | null = null;
  /** Villagers per tile, refreshed as they step so whoever walks later sees
   *  where the others are now. Counted, because a villager squeezing past
   *  shares a tile for a tick. */
  private readonly occupied: TileOccupancy;
  /** Whether `occupied` is filled since `begin`: on most ticks nobody steps. */
  private isCounted = false;
  /** Who this tick has walked on their own errand: handed a haul in the same
   *  tick, they set off on it the next. */
  private readonly walked = new Set<Entity>();

  constructor(
    /** The land; null for a town without a map, all open ground. */
    grid: CostGrid | null,
    workTile: (entity: Entity) => Pt | null = () => null,
    /** Where a town system sends `entity` for a plan action (town-types.ts
     *  SimSystem.placeFor); undefined when none claims the action. */
    private readonly placeFor: (entity: Entity, actionId: string) => Pt | null | undefined = () => undefined,
    /** The town's road tiles, as "x,y". */
    private readonly roads: () => ReadonlySet<string> = () => NO_ROADS,
  ) {
    this.ways = new Walkways(grid);
    this.occupied = new TileOccupancy(grid?.width ?? 0, grid?.height ?? 0);
    this.workTile = workTile;
  }

  /** The (cached) path villagers take from `from` to `to`. */
  route(from: Pt, to: Pt): PathResult {
    return this.ways.route(from, to);
  }

  /** Whether anyone on `from` can walk to `to`. */
  canReach(from: Position, to: Position): boolean {
    return this.ways.isConnected([from.x, from.y], [to.x, to.y]);
  }

  /** Change one tile's walkability and cost (a bridge built over water, or lost). */
  setTile(x: number, y: number, cost: { walkable: boolean; cost: number }): void {
    this.ways.setTile(x, y, cost);
  }

  /** Before a round of steps: see what has been built and where everyone is. */
  begin(world: World): void {
    this.ways.update(world, this.roads());
    this.isCounted = false;
  }

  /** Walk `entity`, on an errand of its own (haul.ts), this tick's share of
   *  the way to `target`. 'there' once it stands on it at the start of the
   *  tick, 'no way' when it cannot be walked to. Call `begin` first. */
  walkTo(world: World, entity: Entity, target: Position): 'there' | 'walking' | 'no way' {
    const pos = placeOf(world, entity)!;
    if (pos.equals(target)) return 'there';
    if (this.walked.has(entity)) return 'walking';
    const move = moveOf(world, entity)!;
    const to = move.destination;
    if (to === null || to[0] !== target.x || to[1] !== target.y)
      Object.assign(move, new Movement({ destination: [target.x, target.y] }));
    return this.step(world, entity, pos, move, villagerOf(world, entity)!) ? 'walking' : 'no way';
  }

  /** `entity` drops the errand it was walked on: its next walk starts where it
   *  is now. */
  stop(world: World, entity: Entity): void {
    this.waited.delete(entity);
    const move = moveOf(world, entity);
    if (move) Object.assign(move, new Movement());
  }

  /**
   * This tick's step along the way to `move.destination`, onto the tile next
   * to the villager's own and never further. False when there is no way there.
   *
   * When the next tile is occupied it waits, keeping the path valid; one who
   * stands still there (at work, at home) would block it forever, so after
   * BLOCKED_PATIENCE ticks it squeezes past onto the shared tile.
   */
  private step(world: World, entity: Entity, pos: Position, move: Movement, villager: Villager): boolean {
    if (move.owed >= 1 - ROUNDING) {
      move.owed = Math.max(0, move.owed - 1);
      return true;
    }
    const next = this.nextTile(pos, move);
    if (next === null) return false;
    const { occupied } = this;
    if (!this.isCounted) {
      this.isCounted = true;
      occupied.reset();
      for (const [, at] of walkers(world)) occupied.enter(at.x, at.y);
    }
    if (occupied.has(next[0], next[1])) {
      const waited = (this.waited.get(entity) ?? 0) + 1;
      if (waited <= BLOCKED_PATIENCE) {
        this.waited.set(entity, waited);
        return true;
      }
    }
    move.owed += this.ticksOnto(villager, next) - 1;
    this.waited.delete(entity);
    occupied.leave(pos.x, pos.y);
    pos.x = next[0];
    pos.y = next[1];
    occupied.enter(pos.x, pos.y);
    move.pathIndex++;
    return true;
  }

  /** Ticks a step takes `entity`, walking slower than a tile a tick under its
   *  load; undefined when it is not, or stands still. */
  stepTicks(world: World, entity: Entity): number | undefined {
    const pos = placeOf(world, entity);
    const to = moveOf(world, entity)?.destination;
    const villager = villagerOf(world, entity);
    if (!pos || !to || !villager || this.waited.has(entity)) return undefined;
    if (pos.x === to[0] && pos.y === to[1]) return undefined;
    const ticks = this.ticksOnto(villager, [pos.x, pos.y]);
    return ticks > 1 ? ticks : undefined;
  }

  /** Ticks a step onto `tile` takes, at least one. */
  private ticksOnto(villager: Villager, tile: Pt): number {
    const carried = villager.carriedWeightKg();
    const speed = carried > 0 ? loadFactor(carried, villager.weightLimitKg) : 1;
    return Math.max(1, this.ways.costAt(tile) / speed);
  }

  /** The tile `move` steps onto next, on a new path when it has none or the
   *  old one is built over or under water now; null when there is no way. */
  private nextTile(pos: Position, move: Movement): Pt | null {
    const from: Pt = [pos.x, pos.y];
    const to = move.destination!;
    const next = move.path[move.pathIndex];
    if (next !== undefined && this.ways.isOpen(next, from, to)) return next;
    const { found, path } = this.ways.route(from, to);
    if (!found || path.length < 2) return null;
    // Shut in by buildings: another way through them is no better than this one.
    if (next !== undefined && this.ways.isLand(next) && path.some((tile) => !this.ways.isOpen(tile, from, to)))
      return next;
    move.path = path;
    move.pathIndex = 1; // path[0] is the current tile
    return path[1];
  }

  tick(world: World): void {
    this.begin(world);
    this.walked.clear();
    // The query result is a frozen snapshot, so it is iterated directly even
    // if a step below adds or removes a component.
    const entries = walkers(world);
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
      // villager would move it two tiles a tick.
      const haulJob = hauling[entity]?.jobEntity;
      if (haulJob !== null && haulJob !== undefined) continue;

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

      if (this.step(world, entity, pos, move, villager)) {
        this.walked.add(entity);
      } else {
        // Unreachable: wait rather than walk off-grid.
        move.destination = null;
        move.path = [];
        move.pathIndex = 0;
      }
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
