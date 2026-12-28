import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick, overlayGrid, world, getState, jsonSerialize, statsHistory } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { PATH_SAMPLE_TICKS } from '../../src/worker/overlay-grids.js';
import { OVERLAY_IDS, type OverlayGrid, type OverlayId } from '../../src/ui/types.js';
import {
  OVERLAY_RAMPS,
  OVERLAY_Z,
  overlayDrawReport,
  overlayTints,
  rampColour,
  NO_TINT,
} from '../../src/renderer/systems/overlays.js';
import type { DrawCommand } from '../../src/renderer/frame-types.js';
import { LAYER_ENTITY, LAYER_FLOOR } from '../../src/renderer/frame.js';
import { depthKey } from '../../src/renderer/iso.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { buildingType } from '../../src/sim/building.js';

const SEED = 42;
/** Two game days: villagers walk (path counts), the council has run once and
 *  placed a construction site (job demand, building condition). */
const TICKS = TICKS_PER_DAY * 2;

function channels(c: number): [number, number, number] {
  return [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
}

const grids = new Map<OverlayId, OverlayGrid>();

beforeAll(() => {
  init(SEED);
  for (let i = 0; i < TICKS; i++) tick();
  for (const id of OVERLAY_IDS) grids.set(id, overlayGrid(id));
}, 60_000);

describe('debug overlay grids from the worker', () => {
  it.each(OVERLAY_IDS)('%s: one value per world tile, labelled', (id) => {
    const g = grids.get(id)!;
    const w = world();
    expect(g.id).toBe(id);
    expect(g.width).toBe(w.width);
    expect(g.height).toBe(w.height);
    expect(g.values.length).toBe(w.width * w.height);
    expect(g.label.length).toBeGreaterThan(0);
    expect(g.min).toBeLessThanOrEqual(g.max);
  });

  it('fertility is the worldgen soil fertility, water left untinted', () => {
    const g = grids.get('fertility')!;
    const w = world();
    const land = w.tiles.find((t) => t.terrain !== 'water' && !t.river && !t.lake)!;
    const water = w.tiles.find((t) => t.terrain === 'water')!;
    expect(g.values[land.y * w.width + land.x]).toBeCloseTo(land.fertility, 5);
    expect(Number.isNaN(g.values[water.y * w.width + water.x])).toBe(true);
    expect(g.max - g.min).toBeGreaterThan(0.3);
  });

  it('forest age is the live ecology tree stage', () => {
    const g = grids.get('forestAge')!;
    const stages = ww.ecology!.getState().treeStage;
    const i = stages.findIndex((s) => s >= 0);
    expect(g.values[i]).toBe(stages[i]);
    expect(Number.isNaN(g.values[stages.findIndex((s) => s < 0)])).toBe(true);
  });

  it('temperature is the climate reading, colder on high ground', () => {
    const g = grids.get('temperature')!;
    const w = world();
    const air = ww.climate!.snapshot().temperature;
    let low = 0;
    let high = 0;
    w.tiles.forEach((t, i) => {
      if (t.elevation < w.tiles[low].elevation) low = i;
      if (t.elevation > w.tiles[high].elevation) high = i;
    });
    expect(g.values[low]).toBeLessThanOrEqual(air);
    expect(g.values[high]).toBeLessThan(g.values[low]);
  });

  it('path heatmap counts villager visits on the tiles they stand on', () => {
    const g = grids.get('pathHeatmap')!;
    expect(g.scale).toBe('log');
    expect(g.max).toBeGreaterThan(1);
    // Total visits = villagers x samples taken (none fall off the map).
    const samples = Math.floor(TICKS / PATH_SAMPLE_TICKS);
    const total = [...g.values].reduce((s, v) => s + (Number.isNaN(v) ? 0 : v), 0);
    const villagers = ww.settlement!.getVillagerPositions().length;
    expect(total).toBeGreaterThan(samples * villagers * 0.5);
    expect(total).toBeLessThanOrEqual((samples + 1) * villagers * 1.5);
    const visited = [...g.values].filter((v) => v > 0).length;
    expect(visited).toBeGreaterThan(1);
  });

  it('job demand and building condition mark the council-placed site', () => {
    // The first workplace: a finished house or store posts no work.
    const sites = ww
      .settlement!.getBuildingSites()
      .filter((site) => !['housing', 'storage'].includes(buildingType(site.typeId).category));
    expect(sites.length).toBeGreaterThan(0);
    const w = world();
    const s = sites[0];
    expect(grids.get('jobDemand')!.values[s.y * w.width + s.x]).toBeGreaterThan(0);
    expect(grids.get('buildingCondition')!.values[s.y * w.width + s.x]).toBeGreaterThan(0);
    // Far from any building there is no demand.
    expect(Number.isNaN(grids.get('jobDemand')!.values[0])).toBe(true);
  });

  it('council site scores span a range and leave water unscored', () => {
    const g = grids.get('councilSiteScoring')!;
    expect(g.max).toBeGreaterThan(g.min);
    expect(g.max).toBeLessThanOrEqual(1);
    const w = world();
    const water = w.tiles.find((t) => t.terrain === 'water')!;
    expect(Number.isNaN(g.values[water.y * w.width + water.x])).toBe(true);
  });

  it('rejects ids that are not overlays, including inherited object keys', () => {
    for (const bad of ['constructor', 'toString', '__proto__', 'nope']) {
      expect(() => overlayGrid(bad as OverlayId)).toThrow(RangeError);
    }
  });

  it('disease pressure follows the infected share to where villagers are', () => {
    const before = overlayGrid('disease');
    expect(before.max).toBe(0);
    const disasters = (ww.settlement as unknown as { disasters: { seedDisease(n: number): void } }).disasters;
    disasters.seedDisease(4);
    const after = overlayGrid('disease');
    const w = world();
    const p = ww.settlement!.getVillagerPositions()[0];
    expect(after.values[Math.floor(p.y) * w.width + Math.floor(p.x)]).toBeGreaterThan(0);
    expect(after.label).toMatch(/infected/);
  });
});

describe('overlay colour ramps', () => {
  it.each(OVERLAY_IDS)('%s: has a ramp whose ends differ', (id) => {
    const ramp = OVERLAY_RAMPS[id];
    expect(ramp.length).toBeGreaterThanOrEqual(2);
    const lo = channels(rampColour(id, 0));
    const hi = channels(rampColour(id, 1));
    const distance = Math.hypot(lo[0] - hi[0], lo[1] - hi[1], lo[2] - hi[2]);
    expect(distance).toBeGreaterThan(100);
  });

  it('interpolates between stops and clamps outside 0..1', () => {
    const id: OverlayId = 'fertility';
    expect(rampColour(id, -5)).toBe(rampColour(id, 0));
    expect(rampColour(id, 7)).toBe(rampColour(id, 1));
    const mid = rampColour(id, 0.5);
    expect(mid).not.toBe(rampColour(id, 0));
    expect(mid).not.toBe(rampColour(id, 1));
  });

  it.each(OVERLAY_IDS)('%s: tints one colour per tile, none for empty tiles', (id) => {
    const g = grids.get(id)!;
    const tints = overlayTints(g);
    expect(tints.length).toBe(g.width * g.height);
    for (let i = 0; i < g.values.length; i += 97) {
      if (Number.isNaN(g.values[i])) expect(tints[i]).toBe(NO_TINT);
      else expect(tints[i]).not.toBe(NO_TINT);
    }
  });

  it('maps the grid minimum and maximum to the ramp ends', () => {
    const g = grids.get('fertility')!;
    const tints = overlayTints(g);
    const iMin = g.values.indexOf(g.min);
    const iMax = g.values.indexOf(g.max);
    expect(tints[iMin]).toBe(rampColour('fertility', 0));
    expect(tints[iMax]).toBe(rampColour('fertility', 1));
  });

  it('log-scaled path counts spread out the low end', () => {
    const g: OverlayGrid = {
      id: 'pathHeatmap',
      width: 3,
      height: 1,
      values: new Float32Array([1, 10, 1000]),
      min: 1,
      max: 1000,
      scale: 'log',
      label: 'test',
    };
    const [a, b] = overlayTints(g);
    const linear = overlayTints({ ...g, scale: 'linear' });
    // On a linear scale 1 and 10 are nearly the same colour; on log they part.
    const d = (x: number, y: number) => Math.hypot(...channels(x).map((c, k) => c - channels(y)[k]));
    expect(d(a, b)).toBeGreaterThan(d(linear[0], linear[1]) * 3);
  });
});

describe('overlay draw report (canvas data-overlays-drawn for app checks)', () => {
  const floor = (tx: number, ty: number) => ({ kind: 'floor', tx, ty }) as unknown as DrawCommand;
  const grid = (id: OverlayId, values: number[]): OverlayGrid =>
    ({
      id,
      label: id,
      width: 2,
      height: 2,
      values: Float32Array.from(values),
      min: 0,
      max: 1,
      scale: 'linear',
    }) as OverlayGrid;

  it('counts the visible floor tiles each overlay tinted, skipping untinted ones', () => {
    const commands = [
      floor(0, 0),
      floor(1, 0),
      floor(0, 1),
      { kind: 'entity', tx: 1, ty: 1 } as unknown as DrawCommand,
    ];
    const fert = grid('fertility', [0.2, NaN, 0.9, 0.5]);
    const heat = grid('pathHeatmap', [1, 1, 1, 1]);
    // fertility: (0,0) and (0,1) tinted, (1,0) is NaN; (1,1) is not a visible floor.
    expect(overlayDrawReport([fert, heat], commands)).toBe('fertility:2 pathHeatmap:3');
  });

  it('is empty when no overlay is on, and 0 when a grid tints nothing on screen', () => {
    expect(overlayDrawReport([], [floor(0, 0)])).toBe('');
    expect(overlayDrawReport([grid('disease', [NaN, NaN, NaN, NaN])], [floor(0, 0)])).toBe('disease:0');
  });
});

describe('overlay layer draw order', () => {
  it('sorts above every floor tile and below every entity', () => {
    const w = world();
    expect(OVERLAY_Z).toBeGreaterThan(depthKey(w.width - 1, w.height - 1, LAYER_FLOOR));
    expect(OVERLAY_Z).toBeLessThan(depthKey(0, 0, LAYER_ENTITY));
  });
});

describe('overlays only read the sim', () => {
  it('requesting every grid and the stats history does not change the run', () => {
    const run = (observe: boolean): string => {
      init(7);
      for (let i = 0; i < TICKS_PER_DAY; i++) {
        tick();
        if (observe && i % 300 === 0) {
          for (const id of OVERLAY_IDS) overlayGrid(id);
          statsHistory();
        }
      }
      return jsonSerialize(getState());
    };
    expect(run(true)).toBe(run(false));
  }, 60_000);
});
