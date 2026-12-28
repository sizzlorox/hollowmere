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
 *  never take a seedling: the founders cleared the ground for the camp and
 *  the first buildings (camp.ts CAMP_CLEARANCE plus the first sites). Small
 *  enough that the opening view (zoom 2 on the camp reaches 7-11 tiles out)
 *  shows the treeline beyond it. */
export const CAMP_TREE_CLEARING_RADIUS = 6;
/** Out to this distance the forest is thinned to groves: clumps of trees
 *  with saplings at their rims and open grass between, where the town grows
 *  in its first years (seed 42 reaches about 15 tiles out by Y2). Building
 *  sites, fields and roads fell the trees on their own ground
 *  (clearTreeGround). Beyond it the wild forest stands as worldgen made it. */
export const CAMP_TREELINE_EDGE = 16;

/** Grove lattice: one candidate grove per GROVE_SPACING-tile cell. */
const GROVE_SPACING = 5;
/** Share of lattice cells that hold a grove. */
const GROVE_CHANCE = 0.6;
/** Grove radius range (tiles). */
const GROVE_RADIUS_MIN = 1.5;
const GROVE_RADIUS_MAX = 2.6;
/** The outer ring of a grove this deep is rim: saplings, the bushy edge. */
const GROVE_RIM = 1;
/** Chance a grove tile holds a tree, before forest density. */
const GROVE_FILL = 0.65;

/** Ground around the founding site: bare within `radius`, groves only out to
 *  `edge` (no band when `edge` is absent or not beyond `radius`). `seed`
 *  places the groves, so each world rings its camp differently. */
export interface TreeClearing {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly edge?: number;
  readonly seed?: number;
}

/** Grid the tree layer lives on. */
export interface TreeGrid {
  readonly tiles: ReadonlyArray<Tile>;
  readonly width: number;
  readonly height: number;
  /** Ground kept free of trees (the founding site); none when absent. */
  readonly clearing?: TreeClearing;
  /** Per tile, 1 where the town has taken the ground (building sites,
   *  fields, roads): no tree stands or takes root there. */
  readonly taken?: Uint8Array;
}

/** The founding site's clearing around the camp fire: bare to
 *  CAMP_TREE_CLEARING_RADIUS, groves out to CAMP_TREELINE_EDGE. */
export function campClearing(world: World): TreeClearing {
  const { x, y } = campOrigin(world);
  return { x, y, radius: CAMP_TREE_CLEARING_RADIUS, edge: CAMP_TREELINE_EDGE, seed: world.seed };
}

/** Uniform [0, 1) from integers (a stateless hash: the groves draw nothing
 *  from the ecology PRNG, so the forest beyond is unchanged). */
