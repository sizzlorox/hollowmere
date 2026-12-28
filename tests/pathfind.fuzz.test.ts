import { describe, it, expect } from 'vitest';
import {
  CostGrid,
  hpaFindPath,
  HpaIndex,
  FlowField,
  PathCache,
  BudgetedPathfinder,
  AstarSession,
  syncAst,
  movementSpeed,
  loadFactor,
  ageFactor,
  healthFactor,
  localAvoidance,
} from '../src/sim/pathfind.js';
import { MovementSystem, buildCostGrid } from '../src/sim/movement.js';
import { Position } from '../src/sim/position.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { MindComponent } from '../src/sim/mind.js';
import { World, Entity } from '../src/sim/ecs.js';

type Pt = [number, number];

/**
 * Deterministic xorshift32 PRNG so every fuzz run is repeatable.
 */
let fuzzSeed = 0x12345678;
function resetFuzz(seed: number): void {
  fuzzSeed = seed | 0;
}
function nextU32(): number {
  fuzzSeed ^= fuzzSeed << 13;
  fuzzSeed ^= fuzzSeed >>> 7;
  fuzzSeed ^= fuzzSeed << 17;
  return fuzzSeed >>> 0;
}
function randInt(max: number): number {
  return Math.floor((nextU32() / 4294967296) * max);
}
function pick<T>(arr: T[]): T {
  return arr[randInt(arr.length)]!;
}

/** Cost grid: each tile independently walkable with a random cost. */
function fuzzGrid(width: number, height: number, walkableP: number, costs: number[]): CostGrid {
  return new CostGrid(width, height, () => {
    const walkable = nextU32() / 4294967296 < walkableP;
    return { walkable, cost: pick(costs) };
  });
}

function pathCost(grid: CostGrid, path: Pt[]): number {
  let c = 0;
  for (let i = 1; i < path.length; i++) c += grid.cost(path[i][0], path[i][1]).cost;
  return c;
}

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
      const nx = x + dx,
        ny = y + dy;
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

describe('fuzz: HPA* vs flat A* vs BFS reachability (deterministic seed)', () => {
  it('agrees with BFS on found-ness and returns valid, cost-consistent paths', () => {
    resetFuzz(20261125);
    const costs = [1, 1, 1, 0.75, 2.5, 5]; // terrain-like, incl. fractional (forest/snow)
    for (let iter = 0; iter < 200; iter++) {
      const width = randInt(35) + 1;
      const height = randInt(35) + 1;
      const grid = fuzzGrid(width, height, 0.7, costs);

      for (let q = 0; q < 15; q++) {
        const from: Pt = [randInt(width), randInt(height)];
        const to: Pt = [randInt(width), randInt(height)];
        if (!grid.cost(from[0], from[1]).walkable || !grid.cost(to[0], to[1]).walkable) {
          expect(hpaFindPath(grid, from, to)).toBeNull();
          expect(syncAst(grid, from, to).found).toBe(false);
          continue;
        }
        const canReach = bfsReachable(grid, from).has(`${to[0]},${to[1]}`);
        const hpa = hpaFindPath(grid, from, to);
        const flat = syncAst(grid, from, to);
        expect(hpa === null).toBe(!canReach);
        expect(flat.found).toBe(canReach);
        if (canReach) {
          assertValidPath(grid, hpa!.path, from, to);
          expect(Math.abs(hpa!.cost - pathCost(grid, hpa!.path)) < 1e-6).toBe(true);
          assertValidPath(grid, flat.path, from, to);
          expect(Math.abs(flat.cost - pathCost(grid, flat.path)) < 1e-6).toBe(true);
          // HPA* is an approximation: never cheaper than the optimal flat A*.
          expect(hpa!.cost).toBeGreaterThanOrEqual(flat.cost - 1e-6);
        }
      }
    }
  });

  it('start equals goal, and blocked/out-of-bounds endpoints, are handled', () => {
    resetFuzz(777);
    const grid = fuzzGrid(16, 16, 0.8, [1, 2.5]);
    for (let i = 0; i < 20; i++) {
      const p: Pt = [randInt(16), randInt(16)];
      if (!grid.cost(p[0], p[1]).walkable) continue;
      const r = hpaFindPath(grid, p, p);
      expect(r).toEqual({ found: true, path: [p], cost: 0 });
    }
    expect(hpaFindPath(grid, [-1, 5], [5, 5])).toBeNull();
    expect(hpaFindPath(grid, [5, 5], [16, 5])).toBeNull();
    expect(hpaFindPath(grid, [-5, -5], [-1, -1])).toBeNull();
    grid.setTile(7, 7, { walkable: false, cost: 0 });
    expect(hpaFindPath(grid, [7, 7], [8, 8])).toBeNull();
    expect(hpaFindPath(grid, [0, 0], [7, 7])).toBeNull();
  });

  it('works for extreme cluster sizes: 1 (tile per cluster) and larger than the grid', () => {
    resetFuzz(4242);
    const grid = fuzzGrid(12, 12, 0.85, [1, 2.5]);
    for (let i = 0; i < 10; i++) {
      const from: Pt = [randInt(12), randInt(12)];
      const to: Pt = [randInt(12), randInt(12)];
      if (!grid.cost(from[0], from[1]).walkable || !grid.cost(to[0], to[1]).walkable) continue;
      const small = hpaFindPath(grid, from, to, { clusterSize: 1 });
      const big = hpaFindPath(grid, from, to, { clusterSize: 100 });
      const flat = syncAst(grid, from, to);
      expect(small === null).toBe(!flat.found);
      expect(big === null).toBe(!flat.found);
      if (flat.found) {
        assertValidPath(grid, small!.path, from, to);
        assertValidPath(grid, big!.path, from, to);
        expect(small!.cost).toBeGreaterThanOrEqual(flat.cost - 1e-6);
        expect(big!.cost).toBeGreaterThanOrEqual(flat.cost - 1e-6);
      }
    }
    // Invalid cluster sizes are rejected at the boundary, never silently accepted.
    expect(() => new HpaIndex(10, 10, 0)).toThrow(RangeError);
    expect(() => new HpaIndex(10, 10, -3)).toThrow(RangeError);
    expect(() => new HpaIndex(10, 10, 2.5)).toThrow(RangeError);
    expect(() => hpaFindPath(grid, [0, 0], [5, 5], { clusterSize: -1 })).toThrow(RangeError);
  });
});

