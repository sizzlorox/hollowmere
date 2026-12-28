/**
 * Per-tile grids for the eight debug overlays, served on request. Each grid
 * holds one value per world tile (index y * width + x); NaN marks "nothing
 * here" (water for site scores, no tree for forest age, no building for
 * condition), which the renderer leaves untinted.
 *
 * Path usage is counted by a worker system that samples villager tiles every
 * PATH_SAMPLE_TICKS ticks. Everything here only reads the sim: the outcome of
 * a run is identical with or without the overlays.
 */
import type { OverlayId } from '../ui/types.js';
import type { World } from '../sim/worldgen.js';
import type { Settlement } from '../sim/settlement.js';
import { Building, buildingType } from '../sim/building.js';
import { Villager } from '../sim/villager.js';
import { buildSiteContext } from '../sim/site-context.js';
import { registerSystem } from './lifecycle.js';
import { ww } from './state.js';

/** One overlay's grid. `scale: 'log'` asks the renderer to normalise on
 *  log(1 + value) (path counts are heavily skewed toward a few roads). */
export interface OverlayGrid {
  readonly id: OverlayId;
  readonly width: number;
  readonly height: number;
  readonly values: Float32Array;
  /** Smallest and largest finite value (0, 0 when the grid is all empty). */
  readonly min: number;
  readonly max: number;
  readonly scale: 'linear' | 'log';
  /** What the values measure, for the legend. */
  readonly label: string;
}

/** Path usage counts one villager-visit per tile this often (game minutes). */
export const PATH_SAMPLE_TICKS = 10;
/** The sim has one air temperature for the valley; the overlay shows it
 *  cooled by elevation at this many °C per unit of tile elevation (0..1). */
const LAPSE_C_PER_ELEVATION = 6;
/** Spread radius (tiles) for point sources: buildings needing workers. */
const DEMAND_RADIUS = 4;
/** Building states still waiting on builders. */
const UNBUILT = new Set(['planned', 'cleared', 'materials delivered', 'under construction']);

let pathCounts = new Uint32Array(0);
let pathOwner: unknown = null;

function ownPathCounts(world: World): Uint32Array {
  if (pathOwner !== ww.settlement || pathCounts.length !== world.width * world.height) {
    pathOwner = ww.settlement;
    pathCounts = new Uint32Array(world.width * world.height);
  }
  return pathCounts;
}

registerSystem({
  name: 'path-usage',
  onInit: (ctx) => {
    pathOwner = ctx.settlement;
    pathCounts = new Uint32Array(ctx.world.width * ctx.world.height);
  },
  onTick: (ctx) => {
    if (ctx.tick % PATH_SAMPLE_TICKS !== 0) return;
    const counts = ownPathCounts(ctx.world);
    const { width, height } = ctx.world;
    for (const p of ctx.settlement.getVillagerPositions()) {
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      counts[y * width + x]++;
    }
  },
});

type Builder = (world: World, settlement: Settlement, out: Float32Array) => string;

/** Add `amount` to every tile within `radius` of (cx, cy), falling off linearly. */
function splat(world: World, out: Float32Array, cx: number, cy: number, radius: number, amount: number): void {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= world.width || y >= world.height) continue;
      const d = Math.hypot(dx, dy);
      if (d > radius) continue;
      const i = y * world.width + x;
      out[i] = (Number.isNaN(out[i]) ? 0 : out[i]) + amount * (1 - d / (radius + 1));
    }
  }
}

