/**
 * Tree dynamics for the ecology: at most one tree per tile, age stages 0..5
 * (seedling -> ancient). Seedlings recruit from mature-tree seeding; trees grow
 * in the growing season, compete for space (crowding kills) and die of old age
 * and winter.
 *
 * Every function draws from the ecology's PRNG stream in a fixed order, so the
 * forest is fully deterministic for a given seed.
 */

import type { Xoshiro128StarStar } from './rng.js';
import type { Tile, World } from './worldgen.js';
import { campOrigin } from './camp.js';
import simData from '../../data/sim.json';
import type { SimEcology } from '../../data/sim.d.js';

export const TREE_NONE = -1;
export const TREE_STAGE_COUNT = 6; // seedling, sapling, young, mature, old, ancient

const tuning = (simData.ecology as unknown as SimEcology).tree;

/** Tiles within this (Euclidean) distance of the camp fire start bare and
 *  never take a seedling: the founders cleared the ground, so the camp, the
 *  first houses and the villagers around them are not buried in forest. Sized
 *  to the town of the first years (seed 42 spans about 30 tiles by Y2). */
export const CAMP_TREE_CLEARING_RADIUS = 16;

/** A circle of ground where no tree stands or takes root. */
export interface TreeClearing {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** Grid the tree layer lives on. */
export interface TreeGrid {
  readonly tiles: ReadonlyArray<Tile>;
  readonly width: number;
  readonly height: number;
  /** Ground kept free of trees (the founding site); none when absent. */
  readonly clearing?: TreeClearing;
}

/** The founding site's clearing: CAMP_TREE_CLEARING_RADIUS around the camp fire. */
export function campClearing(world: World): TreeClearing {
  const { x, y } = campOrigin(world);
  return { x, y, radius: CAMP_TREE_CLEARING_RADIUS };
}

/** Whether tile `i` of the grid lies in its clearing. */
function cleared(grid: TreeGrid, i: number): boolean {
  const c = grid.clearing;
  if (!c) return false;
  const dx = (i % grid.width) - c.x;
  const dy = Math.floor(i / grid.width) - c.y;
  return dx * dx + dy * dy <= c.radius * c.radius;
}

/** Births and deaths produced by one day of tree dynamics. */
export interface TreeDayResult {
  births: number;
  deaths: number;
}

/** Initial tree stage per tile from worldgen forest density and age. */
export function initTrees(grid: TreeGrid, rng: Xoshiro128StarStar): Int8Array {
  const size = grid.tiles.length;
  const stages = new Int8Array(size).fill(TREE_NONE);
  const maxDensity = tuning.maxForestDensity ?? 0.6;
  for (let i = 0; i < size; i++) {
    const tile = grid.tiles[i];
    if (tile.terrain === 'water') {
      continue; // no trees on water
    }
    // Draw even in the clearing, so the forest outside it is the same as
    // without one.
    if (rng.nextFloat() < tile.forestDensity * maxDensity && !cleared(grid, i)) {
      stages[i] = stageForAge(tile.forestAge);
    }
  }
  return stages;
}

function stageForAge(age: number): number {
  if (age > 0.8) return 5; // ancient
  if (age > 0.6) return 4; // old
  if (age > 0.4) return 3; // mature
  if (age > 0.2) return 2; // young
  if (age > 0.05) return 1; // sapling
  return 0; // seedling
}

/** One day of tree dynamics: growth, old-age/winter/competition death, then seeding. */
export function updateTrees(
  grid: TreeGrid,
  stages: Int8Array,
  rng: Xoshiro128StarStar,
  inGrowingSeason: boolean,
  winter: boolean,
): TreeDayResult {
  const growChance = tuning.growChancePerDay ?? 0.02;
  const seedChance = tuning.seedChancePerMatureTreePerDay ?? 0.001;
  const seedDistance = tuning.seedMaxDistance ?? 2;
  const competeChance = tuning.competeDeathChance ?? 0.0005;
  const oldAgeChance = tuning.oldAgeDeathChance ?? 0.0002;
  const winterChance = tuning.winterDeathChance ?? 0.0001;
  const maxDensity = tuning.maxForestDensity ?? 0.6;
  const crowding = tuning.crowdingNeighbours ?? 4;
  const { width, height, tiles } = grid;
  const size = tiles.length;
  const result: TreeDayResult = { births: 0, deaths: 0 };

  // Pass 1: growth and death.
  for (let i = 0; i < size; i++) {
    const stage = stages[i];
    if (stage === TREE_NONE) {
      continue;
    }
    if (winter) {
      if (rng.nextFloat() < winterChance) {
        stages[i] = TREE_NONE;
        result.deaths += 1;
        continue;
      }
    } else if (inGrowingSeason && rng.nextFloat() < growChance) {
      if (stage < TREE_STAGE_COUNT - 1) {
        stages[i] = stage + 1;
      }
    }
    // Old age: risk rises for old and ancient trees.
    if (stage >= 4 && rng.nextFloat() < oldAgeChance * (stage - 3)) {
      stages[i] = TREE_NONE;
      result.deaths += 1;
      continue;
    }
    // Competition: crowded neighbourhoods thin the forest.
    if (rng.nextFloat() < competeChance) {
      if (countTreesNearby(grid, stages, i, seedDistance) > crowding) {
        stages[i] = TREE_NONE;
        result.deaths += 1;
        continue;
      }
    }
  }

  // Pass 2: seeding - mature trees drop seedlings on empty nearby tiles.
  for (let i = 0; i < size; i++) {
    const stage = stages[i];
    if (stage < 3 || stage > 5) {
      continue; // only mature, old, ancient seed
    }
    if (rng.nextFloat() > seedChance) {
      continue;
    }
    const tx = i % width;
    const ty = Math.floor(i / width);
    for (let attempt = 0; attempt < 3; attempt++) {
      const nx = tx + rng.nextInt(-seedDistance, seedDistance);
      const ny = ty + rng.nextInt(-seedDistance, seedDistance);
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
        continue;
      }
      const ni = ny * width + nx;
      if (stages[ni] !== TREE_NONE) {
        continue;
      }
      const tile = tiles[ni];
      if (tile.terrain === 'water') {
        continue;
      }
      if (rng.nextFloat() > tile.forestDensity * maxDensity) {
        continue;
      }
      // A seed landing in the clearing is spent, as if it had rooted: the
      // draws stay those of a forest without a clearing.
      if (cleared(grid, ni)) break;
      stages[ni] = 0; // seedling
      result.births += 1;
      break;
    }
  }
  return result;
}