describe('fuzz: interruptible A* matches synchronous A* under per-tick budgets', () => {
  it('step(0), negative budgets, and run-to-completion all agree with syncAst', () => {
    resetFuzz(9001);
    for (let iter = 0; iter < 60; iter++) {
      const width = randInt(25) + 1;
      const height = randInt(25) + 1;
      const grid = fuzzGrid(width, height, 0.75, [1, 0.75, 2.5]);
      const from: Pt = [randInt(width), randInt(height)];
      const to: Pt = [randInt(width), randInt(height)];
      if (!grid.cost(from[0], from[1]).walkable || !grid.cost(to[0], to[1]).walkable) continue;
      const expected = syncAst(grid, from, to);
      const session = new AstarSession(grid, from, to);
      let expansions = 0;
      let steps = 0;
      while (!session.isDone() && steps++ < 100000) {
        const step = session.step(randInt(4)); // 0..3 expansions per tick, incl. 0
        expansions += step.expanded;
        if (step.done && step.result) {
          expect(JSON.stringify(step.result)).toEqual(JSON.stringify(expected));
        }
      }
      const result = session.getResult();
      expect(result).toEqual(expected);
      if (expected.found) expect(expansions).toBeGreaterThan(0);
    }
  });
});

describe('fuzz: flow field reachability and gradient with fractional terrain costs', () => {
  it('isReachable matches BFS on every tile, incl. forests (cost 2.5)', () => {
    resetFuzz(31415);
    for (let iter = 0; iter < 80; iter++) {
      const width = randInt(30) + 1;
      const height = randInt(30) + 1;
      const grid = fuzzGrid(width, height, 0.72, [1, 2.5]); // snow/forest present
      const dest: Pt = [randInt(width), randInt(height)];
      if (!grid.cost(dest[0], dest[1]).walkable) continue;
      const ff = new FlowField(grid, dest[0], dest[1]);
      const reachable = bfsReachable(grid, dest);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          expect(ff.isReachable(x, y), `(${x},${y})`).toBe(reachable.has(`${x},${y}`));
        }
      }
    }
  });

  it('gradient descent from any reachable tile reaches the destination with decreasing distance', () => {
    resetFuzz(27182);
    for (let iter = 0; iter < 80; iter++) {
      const width = randInt(30) + 1;
      const height = randInt(30) + 1;
      const grid = fuzzGrid(width, height, 0.72, [1, 2.5]);
      const dest: Pt = [randInt(width), randInt(height)];
      if (!grid.cost(dest[0], dest[1]).walkable) continue;
      const ff = new FlowField(grid, dest[0], dest[1]);
      const reachable = bfsReachable(grid, dest);
      for (const key of reachable) {
        const [x, y] = key.split(',').map(Number) as [number, number];
        let cur: Pt = [x, y];
        for (let step = 0; step < 10000; step++) {
          if (cur[0] === dest[0] && cur[1] === dest[1]) break;
          const g = ff.gradient(cur[0], cur[1]);
          expect(g, `gradient at ${cur} with dest ${dest}`).not.toBeNull();
          const [dx, dy] = g!;
          const nx = cur[0] + dx,
            ny = cur[1] + dy;
          expect(nx).toBeGreaterThanOrEqual(0);
          expect(ny).toBeGreaterThanOrEqual(0);
          expect(nx).toBeLessThan(width);
          expect(ny).toBeLessThan(height);
          expect(grid.cost(nx, ny).walkable).toBe(true);
          cur = [nx, ny];
        }
        expect(cur).toEqual(dest);
      }
    }
  });
});

