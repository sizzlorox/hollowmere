/**
 * Pathfinding and movement for Hollowmere.
 *
 * - HPA* (hierarchical A*) on the tile grid: clusters of tiles are abstracted
 *   into a cluster graph; a route is found cluster-by-cluster, then refined
 *   tile-by-tile through portal tiles on cluster boundaries.
 * - Paths are cached and invalidated when terrain or buildings change.
 * - Flow fields (Dijkstra from a destination) for common destinations such as
 *   storehouses and wells; following the gradient reaches the destination from
 *   every reachable tile.
 * - An interruptible A* session spreads node expansions across ticks with a
 *   per-tick budget, so pathfinding never monopolises a tick.
 * - Movement cost by terrain (roads fast, forest/snow slow, river impassable),
 *   plus carrying weight, age and health; light local avoidance so villagers
 *   do not stack on one tile.
 *
 * Deterministic: no Math.random, no Date.now, no iteration-order dependence.
 * All tuning lives in data/tuning.ts (section `pathfinding`).
 */

import simData from '../../data/tuning.js';
import type { SimPathfinding } from '../../data/sim.d';
import { remember } from './remember.js';

/** A walkable tile coordinate. */
export type Pt = [number, number];

/** The cost of entering one tile. */
export interface TerrainCost {
  walkable: boolean;
  cost: number;
}

/** Result of a path search. */
export interface PathResult {
  found: boolean;
  path: Pt[];
  cost: number;
}

/** Tuning for pathfinding and movement, loaded from data/tuning.ts. */
const tuning = simData.pathfinding as unknown as SimPathfinding;

/** Default terrain movement cost by terrain type (multiplier on base speed). */
export const TERRAIN_COST: Record<string, number> = {
  grass: 1.0,
  dirt: 0.75, // roads / cleared ground: fast
  forest: 2.5, // forest and snow: slow
  snow: 2.5,
  water: 0, // river: impassable without bridge or ford
  ...(typeof tuning.terrainCost === 'object' && tuning.terrainCost !== null
    ? (tuning.terrainCost as Record<string, number>)
    : {}),
};

/** Age at which villagers are fully able-bodied; older walkers slow down. */
const WORKING_AGE_YEARS = 35;
/** Health factor at full health, used to normalise the movement multiplier. */
const FULL_HEALTH_FACTOR = 1.5;

/** Direction offsets for 4-neighbour (Manhattan) movement. */
const DIRS_X = [1, -1, 0, 0];
const DIRS_Y = [0, 0, 1, -1];

/** ------------------------------------------------------------------ */
/** Cost grid: mutable per-tile walkability + cost.                    */
/** ------------------------------------------------------------------ */

/**
 * A rectangular grid of tile movement costs. Tiles are addressed by (x, y).
 * The cost function is evaluated once at construction; setTile() overrides
 * individual tiles to model terrain or building changes.
 */
export class CostGrid {
  readonly width: number;
  readonly height: number;
  private readonly walkable: Uint8Array;
  private readonly costs: Float32Array;
  /** minCost() as last worked out; null after a tile changed. */
  private lowestCost: number | null = null;
  private changes = 0;

  /** Goes up with every setTile: equal values mean the same grid. */
  get revision(): number {
    return this.changes;
  }