function hash01(seed: number, a: number, b: number, salt: number): number {
  let h =
    Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^
    Math.imul(a, 0x27d4eb2f) ^
    Math.imul(b, 0x165667b1) ^
    Math.imul(salt, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Which part of a treeline grove tile (x, y) lies in: 'core', 'rim', or
 *  null between groves. Groves sit on a jittered lattice, so they are
 *  clumps spread all round the ring. Ignores the band limits. */
function groveAt(c: TreeClearing, x: number, y: number): 'core' | 'rim' | null {
  const seed = c.seed ?? 0;
  const ci = Math.floor(x / GROVE_SPACING);
  const cj = Math.floor(y / GROVE_SPACING);
  let best: 'core' | 'rim' | null = null;
  for (let j = cj - 1; j <= cj + 1; j++) {
    for (let i = ci - 1; i <= ci + 1; i++) {
      if (hash01(seed, i, j, 0) >= GROVE_CHANCE) continue;
      const gx = (i + hash01(seed, i, j, 1)) * GROVE_SPACING;
      const gy = (j + hash01(seed, i, j, 2)) * GROVE_SPACING;
      const r = GROVE_RADIUS_MIN + (GROVE_RADIUS_MAX - GROVE_RADIUS_MIN) * hash01(seed, i, j, 3);
      const d = Math.hypot(x + 0.5 - gx, y + 0.5 - gy);
      if (d > r) continue;
      if (d <= r - GROVE_RIM) return 'core';
      best = 'rim';
    }
  }
  return best;
}

/** Whether tile (x, y) lies in one of the clearing's treeline groves (the
 *  band between its bare radius and its edge). */
export function inTreelineGrove(c: TreeClearing, x: number, y: number): boolean {
  const z = zoneOf(c, x, y);
  return z === 'core' || z === 'rim';
}

/** Where tile (x, y) lies relative to a clearing. */
type Zone = 'bare' | 'gap' | 'core' | 'rim' | 'wild';
function zoneOf(c: TreeClearing, x: number, y: number): Zone {
  const dx = x - c.x;
  const dy = y - c.y;
  const d2 = dx * dx + dy * dy;
  if (d2 <= c.radius * c.radius) return 'bare';
  const edge = c.edge ?? c.radius;
  if (d2 > edge * edge) return 'wild';
  return groveAt(c, x, y) ?? 'gap';
}

/** Where tile `i` of the grid lies: taken ground counts as bare. */
function zone(grid: TreeGrid, i: number): Zone {
  if (grid.taken && grid.taken[i]) return 'bare';
  const c = grid.clearing;
  if (!c) return 'wild';
  return zoneOf(c, i % grid.width, Math.floor(i / grid.width));
}

/** Every tile index marked taken, ascending. */
export function takenTiles(grid: Pick<TreeGrid, 'taken'>): number[] {
  const out: number[] = [];
  grid.taken?.forEach((t, i) => t && out.push(i));
  return out;
}

/** Fell every tree on `tiles` and mark them taken in `grid.taken`, so no
 *  seedling roots there again. Tiles off the grid are skipped. Returns how
 *  many trees were felled. */
export function clearTreeGround(grid: TreeGrid, stages: Int8Array, tiles: Iterable<{ x: number; y: number }>): number {
  let felled = 0;
  for (const { x, y } of tiles) {
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue;
    const i = y * grid.width + x;
    if (grid.taken) grid.taken[i] = 1;
    if (fellTree(stages, i)) felled += 1;
  }
  return felled;
}

/** Trees from this age stage on are mature: they seed, and loggers fell them. */
export const MATURE_STAGE = 3;

/** The standing forest as the town's loggers see it (Ecology is one). */
export interface Forest {
  /** Per-tile tree stage (TREE_NONE = no tree); live, read-only. */
  treeStages(): ArrayLike<number>;
  /** Goes up whenever a tree may have grown, sprouted or gone. */
  readonly revision: number;
  /** Fell the tree on tile (x, y); false when none stands there. */
  fellTree(x: number, y: number): boolean;
  /** Fell the trees on ground the town has taken and keep seedlings off it. */
  clearGround(tiles: Iterable<{ x: number; y: number }>): number;
}

/** Take the tree at tile `i` out of the forest; false when there is none. */
export function fellTree(stages: Int8Array, i: number): boolean {
  if (!(stages[i] > TREE_NONE)) return false;
  stages[i] = TREE_NONE;
  return true;
}

type Pt = [number, number];

/** Where a logger stands to a tree: the two sides in front of it on screen
 *  (2:1 iso, screen down is +x+y) first, so its crown does not hide them. */
const BESIDE: readonly Readonly<Pt>[] = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
];

/**
 * The mature tree nearest to `from` on foot, at most `reach` steps away, and
 * the tile beside it to chop from. `ground.walkable` is where feet can go
 * (trees do not bar the way, water does); `ground.free` rejects tiles taken by
 * others, for the tree and the stand alike. The stand is clear of trees, so a
 * dense wood is eaten into from its edge. Null when there is no such tree.
 */
export function nearestTree(
  forest: { readonly stages: ArrayLike<number>; readonly width: number; readonly height: number },
  from: Readonly<Pt>,
  reach: number,
  ground: { walkable(x: number, y: number): boolean; free(x: number, y: number): boolean },
): { tree: Pt; stand: Pt } | null {
  const { stages, width, height } = forest;
  const onFoot = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && ground.walkable(x, y);
  const seen = new Set<number>([from[1] * width + from[0]]);
  let ring: Pt[] = [[from[0], from[1]]];
  for (let steps = 0; steps <= reach && ring.length > 0; steps++) {
    const next: Pt[] = [];
    for (const [x, y] of ring) {
      if (stages[y * width + x] >= MATURE_STAGE && ground.free(x, y)) {
        for (const [dx, dy] of BESIDE) {
          const sx = x + dx;
          const sy = y + dy;
          if (onFoot(sx, sy) && stages[sy * width + sx] === TREE_NONE && ground.free(sx, sy))
            return { tree: [x, y], stand: [sx, sy] };
        }
      }
      for (const [dx, dy] of BESIDE) {
        const i = (y + dy) * width + x + dx;
        if (!onFoot(x + dx, y + dy) || seen.has(i)) continue;
        seen.add(i);
        next.push([x + dx, y + dy]);
      }
    }
    ring = next;
  }
  return null;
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
    // One draw per land tile wherever it lies, so the forest beyond the
    // clearing is the same as without one.
    const r = rng.nextFloat();
    const z = zone(grid, i);
    if (z === 'wild') {
      if (r < tile.forestDensity * maxDensity) stages[i] = stageForAge(tile.forestAge);
    } else if (z === 'core' || z === 'rim') {
      if (r < GROVE_FILL * Math.min(1, 0.4 + tile.forestDensity)) {
        stages[i] = z === 'rim' ? 1 : Math.max(2, stageForAge(tile.forestAge)); // saplings fringe the grove
      }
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
  /** The mature, old and ancient trees pass 1 leaves standing: only they seed. */
  const mature: number[] = [];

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
    if (stages[i] >= MATURE_STAGE) mature.push(i);
  }

  // Pass 2: seeding - mature trees drop seedlings on empty nearby tiles.
  for (const i of mature) {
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
      // A seed landing on bare ground or between groves is spent, as if it
      // had rooted: the draws stay those of a forest without a clearing.
      const z = zone(grid, ni);
      if (z === 'bare' || z === 'gap') break;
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
      throw new RangeError(`ecology.setState: treeStage[${i}] must be in [-1, ${TREE_STAGE_COUNT - 1}], got ${v}`);
    }
    stages[i] = v;
  }
  return stages;
}