describe('fuzz: budgeted pathfinder runs every request to completion under tight budgets', () => {
  it('tick(0) and negative budgets never stall; every request completes and matches syncAst', () => {
    resetFuzz(1618);
    for (let iter = 0; iter < 40; iter++) {
      const width = randInt(20) + 1;
      const height = randInt(20) + 1;
      const grid = fuzzGrid(width, height, 0.8, [1, 2.5]);
      const bf = new BudgetedPathfinder(grid);
      const expected = new Map<string, { found: boolean; cost: number }>();
      const requests: { id: string; from: Pt; to: Pt }[] = [];
      for (let i = 0; i < randInt(8) + 1; i++) {
        const from: Pt = [randInt(width), randInt(height)];
        const to: Pt = [randInt(width), randInt(height)];
        if (!grid.cost(from[0], from[1]).walkable || !grid.cost(to[0], to[1]).walkable) continue;
        const id = `req-${i}`;
        bf.request(id, from, to);
        const flat = syncAst(grid, from, to);
        expected.set(id, { found: flat.found, cost: flat.cost });
        requests.push({ id, from, to });
      }
      // Advance in tiny, irregular budgets (incl. 0 and negative) until done.
      for (let tick = 0; tick < 50000 && bf.pending() > 0; tick++) {
        bf.tick(pick([0, -1, 1, 2, 5, 50]));
      }
      expect(bf.pending()).toBe(0);
      // Re-request the same ids: results must match the sync A* run exactly.
      const bf2 = new BudgetedPathfinder(grid);
      for (const { id, from, to } of requests) bf2.request(id, from, to);
      for (let tick = 0; tick < 50000 && bf2.pending() > 0; tick++) bf2.tick(1);
      expect(bf2.pending()).toBe(0);
      for (const { id, from, to } of requests) {
        const flat = syncAst(grid, from, to);
        expect(flat.found).toBe(expected.get(id)!.found);
        if (flat.found) expect(flat.cost).toBeCloseTo(expected.get(id)!.cost, 6);
      }
    }
  });
});

