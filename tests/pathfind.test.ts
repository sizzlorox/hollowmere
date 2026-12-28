import { describe, it, expect } from 'vitest';
import {
  CostGrid,
  hpaFindPath,
  HpaIndex,
  FlowField,
  PathCache,
  BudgetedPathfinder,
  AstarSession,
  movementSpeed,
  loadFactor,
  ageFactor,
  healthFactor,
  localAvoidance,
} from '../src/sim/pathfind.js';

type Pt = [number, number];

/** Cost grid: every tile walkable with cost 1 unless blocked or priced. */
function testGrid(
  width: number,
  height: number,
  blocked = new Set<string>(),
  priced = new Map<string, number>(),
): CostGrid {
  return new CostGrid(width, height, (x, y) => {
    const key = `${x},${y}`;
    if (blocked.has(key)) return { walkable: false, cost: 0 };
    return { walkable: true, cost: priced.get(key) ?? 1 };
  });
}

/** Assert a path is well-formed: endpoints, 4-adjacent steps, all walkable. */
function assertValidPath(grid: CostGrid, path: Pt[], from: Pt, to: Pt): void {
  expect(path.length).toBeGreaterThan(0);
  expect(path[0]).toEqual(from);
  expect(path[path.length - 1]).toEqual(to);
  for (let i = 1; i < path.length; i++) {
    const [px, py] = path[i - 1];
    const [cx, cy] = path[i];
    expect(Math.abs(px - cx) + Math.abs(py - cy)).toBe(1);
    expect(grid.cost(cx, cy).walkable).toBe(true);
  }
  expect(grid.cost(from[0], from[1]).walkable).toBe(true);
}

/** BFS over walkable tiles: every tile that can be reached from the seed. */
function bfsReachable(grid: CostGrid, from: Pt): Set<string> {
  const seen = new Set<string>();
  const stack: Pt[] = [from];
  seen.add(`${from[0]},${from[1]}`);
  while (stack.length > 0) {
    const [x, y] = stack.pop()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= grid.width || ny < 0 || ny >= grid.height) continue;
      if (!grid.cost(nx, ny).walkable) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push([nx, ny]);
    }
  }
  return seen;
}