  constructor(width: number, height: number, costFn: (x: number, y: number) => TerrainCost) {
    if (!Number.isInteger(width) || width <= 0) {
      throw new RangeError(`CostGrid: width must be a positive integer, got ${width}`);
    }
    if (!Number.isInteger(height) || height <= 0) {
      throw new RangeError(`CostGrid: height must be a positive integer, got ${height}`);
    }
    this.width = width;
    this.height = height;
    const size = width * height;
    this.walkable = new Uint8Array(size);
    this.costs = new Float32Array(size);
    for (let y = 0; y < height; y++) {
      const base = y * width;
      for (let x = 0; x < width; x++) {
        const c = costFn(x, y);
        this.walkable[base + x] = c.walkable ? 1 : 0;
        this.costs[base + x] = Number.isFinite(c.cost) && c.cost > 0 ? c.cost : 0;
      }
    }
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  /** Cost of entering tile (x, y). Out of bounds is not walkable. */
  cost(x: number, y: number): TerrainCost {
    if (!this.inBounds(x, y)) return { walkable: false, cost: 0 };
    const i = this.idx(x, y);
    return {
      walkable: this.walkable[i] === 1 || (this.doors !== null && this.doors.has(i)),
      cost: this.costs[i],
    };
  }

  /** Whether tile (x, y) is walkable for everyone, open doors aside. */
  isWalkable(x: number, y: number): boolean {
    return this.inBounds(x, y) && this.walkable[this.idx(x, y)] === 1;
  }

  /** Tiles open for the one search `withOpen` runs. */
  private doors: ReadonlySet<number> | null = null;

  /** What `search` finds with `tiles` walkable too: the buildings its walker
   *  comes out of and goes into. The grid, and what is known of it by its
   *  `revision`, stay as they are. */
  withOpen<A>(tiles: readonly Pt[], search: (grid: CostGrid) => A): A {
    this.doors = tiles.length > 0 ? new Set(tiles.map(([x, y]) => this.idx(x, y))) : null;
    try {
      return search(this);
    } finally {
      this.doors = null;
    }
  }

  /** Override one tile (terrain or building change). Out of bounds is a no-op. */
  setTile(x: number, y: number, c: TerrainCost): void {
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    this.walkable[i] = c.walkable ? 1 : 0;
    this.costs[i] = Number.isFinite(c.cost) && c.cost > 0 ? c.cost : 0;
    this.lowestCost = null;
    this.changes++;
  }

  /** Minimum positive movement cost over all walkable tiles (for admissible
   *  heuristics). Kept until a tile changes: every path search asks for it. */
  minCost(): number {
    if (this.lowestCost !== null) return this.lowestCost;
    let m = Infinity;
    for (let i = 0; i < this.walkable.length; i++) {
      if (this.walkable[i] === 1 && this.costs[i] < m) m = this.costs[i];
    }
    this.lowestCost = m === Infinity ? 1 : m;
    return this.lowestCost;
  }
}

/** ------------------------------------------------------------------ */
/** Binary min-heap of A* open-set entries: [f, g, tie, idx].          */
/** ------------------------------------------------------------------ */

class Heap {
  private readonly a: number[] = [];
  private tie = 0;
  push(f: number, g: number, idx: number): void {
    this.a.push(f, g, this.tie++, idx);
    this.siftUp(this.a.length / 4 - 1);
  }
  private siftUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(i, p)) {
        this.swap(i, p);
        i = p;
      } else break;
    }
  }
  private siftDown(i: number): void {
    const a = this.a;
    const n = a.length / 4;
    while (true) {
      let best = i;
      const l = 2 * i + 1,
        r = 2 * i + 2;
      if (l < n && this.less(l, best)) best = l;
      if (r < n && this.less(r, best)) best = r;
      if (best === i) break;
      this.swap(i, best);
      i = best;
    }
  }
  private less(i: number, j: number): boolean {
    const fi = entryF(this.a, i),
      fj = entryF(this.a, j);
    if (fi !== fj) return fi < fj;
    const gi = entryG(this.a, i),
      gj = entryG(this.a, j);
    if (gi !== gj) return gi < gj;
    return entryTie(this.a, i) < entryTie(this.a, j);
  }
  private swap(i: number, j: number): void {
    const a = this.a;
    const stride = 4;
    for (let k = 0; k < stride; k++) {
      const t = a[i * stride + k];
      a[i * stride + k] = a[j * stride + k];
      a[j * stride + k] = t;
    }
  }
  pop(): { f: number; g: number; idx: number } | null {
    const a = this.a;
    if (a.length === 0) return null;
    const topF = entryF(a, 0);
    const topG = entryG(a, 0);
    const topIdx = entryIdx(a, 0);
    const last = a.length - 4;
    a[0] = a[last];
    a[1] = a[last + 1];
    a[2] = a[last + 2];
    a[3] = a[last + 3];
    a.length = last;
    if (a.length > 0) this.siftDown(0);
    return { f: topF, g: topG, idx: topIdx };
  }
  get size(): number {
    return this.a.length / 4;
  }
}

function entryF(a: number[], i: number): number {
  return a[i * 4];
}
function entryG(a: number[], i: number): number {
  return a[i * 4 + 1];
}
function entryTie(a: number[], i: number): number {
  return a[i * 4 + 2];
}
function entryIdx(a: number[], i: number): number {
  return a[i * 4 + 3];
}