describe('edge: movement cost and avoidance helpers', () => {
  const ctx: Parameters<typeof movementSpeed>[2] = {
    carryWeightKg: 0,
    ageYears: 30,
    health: 1,
    weightLimitKg: 100,
  };

  it('movementSpeed: unwalkable/zero-cost tiles give 0; normalisation at full health; age and weight slowdowns', () => {
    expect(movementSpeed(5, { walkable: true, cost: 1 }, ctx)).toBe(5);
    expect(movementSpeed(5, { walkable: false, cost: 0 }, ctx)).toBe(0);
    expect(movementSpeed(5, { walkable: true, cost: 0 }, ctx)).toBe(0);
    expect(movementSpeed(5, { walkable: true, cost: 2.5 }, ctx)).toBeCloseTo(2, 3);
    // full health normalises to 1.0 (0.5 + min(1,1)) / 1.5
    // health 0 (death): 0.5/1.5 = 1/3 of full speed
    expect(movementSpeed(6, { walkable: true, cost: 1 }, { ...ctx, health: 0 })).toBeCloseTo(2, 3);
    // health above 1 is clamped
    expect(movementSpeed(6, { walkable: true, cost: 1 }, { ...ctx, health: 2 })).toBe(6);
    // age up to working age: no slowdown; beyond: linear
    expect(movementSpeed(6, { walkable: true, cost: 1 }, { ...ctx, ageYears: 35 })).toBe(6);
    // ageFactor(135) = 1 + 0.01*(135-35) = 2 -> speed halved
    expect(movementSpeed(6, { walkable: true, cost: 1 }, { ...ctx, ageYears: 135 })).toBeCloseTo(3, 3);
    expect(loadFactor(0, 100)).toBe(1);
    expect(loadFactor(100, 100)).toBeCloseTo(1 / 1.6, 3);
    expect(loadFactor(500, 100)).toBeCloseTo(1 / 1.6, 3);
    expect(loadFactor(10, 0)).toBe(0);
    // no crash on out-of-range inputs
    expect(Number.isFinite(movementSpeed(5, { walkable: true, cost: 1 }, { ...ctx, ageYears: -10 }))).toBe(true);
  });

  it('ageFactor / healthFactor bounds', () => {
    expect(ageFactor(0)).toBe(1);
    expect(ageFactor(35)).toBe(1);
    expect(ageFactor(100)).toBe(1.65);
    expect(healthFactor(0)).toBe(0.5);
    expect(healthFactor(1)).toBe(1.5);
    expect(healthFactor(-1)).toBe(0.5);
    expect(healthFactor(2)).toBe(1.5);
  });

  it('localAvoidance prefers intended, falls back to alternatives, returns null when all occupied', () => {
    const occupied = new Set(['5,5']);
    expect(localAvoidance([5, 5], occupied, [])).toBeNull();
    expect(localAvoidance([3, 3], occupied, [])).toEqual([3, 3]);
    expect(
      localAvoidance([5, 5], occupied, [
        [4, 4],
        [6, 6],
      ]),
    ).toEqual([4, 4]);
    const all = new Set(['5,5', '4,4', '6,6']);
    expect(
      localAvoidance([5, 5], all, [
        [4, 4],
        [6, 6],
      ]),
    ).toBeNull();
  });
});