const BUILDERS: Record<OverlayId, Builder> = {
  fertility: (world, _s, out) => {
    world.tiles.forEach((t, i) => (out[i] = t.terrain === 'water' || t.river || t.lake ? NaN : t.fertility));
    return 'soil fertility (0..1)';
  },
  forestAge: (_world, _s, out) => {
    const stages = ww.ecology!.treeStages();
    for (let i = 0; i < out.length; i++) out[i] = stages[i] >= 0 ? stages[i] : NaN;
    return 'tree growth stage (seedling 0 .. ancient 5)';
  },
  temperature: (world, _s, out) => {
    const air = ww.climate!.snapshot().temperature;
    world.tiles.forEach((t, i) => (out[i] = air - LAPSE_C_PER_ELEVATION * t.elevation));
    return 'air temperature °C (valley reading, cooled by elevation)';
  },
  disease: (world, settlement, out) => {
    // The sim models disease as town-wide SIR counts; where it spreads is
    // where villagers gather, so pressure = time spent on a tile x share infected.
    const population = Math.max(1, settlement.getPopulation());
    const infectedShare = settlement.getState().disasters.infected / population;
    const counts = ownPathCounts(world);
    out.fill(NaN);
    for (const p of settlement.getVillagerPositions()) {
      splat(world, out, Math.floor(p.x), Math.floor(p.y), 2, infectedShare);
    }
    counts.forEach((c, i) => {
      if (c > 0) out[i] = (Number.isNaN(out[i]) ? 0 : out[i]) + infectedShare * Math.log1p(c) * 0.1;
    });
    return `disease pressure (${(infectedShare * 100).toFixed(0)}% infected x where villagers go)`;
  },
  pathHeatmap: (world, _s, out) => {
    const counts = ownPathCounts(world);
    counts.forEach((c, i) => (out[i] = c > 0 ? c : NaN));
    return `villager visits per tile (sampled every ${PATH_SAMPLE_TICKS} min)`;
  },
  jobDemand: (world, settlement, out) => {
    out.fill(NaN);
    const ecs = settlement.agentView().world;
    const workers = new Map<number, number>();
    for (const [, v] of ecs.query(Villager)) {
      if (!v.dead && v.workplace !== null) workers.set(v.workplace, (workers.get(v.workplace) ?? 0) + 1);
    }
    for (const site of settlement.getBuildingSites()) {
      const category = buildingType(site.typeId).category;
      let demand = 0;
      if (UNBUILT.has(site.state)) demand = 1 - (ecs.getComponent(site.entity, Building)?.progress ?? 0);
      else if (site.state === 'active' && category !== 'housing' && category !== 'storage') {
        demand = 1 / (1 + (workers.get(site.entity) ?? 0));
      }
      if (demand > 0) splat(world, out, site.x, site.y, DEMAND_RADIUS, demand);
    }
    return 'open work: unbuilt sites and understaffed workplaces';
  },
  buildingCondition: (world, settlement, out) => {
    out.fill(NaN);
    const ecs = settlement.agentView().world;
    for (const site of settlement.getBuildingSites()) {
      const condition = ecs.getComponent(site.entity, Building)?.condition ?? 1;
      for (const f of site.footprint) {
        const x = site.x + f.dx;
        const y = site.y + f.dy;
        if (x >= 0 && y >= 0 && x < world.width && y < world.height) out[y * world.width + x] = condition;
      }
    }
    return 'building condition (0 ruin .. 1 sound)';
  },
  councilSiteScoring: (world, settlement, out) => {
    const context = { ...buildSiteContext(settlement, world), purpose: 'house' as const };
    out.fill(NaN);
    for (const tile of context.candidates) {
      out[tile.y * world.width + tile.x] = ww.council!.scoreSite(tile, context).score;
    }
    return 'council site score for a new house (0..1)';
  },
};

/** The grid for one overlay over the current world. Throws before init(). */
export function overlayGrid(id: OverlayId): OverlayGrid {
  const { settlement, currentWorld: world, ecology, climate, council } = ww;
  if (!settlement || !world || !ecology || !climate || !council) {
    throw new Error('overlayGrid: not initialized; call init() first');
  }
  const build = Object.hasOwn(BUILDERS, id) ? BUILDERS[id] : undefined;
  if (!build) throw new RangeError(`overlayGrid: unknown overlay ${String(id)}`);
  const values = new Float32Array(world.width * world.height);
  const label = build(world, settlement, values);
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min > max) min = max = 0;
  return {
    id,
    width: world.width,
    height: world.height,
    values,
    min,
    max,
    scale: id === 'pathHeatmap' ? 'log' : 'linear',
    label,
  };
}