/** ------------------------------------------------------------------ */
/** Interruptible A* session (spread across ticks).                    */
/** ------------------------------------------------------------------ */

/** One search's marks on every tile of the map. */
class SearchMarks {
  readonly g: Float64Array;
  readonly closed: Uint8Array;
  readonly cameFrom: Int32Array;
  /** Tiles marked since the last clear. */
  readonly touched: number[] = [];

  constructor(size: number) {
    this.g = new Float64Array(size).fill(Infinity);
    this.closed = new Uint8Array(size);
    this.cameFrom = new Int32Array(size).fill(-1);
  }

  /** Ready for another search, at the cost of the last one's tiles. */
  clear(): void {
    for (const i of this.touched) {
      this.g[i] = Infinity;
      this.closed[i] = 0;
      this.cameFrom[i] = -1;
    }
    this.touched.length = 0;
  }
}

/**
 * One interruptible A* search. step(budget) runs at most `budget` node
 * expansions and reports whether the search is done. Fields marked with `!`
 * are assigned in every constructor branch before step() can read them
 * (step() returns early when done is true).
 */
export class AstarSession {
  private readonly grid: CostGrid;
  private readonly fromIdx: number;
  private readonly toIdx: number;
  private readonly toX: number;
  private readonly toY: number;
  private readonly minCost!: number;
  private readonly g!: Float64Array;
  private readonly closed!: Uint8Array;
  private readonly cameFrom!: Int32Array;
  private readonly touched!: number[];
  private readonly open!: Heap;
  private done = false;
  private result: PathResult | null = null;

  /** `marks`: cleared marks of the grid's size to search on, instead of new ones. */
  constructor(grid: CostGrid, from: Pt, to: Pt, marks?: SearchMarks) {
    this.grid = grid;
    if (!grid.inBounds(from[0], from[1]) || !grid.inBounds(to[0], to[1])) {
      this.fromIdx = -1;
      this.toIdx = -1;
      this.toX = -1;
      this.toY = -1;
      this.minCost = 1;
      this.g = new Float64Array(0);
      this.closed = new Uint8Array(0);
      this.cameFrom = new Int32Array(0);
      this.open = new Heap();
      this.done = true;
      this.result = { found: false, path: [], cost: 0 };
      return;
    }
    this.fromIdx = grid.idx(from[0], from[1]);
    this.toIdx = grid.idx(to[0], to[1]);
    this.toX = to[0];
    this.toY = to[1];
    const c0 = grid.cost(from[0], from[1]);
    const c1 = grid.cost(to[0], to[1]);
    if (!c0.walkable || !c1.walkable) {
      this.done = true;
      this.result = { found: false, path: [], cost: 0 };
      return;
    }
    this.minCost = grid.minCost();
    const { g, closed, cameFrom, touched } = marks ?? new SearchMarks(grid.width * grid.height);
    this.g = g;
    this.closed = closed;
    this.cameFrom = cameFrom;
    this.touched = touched;
    this.open = new Heap();
    this.g[this.fromIdx] = 0;
    this.touched.push(this.fromIdx);
    const h0 = (Math.abs(from[0] - this.toX) + Math.abs(from[1] - this.toY)) * this.minCost;
    this.open.push(h0, 0, this.fromIdx);
  }

  /**
   * Run up to `budget` node expansions. Returns {expanded, done, result?}.
   * result is present only when done.
   */
  step(budget: number): { expanded: number; done: boolean; result?: PathResult | null } {
    if (this.done) return { expanded: 0, done: true, result: this.result };
    if (budget < 0) budget = 0;
    let expanded = 0;
    while (this.open.size > 0 && expanded < budget) {
      const cur = this.open.pop()!;
      const u = cur.idx;
      expanded++;
      if (this.closed[u]) continue;
      this.closed[u] = 1;
      if (u === this.toIdx) {
        this.done = true;
        this.result = this.buildPath();
        return { expanded, done: true, result: this.result };
      }
      const ux = u % this.grid.width;
      const uy = (u - ux) / this.grid.width;
      const gu = this.g[u];
      for (let d = 0; d < 4; d++) {
        const vx = ux + DIRS_X[d];
        const vy = uy + DIRS_Y[d];
        if (!this.grid.inBounds(vx, vy)) continue;
        const vc = this.grid.cost(vx, vy);
        if (!vc.walkable) continue;
        const v = this.grid.idx(vx, vy);
        if (this.closed[v]) continue;
        const ng = gu + vc.cost;
        if (ng < this.g[v]) {
          if (this.g[v] === Infinity) this.touched.push(v);
          this.g[v] = ng;
          this.cameFrom[v] = u;
          const h = (Math.abs(vx - this.toX) + Math.abs(vy - this.toY)) * this.minCost;
          this.open.push(ng + h, ng, v);
        }
      }
    }
    if (this.open.size === 0) {
      this.done = true;
      this.result = { found: false, path: [], cost: 0 };
      return { expanded, done: true, result: this.result };
    }
    return { expanded, done: false };
  }

