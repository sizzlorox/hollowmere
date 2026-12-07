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
import { Position } from './position.js';
import { Villager, Movement } from './villager.js';
import { MindComponent, advance } from './mind.js';
import { CostGrid, hpaFindPath } from './pathfind.js';
import { Building, type BuildingState } from './building.js';

type Pt = [number, number];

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

  constructor(grid: CostGrid) {
    this.grid = grid;
  }

  tick(world: World): void {
    // Occupied tiles: every villager's current position, refreshed as we move
    // so later villagers in the same tick see the updated positions.
    const occupied = new Set<string>();
    const entries: [Entity, Position, Movement, Villager, MindComponent][] = [];
    for (const entry of world.query(Position, Movement, Villager, MindComponent)) {
      entries.push(entry);
      occupied.add(`${entry[1].x},${entry[1].y}`);
    }

    // Unfinished building sites, gathered at most once per tick.
    let sites: Pt[] | null = null;
    const unfinished = (): Pt[] => (sites ??= unfinishedSites(world));

    for (const [, pos, move, villager, mind] of entries) {
      if (villager.dead) continue;

      // Resolve a destination from the current plan step when none is set.
      if (move.destination === null) {
        const step = mind.currentPlan[mind.planStepIndex];
        const dest = step ? this.destinationFor(unfinished, step.actionId, villager, pos) : null;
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
        const result = hpaFindPath(this.grid, [pos.x, pos.y], move.destination!);
        if (!result || !result.found || result.path.length < 2) {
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
      // tile per tick. A villager never steps onto an occupied tile or an
      // off-path alternative: either would let it jump multiple tiles or
      // bypass a blocker in a single tick. When blocked it waits (no
      // stacking), keeping the path valid for the next tick.
      const intended = move.path[move.pathIndex];
      if (occupied.has(`${intended[0]},${intended[1]}`)) continue;
      occupied.delete(`${pos.x},${pos.y}`);
      pos.x = intended[0];
      pos.y = intended[1];
      occupied.add(`${pos.x},${pos.y}`);
      move.pathIndex++;
    }
  }

  private destinationFor(unfinished: () => Pt[], actionId: string, villager: Villager, from: Position): Pt | null {
    if (actionId === 'go home') return villager.homeTile;
    // Construction only advances while a villager stands on the site, so a
    // worker with no other destination goes and builds.
    if (actionId === 'work at job') return nearest(unfinished(), from);
    return null;
  }
}

/** Building states between the council's order and completion. */
const UNFINISHED: ReadonlySet<BuildingState> = new Set<BuildingState>([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
]);

/** Tiles of every unfinished building site, in entity order. */
function unfinishedSites(world: World): Pt[] {
  const out: Pt[] = [];
  for (const [entity, building] of world.query(Building)) {
    if (!UNFINISHED.has(building.state)) continue;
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