describe('HPA* hierarchical pathfinding', () => {
  it('finds a path around a full-height wall through the only gap', () => {
    // 36x30 grid, impassable wall at x=18 on every row except the gap y=12..14.
    // The wall touches the top and bottom edges, so the gap is the only crossing.
    const blocked = new Set<string>();
    for (let y = 0; y < 30; y++) {
      if (y < 12 || y > 14) blocked.add(`18,${y}`);
    }
    const grid = testGrid(36, 30, blocked);

    const index = new HpaIndex(36, 30, 8, grid);
    const result = index.findPath(grid, [6, 6], [30, 6]);

    expect(result).not.toBeNull();
    expect(result!.found).toBe(true);
    assertValidPath(grid, result!.path, [6, 6], [30, 6]);

    // The path must cross the wall inside the gap zone.
    const crossedGap = result!.path.some(([x, y]) => x >= 17 && x <= 19 && y >= 12 && y <= 14);
    expect(crossedGap).toBe(true);
  });

  it('returns null when the goal is walled off', () => {
    const blocked = new Set<string>();
    for (let y = 0; y < 20; y++) blocked.add(`10,${y}`); // full-height wall, no gap
    const grid = testGrid(20, 20, blocked);

    const result = new HpaIndex(20, 20, 8, grid).findPath(grid, [2, 5], [15, 5]);
    expect(result).toBeNull();
  });

  it('handles start equal to goal', () => {
    const grid = testGrid(10, 10);
    const result = new HpaIndex(10, 10, 4, grid).findPath(grid, [5, 5], [5, 5]);
    expect(result).not.toBeNull();
    expect(result!.path).toEqual([[5, 5]]);
    expect(result!.cost).toBe(0);
  });

  it('rejects blocked or out-of-bounds endpoints', () => {
    const grid = testGrid(10, 10);
    expect(new HpaIndex(10, 10, 4, grid).findPath(grid, [-1, 5], [5, 5])).toBeNull();
    expect(new HpaIndex(10, 10, 4, grid).findPath(grid, [5, 5], [10, 5])).toBeNull();
    grid.setTile(5, 5, { walkable: false, cost: 0 });
    expect(new HpaIndex(10, 10, 4, grid).findPath(grid, [5, 5], [8, 8])).toBeNull();
  });

  it('is deterministic: identical inputs yield identical paths', () => {
    const blocked = new Set<string>();
    for (let y = 0; y < 24; y++) {
      if (y !== 7 && y !== 8) blocked.add(`12,${y}`);
    }
    const grid = testGrid(24, 24, blocked);
    const a = new HpaIndex(24, 24, 6, grid).findPath(grid, [3, 3], [20, 20]);
    const b = new HpaIndex(24, 24, 6, grid).findPath(grid, [3, 3], [20, 20]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('works through the synchronous convenience wrapper', () => {
    const grid = testGrid(16, 16);
    const result = hpaFindPath(grid, [1, 1], [14, 14], { clusterSize: 4 });
    expect(result).not.toBeNull();
    assertValidPath(grid, result!.path, [1, 1], [14, 14]);
  });
});

describe('interruptible A* session (per-tick budget)', () => {
  it('spreads node expansions across ticks and reaches the same goal', () => {
    const grid = testGrid(20, 20);
    const session = new AstarSession(grid, [2, 2], [17, 17]);
    let expanded = 0;
    let done = false;
    let result: { found: boolean; path: Pt[]; cost: number } | null = null;
    for (let tick = 0; !done && tick < 1000; tick++) {
      const step = session.step(3); // at most 3 node expansions per tick
      expanded += step.expanded;
      done = step.done;
      if (step.result) result = step.result;
    }
    expect(done).toBe(true);
    expect(result).not.toBeNull();
    assertValidPath(grid, result!.path, [2, 2], [17, 17]);
    expect(expanded).toBeGreaterThan(0);
  });

  it('fails cleanly when the goal is unreachable', () => {
    const grid = testGrid(10, 10);
    for (let y = 0; y < 10; y++) grid.setTile(5, y, { walkable: false, cost: 0 });
    const session = new AstarSession(grid, [2, 5], [8, 5]);
    let done = false;
    let result: { found: boolean } | null = null;
    for (let tick = 0; !done && tick < 1000; tick++) {
      const step = session.step(10);
      done = step.done;
      if (step.result) result = step.result;
    }
    expect(done).toBe(true);
    expect(result!.found).toBe(false);
  });
});

describe('searches share their working memory', () => {
  /** The same routes on a grid nothing has been searched on yet. */
  const wall = (gapY: number): Set<string> =>
    new Set(Array.from({ length: 40 }, (_, y) => `20,${y}`).filter((key) => key !== `20,${gapY}`));

  it('finds the way a changed tile opens and closes, as a fresh grid does', () => {
    const grid = testGrid(40, 40, wall(3));
    const [from, to]: Pt[] = [
      [5, 35],
      [35, 35],
    ];
    expect(hpaFindPath(grid, from, to)).toEqual(hpaFindPath(testGrid(40, 40, wall(3)), from, to));

    grid.setTile(20, 35, { walkable: true, cost: 1 });
    grid.setTile(20, 3, { walkable: false, cost: 0 });
    const reopened = hpaFindPath(grid, from, to);
    expect(reopened).toEqual(hpaFindPath(testGrid(40, 40, wall(35)), from, to));
    expect(reopened!.path).toContainEqual([20, 35]);

    grid.setTile(20, 35, { walkable: false, cost: 0 });
    expect(hpaFindPath(grid, from, to)).toBeNull();
  });

  it('gives the same route after searches on grids of other sizes', () => {
    const route = () => hpaFindPath(testGrid(30, 30, new Set(['10,10', '11,10', '12,10'])), [2, 2], [27, 25]);
    const first = route();
    hpaFindPath(testGrid(64, 64), [1, 1], [60, 60]);
    hpaFindPath(testGrid(8, 8), [1, 1], [6, 6]);
    expect(first!.found).toBe(true);
    expect(route()).toEqual(first);
  });
});

describe('path cache invalidation on terrain/building change', () => {
  it('serves cached paths until the touched tile is invalidated', () => {
    const grid = testGrid(20, 20);
    const findPath = (from: Pt, to: Pt) => hpaFindPath(grid, from, to, { clusterSize: 8 });
    const cache = new PathCache(findPath);

    const from: Pt = [2, 2];
    const to: Pt = [17, 17];
    const first = cache.get(from, to);
    expect(first).not.toBeNull();
    expect(first!.found).toBe(true);

    // The cached path is served unchanged (same reference) until invalidated.
    const again = cache.get(from, to);
    expect(again).toBe(first);

    // Pick a tile in the middle of the cached path and make it impassable,
    // as if terrain or a building changed there.
    const blockedTile = first!.path[Math.floor(first!.path.length / 2)];
    grid.setTile(blockedTile[0], blockedTile[1], { walkable: false, cost: 0 });

    // Without invalidation the cache still serves the stale, now-invalid path.
    const stale = cache.get(from, to);
    expect(stale).toBe(first);
    expect(stale!.path.some(([x, y]) => x === blockedTile[0] && y === blockedTile[1])).toBe(true);

    // Invalidation drops the stale entry; the next lookup recomputes.
    cache.invalidateTile(blockedTile[0], blockedTile[1]);
    const rerouted = cache.get(from, to);
    expect(rerouted).not.toBeNull();
    expect(rerouted!.found).toBe(true);
    expect(rerouted).not.toBe(first);
    expect(rerouted!.path.some(([x, y]) => x === blockedTile[0] && y === blockedTile[1])).toBe(false);
    for (const [x, y] of rerouted!.path) {
      expect(grid.cost(x, y).walkable).toBe(true);
    }
  });

  it('invalidateAll clears every cached entry', () => {
    const grid = testGrid(10, 10);
    const cache = new PathCache((from, to) => hpaFindPath(grid, from, to));
    cache.get([1, 1], [8, 8]);
    cache.get([2, 2], [9, 9]);
    expect(cache.size()).toBe(2);
    cache.invalidateAll();
    expect(cache.size()).toBe(0);
  });
  it('get returns the same result for unreachable endpoints on every call', () => {
    const grid = testGrid(12, 12);
    // Full vertical wall: [0, 0] cannot reach [11, 11].
    for (let y = 0; y < 12; y++) grid.setTile(6, y, { walkable: false, cost: 0 });
    const findPath = (from: Pt, to: Pt) => hpaFindPath(grid, from, to, { clusterSize: 4 });
    const cache = new PathCache(findPath);

    const first = cache.get([0, 0], [11, 11]);
    const second = cache.get([0, 0], [11, 11]);

    // Identical inputs must yield identical results: the cache must not return
    // null the first time and a not-found PathResult the second time.
    expect(first).toEqual(second);
    if (first === null) {
      expect(second).toBeNull();
    } else {
      expect(second).toEqual({ found: false, path: [], cost: 0 });
    }
  });
});

describe('flow field', () => {
  it('reaches the destination from every reachable tile', () => {
    const blocked = new Set<string>();
    // Full vertical wall at x=11, no gap: everything left of it is unreachable from x=12.
    for (let y = 0; y < 20; y++) blocked.add(`11,${y}`);
    const grid = testGrid(24, 20, blocked);

    const dest: Pt = [15, 10];
    const field = new FlowField(grid, dest[0], dest[1]);

    expect(field.isReachable(dest[0], dest[1])).toBe(true);
    expect(field.gradient(dest[0], dest[1])).toBeNull(); // arrived

    const reachable = bfsReachable(grid, dest);
    for (const key of reachable) {
      const [xs, ys] = key.split(',').map(Number);
      expect(field.isReachable(xs, ys)).toBe(true);

      // Following the gradient must terminate at the destination.
      let cur: Pt = [xs, ys];
      let steps = 0;
      while (cur[0] !== dest[0] || cur[1] !== dest[1]) {
        const step = field.gradient(cur[0], cur[1]);
        expect(step).not.toBeNull();
        cur = [cur[0] + step![0], cur[1] + step![1]];
        expect(cur[0]).toBeGreaterThanOrEqual(0);
        expect(cur[0]).toBeLessThan(grid.width);
        expect(cur[1]).toBeGreaterThanOrEqual(0);
        expect(cur[1]).toBeLessThan(grid.height);
        expect(grid.cost(cur[0], cur[1]).walkable).toBe(true);
        steps++;
        expect(steps).toBeLessThanOrEqual(grid.width * grid.height + 1);
      }
    }

    // Unreachable tiles (behind the wall) have no gradient.
    expect(field.isReachable(3, 4)).toBe(false);
    expect(field.gradient(3, 4)).toBeNull();
    // Blocked tiles have no gradient.
    expect(field.isReachable(11, 5)).toBe(false);
    expect(field.gradient(11, 5)).toBeNull();
  });

  it('gradient directions move strictly toward the destination on an open grid', () => {
    const grid = testGrid(12, 12);
    const field = new FlowField(grid, 6, 6);
    // Tile (2, 6) must step east, (6, 2) must step south, etc.
    expect(field.gradient(2, 6)).toEqual([1, 0]);
    expect(field.gradient(10, 6)).toEqual([-1, 0]);
    expect(field.gradient(6, 2)).toEqual([0, 1]);
    expect(field.gradient(6, 10)).toEqual([0, -1]);
  });
});

describe('budgeted pathfinder (spread across ticks)', () => {
  it('completes queued requests across ticks with the synchronous result', () => {
    const blocked = new Set<string>();
    for (let y = 0; y < 18; y++) {
      if (y !== 8 && y !== 9) blocked.add(`10,${y}`);
    }
    const grid = testGrid(22, 18, blocked);

    const pf = new BudgetedPathfinder(grid);
    pf.request('a', [4, 4], [17, 4]);
    pf.request('b', [1, 1], [20, 16]);

    const completed = new Map<string, { found: boolean; path: Pt[]; cost: number }>();
    let ticks = 0;
    while (pf.pending() > 0 && ticks < 1000) {
      const results = pf.tick(5); // 5 node expansions per tick
      for (const { id, result } of results) {
        if (result) completed.set(id, result);
      }
      ticks++;
    }
    expect(pf.pending()).toBe(0);
    expect(ticks).toBeGreaterThan(1); // genuinely split across ticks
    expect(completed.get('a')).not.toBeUndefined();
    expect(completed.get('b')).not.toBeUndefined();

    // Budgeted results are valid paths found via flat A* under a per-tick budget.
    expect(completed.get('a')!.found).toBe(true);
    expect(completed.get('b')!.found).toBe(true);
    assertValidPath(grid, completed.get('a')!.path, [4, 4], [17, 4]);
    assertValidPath(grid, completed.get('b')!.path, [1, 1], [20, 16]);
  });

  it('invalidates pending searches when terrain changes', () => {
    const grid = testGrid(12, 12);
    const pf = new BudgetedPathfinder(grid);
    pf.request('a', [1, 1], [10, 10]);
    pf.tick(1000); // complete immediately
    expect(pf.pending()).toBe(0);

    grid.setTile(5, 5, { walkable: false, cost: 0 });
    pf.invalidateTile(5, 5);
    // A fresh request avoids the newly blocked tile.
    pf.request('b', [1, 1], [10, 10]);
    while (pf.pending() > 0) pf.tick(1000);
    const result = pf.tick(0).find((r) => r.id === 'b');
    expect(result).toBeUndefined(); // already completed in the loop above
    // Re-check via a synchronous search that the blocked tile is avoided.
    const sync = hpaFindPath(grid, [1, 1], [10, 10], { clusterSize: 4 });
    expect(sync).not.toBeNull();
    expect(sync!.path.some(([x, y]) => x === 5 && y === 5)).toBe(false);
    for (const [x, y] of sync!.path) expect(grid.cost(x, y).walkable).toBe(true);
  });
});

describe('movement costs and local avoidance', () => {
  const ctx = {
    carryWeightKg: 0,
    ageYears: 30,
    health: 1,
    weightLimitKg: 15,
  };

  it('terrain cost scales walking speed; roads fast, forest slow, river impassable', () => {
    const grass = { walkable: true, cost: 1 };
    const dirt = { walkable: true, cost: 0.75 }; // road/cleared ground is faster
    const forest = { walkable: true, cost: 2.5 }; // forest and snow are slow
    const river = { walkable: false, cost: 0 }; // impassable without bridge/ford

    expect(movementSpeed(1, grass, ctx)).toBeCloseTo(1);
    expect(movementSpeed(1, dirt, ctx)).toBeCloseTo(1 / 0.75); // roads fast
    expect(movementSpeed(1, forest, ctx)).toBeCloseTo(1 / 2.5); // forest slow
    expect(movementSpeed(1, river, ctx)).toBe(0); // river impassable
  });

  it('carrying weight slows walking', () => {
    const unladen = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        carryWeightKg: 0,
      },
    );
    const laden = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        carryWeightKg: 15, // at the 15 kg limit
      },
    );
    expect(laden).toBeGreaterThan(0);
    expect(laden).toBeLessThan(unladen);
    expect(loadFactor(0, 15)).toBe(1);
    expect(loadFactor(15, 15)).toBeCloseTo(1 / (1 + 0.6));
    expect(loadFactor(7.5, 15)).toBeCloseTo(1 / (1 + 0.3));
  });

  it('age and health slow walking', () => {
    const young = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        ageYears: 30,
      },
    );
    const old = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        ageYears: 80,
      },
    );
    expect(old).toBeLessThan(young);
    expect(ageFactor(35)).toBe(1);
    expect(ageFactor(80)).toBeCloseTo(1.45);

    const healthy = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        health: 1,
      },
    );
    const injured = movementSpeed(
      1,
      { walkable: true, cost: 1 },
      {
        ...ctx,
        health: 0,
      },
    );
    expect(injured).toBeLessThan(healthy);
    expect(healthFactor(0)).toBeCloseTo(0.5);
    expect(healthFactor(1)).toBeCloseTo(1.5);
  });

  it('local avoidance prefers the intended tile, then alternatives, never stacks', () => {
    const occupied = new Set(['10,10']);
    const alternatives: Pt[] = [
      [9, 10],
      [11, 10],
      [10, 9],
      [10, 11],
    ];

    // Intended tile free: take it.
    expect(localAvoidance([5, 5], occupied, alternatives)).toEqual([5, 5]);

    // Intended tile occupied: first free alternative in preference order.
    expect(localAvoidance([10, 10], occupied, alternatives)).toEqual([9, 10]);

    // All alternatives occupied: villager waits (null) rather than stacking.
    const allOccupied = new Set(['10,10', '9,10', '11,10', '10,9', '10,11']);
    expect(localAvoidance([10, 10], allOccupied, alternatives)).toBeNull();
  });
});
/** ---------------------------------------------------------------------------
 * MovementSystem: villagers walk toward a destination, one tile per tick.
 * -------------------------------------------------------------------------- */