  private buildPath(): PathResult {
    const path: Pt[] = [];
    let cur = this.toIdx;
    while (cur !== -1) {
      const cx = cur % this.grid.width;
      const cy = (cur - cx) / this.grid.width;
      path.push([cx, cy]);
      cur = this.cameFrom[cur];
    }
    path.reverse();
    return { found: true, path, cost: this.g[this.toIdx] };
  }

  get pending(): boolean {
    return !this.done;
  }

  /** Whether the session has finished (success or failure). */
  isDone(): boolean {
    return this.done;
  }

  /** The final result, only meaningful once isDone() is true. */
  getResult(): PathResult | null {
    return this.result;
  }
}

/** The marks syncAst searches on. A search that runs to its end shares them with
 *  no other, and marking a whole map afresh cost more than a short walk. */
let sharedMarks = new SearchMarks(0);

/** Synchronously run A* to completion (convenience wrapper). */
export function syncAst(grid: CostGrid, from: Pt, to: Pt): PathResult {
  const size = grid.width * grid.height;
  if (sharedMarks.g.length === size) sharedMarks.clear();
  else sharedMarks = new SearchMarks(size);
  const session = new AstarSession(grid, from, to, sharedMarks);
  while (!session.isDone()) {
    session.step(1000);
  }
  return session.getResult() ?? { found: false, path: [], cost: 0 };
}

/** ------------------------------------------------------------------ */
/** HPA* (hierarchical A*).                                            */
/** ------------------------------------------------------------------ */

/** Portal pair across a cluster boundary: a tile in cluster A adjacent to one in B. */
interface Portal {
  pIdx: number; // tile in cluster A
  qIdx: number; // adjacent tile in cluster B
}

/** Which clusters touch, and the tile pairs that join them. */
interface PortalGraph {
  readonly adj: Map<number, { to: number; weight: number }[]>;
  readonly portals: Map<string, Portal[]>;
}

export class HpaIndex {
  readonly width: number;
  readonly height: number;
  readonly clusterSize: number;
  private readonly numClustersX: number;
  private readonly numClustersY: number;
  private readonly clusters: { cx0: number; cy0: number; cx1: number; cy1: number }[];

  constructor(width: number, height: number, clusterSize: number, _grid?: CostGrid) {
    if (!Number.isInteger(clusterSize) || clusterSize <= 0) {
      throw new RangeError(`HpaIndex: clusterSize must be a positive integer, got ${clusterSize}`);
    }
    this.width = width;
    this.height = height;
    this.clusterSize = clusterSize;
    this.numClustersX = Math.ceil(width / clusterSize);
    this.numClustersY = Math.ceil(height / clusterSize);
    this.clusters = [];
    for (let cy = 0; cy < this.numClustersY; cy++) {
      const cy0 = cy * clusterSize;
      const cy1 = Math.min(cy0 + clusterSize - 1, height - 1);
      for (let cx = 0; cx < this.numClustersX; cx++) {
        const cx0 = cx * clusterSize;
        const cx1 = Math.min(cx0 + clusterSize - 1, width - 1);
        this.clusters.push({ cx0, cy0, cx1, cy1 });
      }
    }
  }

  clusterId(x: number, y: number): number {
    return Math.floor(y / this.clusterSize) * this.numClustersX + Math.floor(x / this.clusterSize);
  }

  /** The portal graph of `grid` at `grid.revision`. */
  private readonly portalGraph = remember((grid: CostGrid, _revision: number) => this.buildPortals(grid));

