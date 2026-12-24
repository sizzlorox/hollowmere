/**
 * The trees of an ecology: their stage per tile, this year's births and
 * deaths, and every way one can go (its own day, the axe, a building's ground,
 * a disaster). The rules of growth are in ecology-trees.ts.
 */
import { clearTreeGround, fellTree, initTrees, updateTrees, type Forest, type TreeGrid } from './ecology-trees.js';
import type { Xoshiro128StarStar } from './rng.js';

export class TreeLayer implements Forest {
  /** Per tile: TREE_NONE = no tree, 0..5 = age stage. */
  private stages: Int8Array;
  /** This year's, until the ecology writes them to its yearly record. */
  births = 0;
  deaths = 0;
  /** Goes up whenever a tree may have grown, sprouted or gone, so a reader
   *  with a copy of treeStages() knows when to look again. */
  revision = 0;

  constructor(
    private readonly grid: TreeGrid,
    rng: Xoshiro128StarStar,
  ) {
    this.stages = initTrees(grid, rng);
  }

  /** The live array, to read only (Ecology.treeStages). */
  treeStages(): Int8Array {
    return this.stages;
  }

  /** One day of growth, death and seeding. */
  advanceDay(rng: Xoshiro128StarStar, inGrowingSeason: boolean, winter: boolean): void {
    const day = updateTrees(this.grid, this.stages, rng, inGrowingSeason, winter);
    this.births += day.births;
    this.deaths += day.deaths;
    this.revision += 1;
  }

  fellTree(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.grid.width || !fellTree(this.stages, y * this.grid.width + x)) return false;
    this.deaths += 1;
    this.revision += 1;
    return true;
  }

  /** Fell the trees on ground the town has taken and keep seedlings off it.
   *  Returns how many were felled. */
  clearGround(tiles: Iterable<{ x: number; y: number }>): number {
    const felled = clearTreeGround(this.grid, this.stages, tiles);
    this.deaths += felled;
    if (felled > 0) this.revision += 1;
    return felled;
  }

  /** Take over a save's trees, checked by the caller (parseTreeStage). */
  restore(stages: Int8Array, births: number, deaths: number): void {
    this.stages = stages;
    this.births = births;
    this.deaths = deaths;
    this.revision += 1;
  }
}