import { MovementSystem, buildCostGrid } from '../src/sim/movement.js';
import { Position } from '../src/sim/position.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { MindComponent } from '../src/sim/mind.js';
import { World, Entity } from '../src/sim/ecs.js';
import { Building, type BuildingState } from '../src/sim/building.js';

function movementWorld(terrain: Record<string, string> = {}): {
  width: number;
  height: number;
  getTile(x: number, y: number): { readonly terrain: string } | undefined;
} {
  return {
    width: 32,
    height: 32,
    getTile: (x: number, y: number) => {
      const t = terrain[`${x},${y}`];
      return t !== undefined ? { terrain: t } : { terrain: 'grass' };
    },
  };
}

function walkingVillager(world: World, x: number, y: number, ageYears = 30): Entity {
  const entity = world.createEntity();
  world.addComponent(entity, Position, { x, y });
  world.addComponent(entity, Villager, {
    name: 'test',
    sex: 'male',
    ageYears,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
    weightLimitKg: 15,
    home: null,
    workplace: null,
    homeTile: [x, y],
  });
  world.addComponent(entity, Movement, { destination: [x, y] });
  world.addComponent(entity, MindComponent, 60);
  return entity;
}

describe('MovementSystem: one tile per tile per tick, arrives at destination', () => {
  it('advances one tile per tick along a straight path and clears movement on arrival', () => {
    const world = new World();
    const entity = walkingVillager(world, 5, 5);
    const move = world.getComponent(entity, Movement)!;
    move.destination = [10, 5];
    move.path = [];
    move.pathIndex = 0;

    const grid = buildCostGrid(movementWorld());
    const system = new MovementSystem(grid);

    for (let t = 0; t < 6; t++) system.tick(world);

    const pos = world.getComponent(entity, Position)!;
    expect([pos.x, pos.y]).toEqual([10, 5]);
    // Arrived: movement cleared.
    expect(move.destination).toBeNull();
    expect(move.path.length).toBe(0);
  });

  it('cannot walk through water: path goes around an impassable river', () => {
    const world = new World();
    const entity = walkingVillager(world, 0, 10);
    const move = world.getComponent(entity, Movement)!;
    move.destination = [20, 10];
    move.path = [];
    move.pathIndex = 0;

    const terrain: Record<string, string> = {};
    for (let x = 5; x <= 15; x++) terrain[`${x},10`] = 'water'; // river across the path
    const grid = buildCostGrid(movementWorld(terrain));
    const system = new MovementSystem(grid);

    for (let t = 0; t < 400; t++) {
      const p = world.getComponent(entity, Position)!;
      expect(terrain[`${p.x},${p.y}`]).not.toBe('water'); // never steps on water
      system.tick(world);
    }
    const pos = world.getComponent(entity, Position)!;
    // Went around the river and arrived on the far side.
    expect([pos.x, pos.y]).toEqual([20, 10]);
    expect(move.destination).toBeNull();
  });

  it('respects the go-home plan step using homeTile', () => {
    const world = new World();
    const entity = walkingVillager(world, 3, 3, 30);
    const villager = world.getComponent(entity, Villager)!;
    villager.homeTile = [8, 3];
    const move = world.getComponent(entity, Movement)!;
    // Simulate the mind choosing 'go home': destination resolved from homeTile.
    const step = { actionId: 'go home' };
    const dest = step.actionId === 'go home' ? villager.homeTile : null;
    move.destination = dest!;
    move.path = [];
    move.pathIndex = 0;

    const grid = buildCostGrid(movementWorld());
    const system = new MovementSystem(grid);

    for (let t = 0; t < 6; t++) system.tick(world);

    const pos = world.getComponent(entity, Position)!;
    expect([pos.x, pos.y]).toEqual([8, 3]);
    expect(move.destination).toBeNull();
  });
  it('never walks onto water or off-grid when avoiding other villagers', () => {
    const world = new World();
    const a = walkingVillager(world, 5, 5);
    const moveA = world.getComponent(a, Movement)!;
    moveA.destination = [7, 5];
    moveA.path = [];
    moveA.pathIndex = 0;

    // Bystanders occupy the intended next tile and the first side alternative.
    walkingVillager(world, 6, 5);
    walkingVillager(world, 7, 5);

    // The only remaining side alternative is water.
    const terrain: Record<string, string> = {};
    terrain['6,6'] = 'water';
    const grid = buildCostGrid(movementWorld(terrain));
    const system = new MovementSystem(grid);

    system.tick(world);

    const pos = world.getComponent(a, Position)!;
    expect(terrain[`${pos.x},${pos.y}`]).not.toBe('water');
    expect(pos.x).toBeGreaterThanOrEqual(0);
    expect(pos.x).toBeLessThan(32);
    expect(pos.y).toBeGreaterThanOrEqual(0);
    expect(pos.y).toBeLessThan(32);
  });
  it('never jumps multiple tiles or bypasses an occupied intended tile', () => {
    const world = new World();
    const a = walkingVillager(world, 5, 5);
    const moveA = world.getComponent(a, Movement)!;
    moveA.destination = [7, 5];
    moveA.path = [];
    moveA.pathIndex = 0;
    // Bystander occupies the intended next tile (6,5).
    walkingVillager(world, 6, 5);

    const grid = buildCostGrid(movementWorld());
    const system = new MovementSystem(grid);

    const start = world.getComponent(a, Position)!;
    const startX = start.x;
    const startY = start.y;
    system.tick(world);
    const pos = world.getComponent(a, Position)!;

    // One tile per tick: Manhattan distance from start may not exceed 1, and
    // the villager must not teleport past the blocker straight to the
    // destination.
    const dist = Math.abs(pos.x - startX) + Math.abs(pos.y - startY);
    expect(dist).toBeLessThanOrEqual(1);
    expect([pos.x, pos.y]).not.toEqual([7, 5]);
  });
});