  /** Build cluster adjacency + portal pairs from the current grid walkability. */
  private buildPortals(grid: CostGrid): PortalGraph {
    const adj = new Map<number, { to: number; weight: number }[]>();
    const portals = new Map<string, Portal[]>();
    for (let cy = 0; cy < this.numClustersY; cy++) {
      for (let cx = 0; cx < this.numClustersX; cx++) {
        const a = cy * this.numClustersX + cx;
        const c = this.clusters[a];
        const seenTo = new Set<number>();
        const portalsAB = new Map<number, Portal[]>();
        for (let y = c.cy0; y <= c.cy1; y++) {
          for (let x = c.cx0; x <= c.cx1; x++) {
            if (!grid.isWalkable(x, y)) continue;
            const pIdx = grid.idx(x, y);
            for (let d = 0; d < 4; d++) {
              const nx = x + DIRS_X[d];
              const ny = y + DIRS_Y[d];
              if (!grid.isWalkable(nx, ny)) continue;
              const nc = grid.cost(nx, ny);
              const b = this.clusterId(nx, ny);
              if (b === a) continue;
              const qIdx = grid.idx(nx, ny);
              const portal: Portal = { pIdx, qIdx };
              let list = portalsAB.get(b);
              if (!list) {
                list = [];
                portalsAB.set(b, list);
              }
              list.push(portal);
              if (!seenTo.has(b)) {
                seenTo.add(b);
                const entry = adj.get(a);
                if (entry) entry.push({ to: b, weight: nc.cost });
                else adj.set(a, [{ to: b, weight: nc.cost }]);
              }
            }
          }
        }
        for (const [b, list] of portalsAB) {
          portals.set(`${a}:${b}`, list);
        }
      }
    }
    return { adj, portals };
  }

  /** A* over the cluster graph. Returns ordered cluster ids or null. */
  private clusterGraphAStar(
    adj: Map<number, { to: number; weight: number }[]>,
    start: number,
    goal: number,
  ): number[] | null {
    if (start === goal) return [start];
    const g = new Map<number, number>();
    g.set(start, 0);
    const cameFrom = new Map<number, number>();
    const closed = new Set<number>();
    const open = new Heap();
    const h0 = this.clusterHeuristic(start, goal);
    open.push(h0, 0, start);
    while (open.size > 0) {
      const cur = open.pop()!;
      const u = cur.idx;
      if (closed.has(u)) continue;
      closed.add(u);
      if (u === goal) break;
      const edges = adj.get(u);
      if (!edges) continue;
      const gu = g.get(u) ?? Infinity;
      for (const e of edges) {
        if (closed.has(e.to)) continue;
        const ng = gu + e.weight;
        const og = g.get(e.to);
        if (og === undefined || ng < og) {
          g.set(e.to, ng);
          cameFrom.set(e.to, u);
          const h = this.clusterHeuristic(e.to, goal);
          open.push(ng + h, ng, e.to);
        }
      }
    }
    if (!cameFrom.has(goal)) return null;
    const path: number[] = [];
    let cur: number | undefined = goal;
    while (cur !== undefined) {
      path.push(cur);
      cur = cameFrom.get(cur);
    }
    path.reverse();
    return path;
  }

  private clusterHeuristic(a: number, b: number): number {
    const ca = this.clusters[a];
    const cb = this.clusters[b];
    const ax = (ca.cx0 + ca.cx1) / 2;
    const ay = (ca.cy0 + ca.cy1) / 2;
    const bx = (cb.cx0 + cb.cx1) / 2;
    const by = (cb.cy0 + cb.cy1) / 2;
    return Math.abs(ax - bx) + Math.abs(ay - by);
  }

  /**
   * Find a path from `from` to `to`. Returns {found, path, cost} or null when
   * either endpoint is invalid or the goal is unreachable.
   */
  findPath(grid: CostGrid, from: Pt, to: Pt): PathResult | null {
    if (!grid.inBounds(from[0], from[1]) || !grid.inBounds(to[0], to[1])) return null;
    const cf = grid.cost(from[0], from[1]);
    const ct = grid.cost(to[0], to[1]);
    if (!cf.walkable || !ct.walkable) return null;
    if (from[0] === to[0] && from[1] === to[1]) {
      return { found: true, path: [from], cost: 0 };
    }

    const start = this.clusterId(from[0], from[1]);
    const goal = this.clusterId(to[0], to[1]);

    if (start === goal) {
      const flat = syncAst(grid, from, to);
      return flat.found ? { found: true, path: flat.path, cost: flat.cost } : null;
    }

    const { adj, portals } = this.portalGraph(grid, grid.revision);
    const sequence = this.clusterGraphAStar(adj, start, goal);
    if (!sequence) return null;

    const result = this.refine(grid, sequence, portals, from, to);
    if (result) return result;

    // Fallback: flat A* over the whole grid (always correct).
    const flat = syncAst(grid, from, to);
    return flat.found ? { found: true, path: flat.path, cost: flat.cost } : null;
  }