/** Count trees (any stage) within Chebyshev distance of a tile. */
function countTreesNearby(grid: TreeGrid, stages: Int8Array, centerIdx: number, distance: number): number {
  const { width, height } = grid;
  const cx = centerIdx % width;
  const cy = Math.floor(centerIdx / width);
  let count = 0;
  for (let dy = -distance; dy <= distance; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) {
      continue;
    }
    const base = ny * width;
    for (let dx = -distance; dx <= distance; dx++) {
      const nx = cx + dx;
      if (nx >= 0 && nx < width && stages[base + nx] !== TREE_NONE) {
        count += 1;
      }
    }
  }
  return count;
}

/** Tree totals by stage. */
export function countTrees(stages: Int8Array): { treesTotal: number; treesByStage: number[] } {
  let treesTotal = 0;
  const treesByStage = new Array<number>(TREE_STAGE_COUNT).fill(0);
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    if (stage !== TREE_NONE) {
      treesTotal += 1;
      treesByStage[stage] += 1;
    }
  }
  return { treesTotal, treesByStage };
}

/** Validate a serialised tree layer; throws without side effects on bad input. */
export function parseTreeStage(value: unknown, tileCount: number): Int8Array {
  if (!Array.isArray(value)) {
    throw new TypeError('ecology.setState: treeStage must be an array');
  }
  if (value.length !== tileCount) {
    throw new RangeError(
      `ecology.setState: treeStage must have exactly one entry per world tile (${tileCount}), got ${value.length}`,
    );
  }
  const stages = new Int8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    const v: unknown = value[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.floor(v) !== v) {
      throw new RangeError(`ecology.setState: treeStage[${i}] must be an integer`);
    }
    if (v < -1 || v > TREE_STAGE_COUNT - 1) {
      throw new RangeError(
        `ecology.setState: treeStage[${i}] must be in [-1, ${TREE_STAGE_COUNT - 1}], got ${v}`,
      );
    }
    stages[i] = v;
  }
  return stages;
}
