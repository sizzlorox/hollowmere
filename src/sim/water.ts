/**
 * Where a town's water is (BRIEF "Thirst: water from a well or river"): the
 * tiles villagers stand on to drink, round each standing well and along every
 * river and lake shore, and which of them is nearest to each tile of the map.
 *
 * Worked out in one flood over the whole map whenever a building comes or
 * goes, so a thirsty villager looks its way up instead of searching for it.
 * Pure in the map and the buildings: nothing here is saved.
 */
import type { Entity } from './ecs.js';
import { ringRound } from './footprint-ring.js';
import type { CostGrid, Pt } from './pathfind.js';
import { tileKey } from './position.js';

/** Steps along the bank, or round the well, that drinkers spread over. */
const SPREAD_STEPS = 4;
const STEPS: readonly Pt[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export interface WellSite {
  readonly entity: Entity;
  readonly origin: Pt;
  readonly footprint: readonly { dx: number; dy: number }[];
}

/** Land tiles of a map that touch water, as tile indices. */
export function shoreTiles(grid: CostGrid, isWater: (x: number, y: number) => boolean): number[] {
  const out: number[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (!isWater(x, y) && STEPS.some(([dx, dy]) => isWater(x + dx, y + dy))) out.push(grid.idx(x, y));
    }
  }
  return out;
}

export class WaterMap {
  /** 1 on every tile someone can drink on. */
  private readonly drinkable: Uint8Array;
  /** The nearest drinkable tile to each tile (-1: none can be walked to), and the walk there. */
  private readonly source: Int32Array;
  private readonly steps: Uint16Array;
  /** The drinkable tiles near each source, so a crowd spreads out. */
  private readonly spread = new Map<number, Pt[]>();

  /** `blocked` (tileKey): tiles under buildings, where nobody stands to drink. */
  constructor(
    private readonly grid: CostGrid,
    shore: readonly number[],
    wells: readonly WellSite[],
    blocked: ReadonlySet<number>,
  ) {
    const { width, height } = grid;
    const size = width * height;
    const drinkable = (this.drinkable = new Uint8Array(size));
    const source = (this.source = new Int32Array(size).fill(-1));
    const steps = (this.steps = new Uint16Array(size));
    const queue = new Int32Array(size);
    let tail = 0;
    const add = (x: number, y: number): void => {
      if (!grid.inBounds(x, y) || !grid.cost(x, y).walkable || blocked.has(tileKey(x, y))) return;
      const i = grid.idx(x, y);
      if (source[i] !== -1) return;
      drinkable[i] = 1;
      source[i] = i;
      queue[tail++] = i;
    };
    // Wells first: at the same distance the well wins over the bank.
    for (const w of wells) for (const [x, y] of ringRound(w.origin, w.footprint)) add(x, y);
    for (const i of shore) add(i % width, Math.floor(i / width));
    // The flood visits every tile of the map: plain loops, no closures.
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const x = i % width;
      const y = (i - x) / width;
      for (let d = 0; d < 4; d++) {
        const nx = x + STEPS[d][0];
        const ny = y + STEPS[d][1];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (source[next] !== -1 || !grid.cost(nx, ny).walkable) continue;
        source[next] = source[i];
        steps[next] = steps[i] + 1;
        queue[tail++] = next;
      }
    }
  }

  /** True when someone standing on (x, y) can drink. */
  isDrinkable(x: number, y: number): boolean {
    return this.grid.inBounds(x, y) && this.drinkable[this.grid.idx(x, y)] === 1;
  }

  /** Steps from (x, y) to the nearest water, or null when none can be walked to. */
  distance(x: number, y: number): number | null {
    if (!this.grid.inBounds(x, y)) return null;
    const i = this.grid.idx(x, y);
    return this.source[i] === -1 ? null : this.steps[i];
  }

  /** Where villager `id` at (x, y) goes to drink: a tile at the nearest
   *  water, its own among those there so a crowd does not queue for one. */
  placeFor(x: number, y: number, id: number): Pt | null {
    if (this.distance(x, y) === null) return null;
    if (this.isDrinkable(x, y)) return [x, y];
    const near = this.near(this.source[this.grid.idx(x, y)]);
    const [px, py] = near[id % near.length];
    return [px, py];
  }

  /** Drinkable tiles within SPREAD_STEPS of `from`, itself first. */
  private near(from: number): Pt[] {
    const known = this.spread.get(from);
    if (known) return known;
    const out: Pt[] = [];
    const walked = new Map([[from, 0]]);
    // A Map visits keys added while it is walked, in order: a queue.
    for (const [i, steps] of walked) {
      if (this.drinkable[i] === 1) out.push([i % this.grid.width, Math.floor(i / this.grid.width)]);
      if (steps === SPREAD_STEPS) continue;
      this.eachStep(i, (next) => {
        if (!walked.has(next)) walked.set(next, steps + 1);
      });
    }
    this.spread.set(from, out);
    return out;
  }

  /** Every walkable tile one step from tile `i`. */
  private eachStep(i: number, visit: (next: number) => void): void {
    const x = i % this.grid.width;
    const y = (i - x) / this.grid.width;
    for (const [dx, dy] of STEPS) {
      if (this.grid.inBounds(x + dx, y + dy) && this.grid.cost(x + dx, y + dy).walkable)
        visit(this.grid.idx(x + dx, y + dy));
    }
  }
}