  private refine(
    grid: CostGrid,
    sequence: number[],
    portals: Map<string, Portal[]>,
    from: Pt,
    to: Pt,
  ): PathResult | null {
    const fullPath: Pt[] = [from];
    let totalCost = 0;
    let position: Pt = from;
    for (let i = 0; i < sequence.length - 1; i++) {
      const a = sequence[i];
      const b = sequence[i + 1];
      const list = portals.get(`${a}:${b}`);
      if (!list || list.length === 0) return null;
      // Choose the portal pair minimising distance from position to p plus
      // heuristic from q to the goal. Deterministic tie-break by portal index.
      let best: Portal | null = null;
      let bestScore = Infinity;
      for (const portal of list) {
        const px = portal.pIdx % grid.width;
        const py = (portal.pIdx - px) / grid.width;
        const qx = portal.qIdx % grid.width;
        const qy = (portal.qIdx - qx) / grid.width;
        const score =
          Math.abs(position[0] - px) +
          Math.abs(position[1] - py) +
          (Math.abs(qx - to[0]) + Math.abs(qy - to[1])) * 0.5 +
          (portal.pIdx + portal.qIdx) * 1e-9;
        if (score < bestScore) {
          bestScore = score;
          best = portal;
        }
      }
      if (!best) return null;
      const pX = best.pIdx % grid.width;
      const pY = (best.pIdx - pX) / grid.width;
      const segA = syncAst(grid, position, [pX, pY]);
      if (!segA.found) return null;
      for (let k = 1; k < segA.path.length; k++) fullPath.push(segA.path[k]);
      totalCost += segA.cost;
      const qX = best.qIdx % grid.width;
      const qY = (best.qIdx - qX) / grid.width;
      fullPath.push([qX, qY]);
      totalCost += grid.cost(qX, qY).cost;
      position = [qX, qY];
    }
    const segB = syncAst(grid, position, to);
    if (!segB.found) return null;
    for (let k = 1; k < segB.path.length; k++) fullPath.push(segB.path[k]);
    totalCost += segB.cost;

    // Validate the constructed path (endpoints, adjacency, walkable).
    if (fullPath[0][0] !== from[0] || fullPath[0][1] !== from[1]) return null;
    const last = fullPath[fullPath.length - 1];
    if (last[0] !== to[0] || last[1] !== to[1]) return null;
    for (let k = 1; k < fullPath.length; k++) {
      const [px, py] = fullPath[k - 1];
      const [cx, cy] = fullPath[k];
      if (Math.abs(px - cx) + Math.abs(py - cy) !== 1) return null;
      if (!grid.cost(cx, cy).walkable) return null;
    }
    return { found: true, path: fullPath, cost: totalCost };
  }
}

/** Each grid's index, so its portal graph outlives one search. */
const indexOf = remember((grid: CostGrid, clusterSize: number) => new HpaIndex(grid.width, grid.height, clusterSize));

/** Synchronous HPA* convenience wrapper. */
export function hpaFindPath(grid: CostGrid, from: Pt, to: Pt, opts?: { clusterSize?: number }): PathResult | null {
  return indexOf(grid, opts?.clusterSize ?? 8).findPath(grid, from, to);
}

/** ------------------------------------------------------------------ */
/** Path cache (invalidated on terrain/building change).               */
/** ------------------------------------------------------------------ */

/** Cached path entry. */
interface CacheEntry {
  from: Pt;
  to: Pt;
  result: PathResult;
}

/**
 * Memoises path searches. Invalidate individual tiles when terrain or
 * buildings change (any cached path touching that tile is dropped), or
 * invalidateAll() for world-scale changes.
 */
export class PathCache {
  private readonly findPath: (from: Pt, to: Pt) => PathResult | null;
  private readonly entries = new Map<string, CacheEntry>();