describe('MovementSystem: work at job walks to the nearest unfinished site', () => {
  function site(world: World, x: number, y: number, state: BuildingState): Entity {
    const e = world.createEntity();
    world.addComponent(e, Position, { x, y });
    world.addComponent(e, Building, { typeId: 'woodenHouse', state });
    return e;
  }
  function worker(world: World, x: number, y: number): Entity {
    const v = walkingVillager(world, x, y);
    const move = world.getComponent(v, Movement)!;
    move.destination = null;
    world.getComponent(v, MindComponent)!.currentPlan = [{ actionId: 'work at job' }];
    return v;
  }

  it('skips standing buildings and stands on the nearest planned site', () => {
    const world = new World();
    site(world, 3, 2, 'active'); // nearer, but finished
    site(world, 12, 2, 'planned'); // farther unfinished site
    site(world, 7, 2, 'materials delivered'); // nearest unfinished site
    const v = worker(world, 2, 2);
    const system = new MovementSystem(buildCostGrid(movementWorld()));
    for (let t = 0; t < 12; t++) system.tick(world);
    const pos = world.getComponent(v, Position)!;
    expect([pos.x, pos.y]).toEqual([7, 2]);
  });

  it('stays put when no site is unfinished', () => {
    const world = new World();
    site(world, 6, 2, 'active');
    const v = worker(world, 2, 2);
    const system = new MovementSystem(buildCostGrid(movementWorld()));
    for (let t = 0; t < 8; t++) system.tick(world);
    const pos = world.getComponent(v, Position)!;
    expect([pos.x, pos.y]).toEqual([2, 2]);
  });
});
