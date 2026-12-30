import { describe, it, expect, afterEach } from 'vitest';
import simData from '../../data/tuning.js';
import {
  updateTrees,
  initTrees,
  campClearing,
  clearTreeGround,
  inTreelineGrove,
  TREE_NONE,
  CAMP_TREE_CLEARING_RADIUS,
  CAMP_TREELINE_EDGE,
} from '../../src/sim/ecology-trees.js';
import { init, tick } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';
import { townGround } from '../../src/sim/land.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Camera } from '../../src/renderer/camera.js';
import { TOWN_PAD, TOWN_MAX_ZOOM } from '../../src/renderer/town-frame.js';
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
    const tiles = Array.from(
      { length: width * width },
      () => ({ terrain: 'grass', forestDensity: 1, forestAge: 0.7 }) as Tile,
    );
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
    expect(campClearing(world)).toEqual({
      ...camp,
      radius: CAMP_TREE_CLEARING_RADIUS,
      edge: CAMP_TREELINE_EDGE,
      seed: 42,
    });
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
    expect(checked).toBeGreaterThan(80);
  });
});

describe('a treeline of groves rings the founding clearing', () => {
  type Clearing = { x: number; y: number; radius: number; edge: number; seed: number };
  const C: Clearing = { x: 30, y: 30, radius: 6, edge: 16, seed: 9 };
  /** A 61x61 all-forest grid with a bare radius of 6 and a treeline to 16. */
  function woods(clearing: Clearing = C): { tiles: Tile[]; width: number; height: number; clearing: Clearing } {
    const width = 61;
    const tiles = Array.from(
      { length: width * width },
      () => ({ terrain: 'grass', forestDensity: 1, forestAge: 0.7 }) as Tile,
    );
    return { tiles, width, height: width, clearing };
  }
  const dist = (i: number): number => Math.hypot((i % 61) - C.x, Math.floor(i / 61) - C.y);
  const inBand = (i: number): boolean => dist(i) > C.radius && dist(i) <= C.edge;

  it('keeps the bare radius empty, plants groves in the band, and leaves the forest beyond as it was', () => {
    const grid = woods();
    const stages = initTrees(grid, new Xoshiro128StarStar(7));
    const wild = initTrees({ tiles: grid.tiles, width: 61, height: 61 }, new Xoshiro128StarStar(7));
    let band = 0;
    let bandTrees = 0;
    let grove = 0;
    for (let i = 0; i < stages.length; i++) {
      if (dist(i) <= C.radius) expect(stages[i]).toBe(TREE_NONE);
      else if (dist(i) > C.edge) expect(stages[i]).toBe(wild[i]);
      else {
        band += 1;
        const x = i % 61;
        const y = Math.floor(i / 61);
        if (inTreelineGrove(C, x, y)) grove += 1;
        if (stages[i] !== TREE_NONE) {
          bandTrees += 1;
          // Groves only: no lone trees scattered over the band.
          expect(inTreelineGrove(C, x, y), `tree at ${x},${y} outside a grove`).toBe(true);
        }
      }
    }
    // Clumps, not a forest and not nothing: groves cover part of the band,
    // and stand thick enough to read as woods.
    expect(grove / band).toBeGreaterThan(0.15);
    expect(grove / band).toBeLessThan(0.5);
    expect(bandTrees).toBeGreaterThan(grove * 0.4);
    // Every quarter of the ring has groves, so any view of the camp sees some.
    for (const [sx, sy] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      let q = 0;
      for (let i = 0; i < stages.length; i++) {
        const dx = (i % 61) - C.x;
        const dy = Math.floor(i / 61) - C.y;
        if (inBand(i) && Math.sign(dx) === sx && Math.sign(dy) === sy && stages[i] !== TREE_NONE) q += 1;
      }
      expect(q, `quarter ${sx},${sy}`).toBeGreaterThanOrEqual(4);
    }
  });

  it('grows bushy saplings at the grove rims and older trees inside', () => {
    const stages = initTrees(woods(), new Xoshiro128StarStar(7));
    const bandStages = [...stages].filter((s, i) => inBand(i) && s !== TREE_NONE);
    expect(bandStages.filter((s) => s <= 1).length).toBeGreaterThanOrEqual(5);
    expect(bandStages.filter((s) => s >= 3).length).toBeGreaterThanOrEqual(5);
  });

  it('groves move with the seed: another world rings its camp differently', () => {
    const a = initTrees(woods(), new Xoshiro128StarStar(7));
    const b = initTrees(woods({ ...C, seed: 10 }), new Xoshiro128StarStar(7));
    let differ = 0;
    for (let i = 0; i < a.length; i++) if (inBand(i) && (a[i] === TREE_NONE) !== (b[i] === TREE_NONE)) differ += 1;
    expect(differ).toBeGreaterThan(20);
  });

  it('seeding fills groves but never the bare radius or the gaps between groves', () => {
    Object.assign(tree, { seedChancePerMatureTreePerDay: 1, growChancePerDay: 0.2 });
    const grid = woods();
    const stages = initTrees(grid, new Xoshiro128StarStar(3));
    const rng = new Xoshiro128StarStar(3);
    let births = 0;
    for (let day = 0; day < 200; day++) births += updateTrees(grid, stages, rng, true, false).births;
    expect(births).toBeGreaterThan(0);
    for (let i = 0; i < stages.length; i++) {
      if (stages[i] === TREE_NONE || dist(i) > C.edge) continue;
      expect(dist(i)).toBeGreaterThan(C.radius);
      expect(inTreelineGrove(C, i % 61, Math.floor(i / 61))).toBe(true);
    }
  });

  it('ground the town takes is felled and nothing takes root there again', () => {
    Object.assign(tree, { seedChancePerMatureTreePerDay: 1, growChancePerDay: 0.2 });
    const grid = woods();
    const stages = initTrees(grid, new Xoshiro128StarStar(3));
    const groveTiles: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < stages.length; i++)
      if (stages[i] !== TREE_NONE && inBand(i)) groveTiles.push({ x: i % 61, y: Math.floor(i / 61) });
    const taken = groveTiles.slice(0, 10);
    const taker = { ...grid, taken: new Uint8Array(stages.length) };
    expect(clearTreeGround(taker, stages, taken)).toBe(10);
    for (const t of taken) expect(stages[t.y * 61 + t.x]).toBe(TREE_NONE);
    const rng = new Xoshiro128StarStar(3);
    for (let day = 0; day < 200; day++) updateTrees(taker, stages, rng, true, false);
    for (const t of taken) expect(stages[t.y * 61 + t.x]).toBe(TREE_NONE);
    // Off the map or already bare: nothing to fell.
    expect(clearTreeGround(taker, stages, [{ x: -1, y: 0 }, { x: 61, y: 3 }, taken[0]])).toBe(0);
  });
});