  constructor(findPath: (from: Pt, to: Pt) => PathResult | null) {
    this.findPath = findPath;
  }

  get(from: Pt, to: Pt): PathResult {
    const key = `${from[0]},${from[1]}:${to[0]},${to[1]}`;
    const hit = this.entries.get(key);
    if (hit) return hit.result;
    const result = this.findPath(from, to);
    const resolved = result ?? { found: false, path: [], cost: 0 };
    this.entries.set(key, { from, to, result: resolved });
    return resolved;
  }

  /** Drop every cached path that touches tile (x, y). */
  invalidateTile(x: number, y: number): void {
    for (const [entryKey, entry] of this.entries) {
      const touches = entry.result.path.some(([px, py]) => px === x && py === y);
      if (touches) this.entries.delete(entryKey);
    }
  }

  invalidateAll(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }
}

/**
 * A flow field: distance (in movement-cost) from every tile to a destination.
 * Following the gradient (stepping to the neighbour with the smallest
 * distance) reaches the destination from every reachable tile.
 *
 * Distances are fractional (terrain costs such as forest/snow are 2.5), so
 * the distance table must be floating point. A `Uint32Array` truncates
 * fractional distances, which makes the stale-entry check skip legitimate
 * expansions and wrongly marks reachable tiles unreachable.
 */

export class FlowField {
  readonly width: number;
  readonly height: number;
  private readonly destX: number;
  private readonly destY: number;
  private readonly dist: Float64Array;

  constructor(grid: CostGrid, destX: number, destY: number) {
    this.width = grid.width;
    this.height = grid.height;
    this.destX = destX;
    this.destY = destY;
    const size = grid.width * grid.height;
    this.dist = new Float64Array(size);
    for (let i = 0; i < size; i++) this.dist[i] = Infinity;
    if (!grid.inBounds(destX, destY) || !grid.cost(destX, destY).walkable) return;
    this.compute(grid);
  }

  private compute(grid: CostGrid): void {
    const destIdx = grid.idx(this.destX, this.destY);
    this.dist[destIdx] = 0;
    const heap = new Heap();
    heap.push(0, 0, destIdx);
    while (heap.size > 0) {
      const cur = heap.pop()!;
      const u = cur.idx;
      if (cur.f > this.dist[u]) continue; // stale entry
      const ux = u % grid.width;
      const uy = (u - ux) / grid.width;
      const du = this.dist[u];
      for (let d = 0; d < 4; d++) {
        const vx = ux + DIRS_X[d];
        const vy = uy + DIRS_Y[d];
        if (!grid.inBounds(vx, vy)) continue;
        const vc = grid.cost(vx, vy);
        if (!vc.walkable) continue;
        const v = grid.idx(vx, vy);
        const nd = du + vc.cost;
        if (nd < this.dist[v]) {
          this.dist[v] = nd;
          heap.push(nd, 0, v);
        }
      }
    }
  }

  /** True if (x, y) is walkable and reachable from the destination. */
  isReachable(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return this.dist[this.idx(x, y)] !== Infinity;
  }

  private inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  private idx(x: number, y: number): number {
    return y * this.width + x;
  }

  /**
   * The movement direction (dx, dy) from (x, y) that most reduces distance to
   * the destination, or null at the destination / unreachable tiles.
   */
  gradient(x: number, y: number): [number, number] | null {
    if (!this.inBounds(x, y)) return null;
    const i = this.idx(x, y);
    const d = this.dist[i];
    if (d === Infinity || d === 0) return null;
    let best: [number, number] | null = null;
    let bestDist = d;
    for (let k = 0; k < 4; k++) {
      const nx = x + DIRS_X[k];
      const ny = y + DIRS_Y[k];
      if (!this.inBounds(nx, ny)) continue;
      const nd = this.dist[this.idx(nx, ny)];
      if (nd !== Infinity && nd < bestDist) {
        bestDist = nd;
        best = [nx - x, ny - y];
      }
    }
    return best;
  }
}

/** ------------------------------------------------------------------ */
/** Budgeted pathfinder (spreads searches across ticks).               */
/** ------------------------------------------------------------------ */

/** One pending path request. */
interface PendingRequest {
  id: string;
  from: Pt;
  to: Pt;
  session: AstarSession;
  done: boolean;
  result: PathResult | null;
  invalidated: boolean;
}

