import { describe, it, expect, afterEach } from 'vitest';
import simData from '../../data/sim.json';
import { updateTrees, TREE_NONE } from '../../src/sim/ecology-trees.js';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';
import type { Tile } from '../../src/sim/worldgen.js';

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