describe('the default camera at Y1 M1 shows trees (seed 42)', () => {
  it('frames the camp the way the renderer does and finds a handful of trees in view', () => {
    init(42);
    while (Math.floor((ww.settlement?.getTickCount() ?? 0) / TICKS_PER_DAY) < 1) tick();
    const s = renderState();
    const points: Array<{ x: number; y: number }> = s.villagers.filter((v) => !v.dead).map((v) => ({ x: v.x, y: v.y }));
    for (const b of s.buildings) for (const f of b.footprint) points.push({ x: b.x + f.dx, y: b.y + f.dy });
    expect(points.length).toBeGreaterThan(8);
    // 1280x800 canvas; the clear map lies below the HUD and speed bar and
    // above the bottom panel tabs (the panels as the screenshot opens them).
    const camera = new Camera(1280, 800);
    camera.fitTo(points, { left: 0, top: 140, right: 1280, bottom: 760 }, TOWN_PAD, TOWN_MAX_ZOOM);
    let inView = 0;
    for (const t of s.trees.tiles) {
      const p = camera.toScreen(t.x, t.y);
      if (p.x >= 0 && p.x < 1280 && p.y >= 60 && p.y < 800) inView += 1;
    }
    expect(camera.state.zoom).toBe(TOWN_MAX_ZOOM);
    expect(inView).toBeGreaterThanOrEqual(5);
  }, 120_000);

  it('the growing town fells the groves on its building sites, fields and roads', () => {
    init(42);
    while (Math.floor((ww.settlement?.getTickCount() ?? 0) / TICKS_PER_DAY) < 140) tick();
    const clearing = campClearing(ww.currentWorld!);
    const trees = new Set(renderState().trees.tiles.map((t) => `${t.x},${t.y}`));
    let inGroves = 0;
    let tiles = 0;
    for (const t of townGround(ww.settlement!)) {
      tiles += 1;
      if (inTreelineGrove(clearing, t.x, t.y)) inGroves += 1;
      expect(trees.has(`${t.x},${t.y}`), `tree on town ground ${t.x},${t.y}`).toBe(false);
    }
    expect(tiles).toBeGreaterThan(20);
    // The town really did grow into the groves, so the check above bites.
    expect(inGroves).toBeGreaterThan(0);
  }, 300_000);
});