export interface BudgetedPathfinderOptions {
  clusterSize?: number;
  budgetPerTick?: number;
}

/**
 * Manages many path searches, advancing each by a limited number of node
 * expansions per tick so pathfinding never monopolises a tick.
 */
export class BudgetedPathfinder {
  private readonly grid: CostGrid;
  private readonly requests = new Map<string, PendingRequest>();

  constructor(grid: CostGrid) {
    this.grid = grid;
  }

  /** Register (or replace) a path request. */
  request(id: string, from: Pt, to: Pt): void {
    this.requests.set(id, {
      id,
      from,
      to,
      session: new AstarSession(this.grid, from, to),
      done: false,
      result: null,
      invalidated: false,
    });
  }

  /** Abort pending requests when terrain changes (they are re-planned next request). */
  invalidateTile(_x: number, _y: number): void {
    for (const req of this.requests.values()) {
      if (!req.done && !req.invalidated) req.invalidated = true;
    }
  }

  /** Number of requests not yet completed. */
  pending(): number {
    let n = 0;
    for (const req of this.requests.values()) if (!req.done) n++;
    return n;
  }

  /**
   * Advance pending searches by at most `budget` node expansions in total.
   * Returns results for searches that completed this tick.
   */
  tick(budget: number): { id: string; result: PathResult }[] {
    if (budget < 0) budget = 0;
    const completed: { id: string; result: PathResult }[] = [];
    const pending: PendingRequest[] = [];
    for (const req of this.requests.values()) {
      if (!req.done && !req.invalidated) pending.push(req);
    }
    if (pending.length === 0) return completed;
    const perSession = Math.max(1, Math.floor(budget / pending.length));
    for (const req of pending) {
      if (req.done) continue;
      const step = req.session.step(perSession);
      if (step.done && step.result) {
        req.done = true;
        req.result = step.result;
        completed.push({ id: req.id, result: step.result });
      }
    }
    return completed;
  }
}

/** ------------------------------------------------------------------ */
/** Movement costs and local avoidance.                                */
/** ------------------------------------------------------------------ */

/** Movement context for one villager. */
export interface MovementCtx {
  carryWeightKg: number;
  ageYears: number;
  health: number; // 0..1
  weightLimitKg: number;
}

/** Slowdown from carried weight: 1 unladen, falling toward 0 at the limit. */
export function loadFactor(carryWeightKg: number, weightLimitKg: number): number {
  if (weightLimitKg <= 0) return 0;
  const ratio = Math.max(0, Math.min(carryWeightKg, weightLimitKg)) / weightLimitKg;
  const k = 0.6; // carried-weight penalty coefficient
  return 1 / (1 + k * ratio);
}

/** Age slowdown: 1 up to working age, rising linearly after. */
export function ageFactor(ageYears: number): number {
  return 1 + 0.01 * Math.max(0, ageYears - WORKING_AGE_YEARS);
}

/** Health factor (raw, 0.5 at death to 1.5 at full health). */
export function healthFactor(health: number): number {
  return 0.5 + Math.max(0, Math.min(1, health));
}

/** Walking speed for one tile step. 0 for impassable tiles. */
export function movementSpeed(baseSpeed: number, costInfo: TerrainCost, ctx: MovementCtx): number {
  if (!costInfo.walkable) return 0;
  if (!costInfo.cost || costInfo.cost <= 0) return 0;
  let s = baseSpeed / costInfo.cost;
  s *= loadFactor(ctx.carryWeightKg, ctx.weightLimitKg);
  s *= healthFactor(ctx.health) / FULL_HEALTH_FACTOR; // normalise: full health = 1.0
  s /= ageFactor(ctx.ageYears);
  return Math.max(0, s);
}

/** Light local avoidance: prefer the intended tile, else a free alternative. */
export function localAvoidance(intended: Pt, occupied: Set<string>, alternatives: Pt[]): Pt | null {
  const intendedKey = `${intended[0]},${intended[1]}`;
  if (!occupied.has(intendedKey)) return [intended[0], intended[1]];
  for (const alt of alternatives) {
    if (!occupied.has(`${alt[0]},${alt[1]}`)) return [alt[0], alt[1]];
  }
  return null; // every option occupied: wait rather than stack
}
