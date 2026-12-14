import { describe, it, expect, afterEach } from 'vitest';
import simData from '../../data/sim.json';
import { updateTrees, initTrees, campClearing, TREE_NONE, CAMP_TREE_CLEARING_RADIUS } from '../../src/sim/ecology-trees.js';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';
import { generateWorld, type Tile } from '../../src/sim/worldgen.js';
import { campOrigin } from '../../src/sim/camp.js';
import { Ecology } from '../../src/sim/ecology.js';

const tree = (simData as unknown as { ecology: { tree: Record<string, number> } }).ecology.tree;
const saved = { ...tree };

afterEach(() => {
  for (const k of Object.keys(tree)) delete tree[k];
  Object.assign(tree, saved);
});

/** A fully wooded 9x9 grid of mature trees: every tile has 25 trees within distance 2 (fewer at edges). */
function denseForest(): { grid: { tiles: Tile[]; width: number; height: number }; stages: Int8Array } {
  const width = 9;
  const tiles = Array.from({ length: width * width }, () => ({ terrain: 'grass', forestDensity: 1 }) as Tile);
  return { grid: { tiles, width, height: width }, stages: new Int8Array(tiles.length).fill(3) };
}

/** Isolate crowding: no growth, no seeding, no old-age or winter death; competition always rolls. */
function onlyCrowding(crowdingNeighbours: number): void {
  Object.assign(tree, {
    growChancePerDay: 0,
    seedChancePerMatureTreePerDay: 0,
    oldAgeDeathChance: 0,
    winterDeathChance: 0,
    competeDeathChance: 1,
    seedMaxDistance: 2,
    crowdingNeighbours,
  });
}

describe('tree crowding (data/sim.json ecology.tree.crowdingNeighbours)', () => {
  it('kills a tree only when more than crowdingNeighbours trees stand within seedMaxDistance', () => {
    // Tile 0 is visited first, so nothing has died yet: its corner neighbourhood
    // within distance 2 holds exactly 9 trees (3x3, counting itself).
    onlyCrowding(9);
    const kept = denseForest();
    updateTrees(kept.grid, kept.stages, new Xoshiro128StarStar(1), false, false);
    expect(kept.stages[0]).toBe(3); // 9 is not more than 9

    onlyCrowding(8);
    const thinned = denseForest();
    updateTrees(thinned.grid, thinned.stages, new Xoshiro128StarStar(1), false, false);
    expect(thinned.stages[0]).toBe(TREE_NONE); // 9 > 8
  });

  it('a threshold at the neighbourhood size disables crowding deaths entirely', () => {
    onlyCrowding(25);
    const { grid, stages } = denseForest();
    const { deaths } = updateTrees(grid, stages, new Xoshiro128StarStar(1), false, false);
    expect(deaths).toBe(0);
    expect([...stages].every((s) => s === 3)).toBe(true);
  });
});

describe('the founding site is cleared of forest', () => {
  type Clearing = { x: number; y: number; radius: number };
  /** A 41x41 all-forest grid with a clearing of radius 6 around (20, 20). */
  function woods(): { tiles: Tile[]; width: number; height: number; clearing: Clearing } {
    const width = 41;
    const tiles = Array.from({ length: width * width }, () => ({ terrain: 'grass', forestDensity: 1, forestAge: 0.7 }) as Tile);
    return { tiles, width, height: width, clearing: { x: 20, y: 20, radius: 6 } };
  }
  const inClearing = (i: number, width: number, c: Clearing): boolean => {
    const dx = (i % width) - c.x;
    const dy = Math.floor(i / width) - c.y;
    return dx * dx + dy * dy <= c.radius * c.radius;
  };

  it('starts with no tree inside the clearing, and the same forest outside it as without one', () => {
    const grid = woods();
    const cleared = initTrees(grid, new Xoshiro128StarStar(7));
    const plain = { tiles: grid.tiles, width: grid.width, height: grid.height };
    const wild = initTrees(plain, new Xoshiro128StarStar(7));
    let inside = 0;
    for (let i = 0; i < cleared.length; i++) {
      if (inClearing(i, grid.width, grid.clearing)) {
        inside += 1;
        expect(cleared[i]).toBe(TREE_NONE);
      } else {
        expect(cleared[i]).toBe(wild[i]);
      }
    }
    expect(inside).toBeGreaterThan(100);
    // Without the clearing the same draws would have put trees there.
    expect(wild.some((s, i) => s !== TREE_NONE && inClearing(i, grid.width, grid.clearing))).toBe(true);
  });

  it('no seedling takes root inside the clearing over a season of heavy seeding', () => {
    Object.assign(tree, { seedChancePerMatureTreePerDay: 1, growChancePerDay: 0.2 });
    const grid = woods();
    const stages = initTrees(grid, new Xoshiro128StarStar(3));
    const rng = new Xoshiro128StarStar(3);
    let births = 0;
    for (let day = 0; day < 200; day++) births += updateTrees(grid, stages, rng, true, false).births;
    expect(births).toBeGreaterThan(0); // seeding ran
    for (let i = 0; i < stages.length; i++) {
      if (inClearing(i, grid.width, grid.clearing)) expect(stages[i]).toBe(TREE_NONE);
    }
  });

  it('a new world has no tree within the clearing radius of its camp fire', () => {
    const world = generateWorld(42);
    const camp = campOrigin(world);
    expect(campClearing(world)).toEqual({ ...camp, radius: CAMP_TREE_CLEARING_RADIUS });
    const stages = new Ecology(42, world).getState().treeStage;
    const r = CAMP_TREE_CLEARING_RADIUS;
    let checked = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = camp.x + dx;
        const y = camp.y + dy;
        if (x < 0 || y < 0 || x >= world.width || y >= world.height) continue;
        checked += 1;
        expect(stages[y * world.width + x]).toBe(TREE_NONE);
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});