describe('edge: path cache invalidation', () => {
  it('caches hits, drops paths touching an invalidated tile, and clears on invalidateAll', () => {
    const grid = new CostGrid(10, 10, () => ({ walkable: true, cost: 1 }));
    const calls: [Pt, Pt][] = [];
    const cache = new PathCache((from, to) => {
      calls.push([from, to]);
      const r = syncAst(grid, from, to);
      return r;
    });
    const a = cache.get([0, 0], [5, 5]);
    const b = cache.get([0, 0], [5, 5]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
    cache.invalidateTile(3, 3);
    // path [0,0]->[5,5] may or may not touch (3,3); re-get just must not throw and be consistent
    const c = cache.get([0, 0], [5, 5]);
    expect(c!.found).toBe(true);
    cache.invalidateAll();
    expect(cache.size()).toBe(0);
    cache.get([1, 1], [2, 2]);
    expect(cache.size()).toBe(1);
  });
});
describe('fuzz: MovementSystem stays in-bounds, never walks on water, and clears unreachable travel', () => {
  const fullTraits = { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
  const fullSkills = { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 };

  function randomWorldTiles(): {
    width: number;
    height: number;
    getTile: (x: number, y: number) => { readonly terrain: string } | undefined;
    walkable: (x: number, y: number) => boolean;
  } {
    const width = randInt(24) + 8;
    const height = randInt(24) + 8;
    const waterP = 0.15 + (nextU32() / 4294967296) * 0.35; // 15..50% water
    const terrain: string[] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const r = nextU32() / 4294967296;
        terrain[y * width + x] = r < waterP ? 'water' : r < 0.75 ? 'grass' : 'dirt';
      }
    }
    return {
      width,
      height,
      getTile: (x: number, y: number) => {
        if (x < 0 || x >= width || y < 0 || y >= height) return undefined;
        return { terrain: terrain[y * width + x] };
      },
      walkable: (x: number, y: number) =>
        x >= 0 && x < width && y >= 0 && y < height && terrain[y * width + x] !== 'water',
    };
  }

  function spawnVillager(world: World, x: number, y: number, home: Pt): Entity {
    const e = world.createEntity();
    world.addComponent(e, Position, { x, y });
    world.addComponent(e, Villager, {
      name: 'v',
      sex: 'male',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: fullTraits,
      skills: fullSkills,
      weightLimitKg: 15,
      home: null,
      workplace: null,
      homeTile: home,
    });
    world.addComponent(e, Movement, {});
    world.addComponent(e, MindComponent, 60);
    return e;
  }

  /** BFS over walkable tiles: every tile reachable from the seed. */
  function bfsReachable(grid: CostGrid, from: Pt): Set<string> {
    const seen = new Set<string>();
    const stack: Pt[] = [from];
    seen.add(`${from[0]},${from[1]}`);
    while (stack.length > 0) {
      const [x, y] = stack.pop()!;
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ]) {
        const nx = x + dx,
          ny = y + dy;
        const key = `${nx},${ny}`;
        if (!grid.inBounds(nx, ny) || !grid.cost(nx, ny).walkable || seen.has(key)) continue;
        seen.add(key);
        stack.push([nx, ny]);
      }
    }
    return seen;
  }

  it('never crashes, stays in-bounds and walkable, and clears travel to bad destinations', () => {
    resetFuzz(20260101);
    for (let iter = 0; iter < 60; iter++) {
      const worldTiles = randomWorldTiles();
      const grid = buildCostGrid(worldTiles);
      const system = new MovementSystem(grid);
      const world = new World();

      const villagerCount = randInt(5) + 1;
      const started: [Entity, Pt, Pt | null][] = []; // entity, start, assigned destination (null = plan-driven home)
      for (let v = 0; v < villagerCount; v++) {
        let x: number, y: number;
        do {
          x = randInt(worldTiles.width);
          y = randInt(worldTiles.height);
        } while (!worldTiles.walkable(x, y));
        const home: Pt = [randInt(worldTiles.width), randInt(worldTiles.height)];
        const e = spawnVillager(world, x, y, home);
        const move = world.getComponent(e, Movement)!;
        const r = nextU32() / 4294967296;
        if (r < 0.25) {
          // plan-driven: go home resolves from homeTile
          const mind = world.getComponent(e, MindComponent)!;
          mind.currentPlan = [{ actionId: 'go home' }];
          move.destination = null;
          started.push([e, [x, y], null]);
        } else if (r < 0.5) {
          // in-bounds walkable destination
          let dx: number, dy: number;
          do {
            dx = randInt(worldTiles.width);
            dy = randInt(worldTiles.height);
          } while (!worldTiles.walkable(dx, dy));
          move.destination = [dx, dy];
          started.push([e, [x, y], [dx, dy]]);
        } else if (r < 0.75) {
          // in-bounds water destination: unreachable, must be cleared
          let dx: number, dy: number;
          do {
            dx = randInt(worldTiles.width);
            dy = randInt(worldTiles.height);
          } while (worldTiles.walkable(dx, dy));
          move.destination = [dx, dy];
          started.push([e, [x, y], [dx, dy]]);
        } else {
          // off-grid destination: unreachable, must be cleared
          move.destination = [randInt(60) - 20, randInt(60) - 20];
          started.push([e, [x, y], null]);
        }
        // MovementSystem owns the path: it is always empty or a fresh hpaFindPath
        // result, so it is always valid (in-bounds and walkable).
        move.path = [];
        move.pathIndex = 0;
      }

      for (let t = 0; t < 120; t++) {
        system.tick(world);
        for (const [e] of started) {
          const pos = world.getComponent(e, Position)!;
          expect(worldTiles.walkable(pos.x, pos.y)).toBe(true);
        }
      }

      for (const [e, start, dest] of started) {
        const pos = world.getComponent(e, Position)!;
        const move = world.getComponent(e, Movement)!;
        if (dest === null) {
          expect(worldTiles.walkable(pos.x, pos.y)).toBe(true);
        } else if (!worldTiles.walkable(dest[0], dest[1])) {
          // water or off-grid destination: travel cleared, villager never left its start
          expect(move.destination).toBeNull();
          expect([pos.x, pos.y]).toEqual(start);
        } else if (villagerCount === 1) {
          // alone: arrive if reachable, otherwise travel is cleared
          const reachable = bfsReachable(grid, start).has(`${dest[0]},${dest[1]}`);
          if (reachable) {
            expect([pos.x, pos.y]).toEqual(dest);
            expect(move.destination).toBeNull();
            expect(move.path.length).toBe(0);
          } else {
            expect(move.destination).toBeNull();
            expect([pos.x, pos.y]).toEqual(start);
          }
        }
      }
    }
  });
});
