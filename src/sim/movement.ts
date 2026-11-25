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
import { CostGrid, hpaFindPath, localAvoidance } from './pathfind.js';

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

/** The four axial neighbours of `intended`, excluding `current`, for avoidance. */
function alternativesAround(intended: Pt, current: Pt): Pt[] {
  const alts: Pt[] = [];
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const nx = intended[0] + dx;
    const ny = intended[1] + dy;
    if (nx === current[0] && ny === current[1]) continue;
    alts.push([nx, ny]);
  }
  return alts;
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

    for (const [, pos, move, villager, mind] of entries) {
      if (villager.dead) continue;

      // Resolve a destination from the current plan step when none is set.
      if (move.destination === null) {
        const step = mind.currentPlan[mind.planStepIndex];
        const dest = step ? this.destinationFor(step.actionId, villager) : null;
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

      // Step one tile along the path, with light local avoidance. Only
      // consider in-bounds, walkable alternatives so a villager is never
      // pushed onto water or off the map when the intended tile is blocked.
      const intended = move.path[move.pathIndex];
      const alternatives = alternativesAround(intended, [pos.x, pos.y]).filter(
        (p) =>
          this.grid.inBounds(p[0], p[1]) && this.grid.cost(p[0], p[1]).walkable,
      );
      const chosen = localAvoidance(intended, occupied, alternatives);
      if (chosen !== null) {
        occupied.delete(`${pos.x},${pos.y}`);
        pos.x = chosen[0];
        pos.y = chosen[1];
        occupied.add(`${pos.x},${pos.y}`);
        move.pathIndex++;
      }
      // When every option is occupied or unwalkable the villager waits this tick (no stacking).
    }
  }

  private destinationFor(actionId: string, villager: Villager): Pt | null {
    if (actionId === 'go home') return villager.homeTile;
    return null;
  }
}
