import { describe, it, expect } from 'vitest';
import { Climate } from '../../src/sim/climate.js';
import { renderClimate, renderState, type RenderClimate } from '../../src/worker/render-state.js';
import { init, tick } from '../../src/worker/lifecycle.js';
import { ww } from '../../src/worker/state.js';
import {
  LightingSystem,
  NIGHT_FLOOR,
  daylight,
  lightPhase,
  lightTint,
  litWindows,
  occupiedHouses,
  windowGlow,
} from '../../src/renderer/systems/lighting.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { decodePng } from '../../scripts/png-pixels.js';
import { ArtManifest, type Manifest } from '../../src/renderer/art.js';
import { bundledManifestFragments } from '../../src/renderer/manifest-fragments.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import { buildEntities, BUILDING_ENTITY_ID_OFFSET, type SimRenderState } from '../../src/renderer/sim-feed.js';
import { computeVisibleFrame, type DrawCommand } from '../../src/renderer/frame.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import type { RenderBuilding } from '../../src/worker/render-state.js';

const NOON = 12 * 60;
const MIDNIGHT = 0;

/** Equinox-like day: sunrise 06:00, sunset 18:00, mild and dry. */
const EQUINOX: RenderClimate = { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 };

function channels(rgb: number): [number, number, number] {
  return [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff];
}

function luma(rgb: number): number {
  const [r, g, b] = channels(rgb);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Climate as the worker reports it on `dayOfYear` (0 = first day of spring). */
function climateOn(dayOfYear: number): RenderClimate {
  const c = new Climate(7);
  for (let d = 0; d <= dayOfYear; d++) c.advanceDay();
  return renderClimate(c.snapshot());
}

describe('lighting: day/night tint', () => {
  it('noon is near full light and midnight is clearly darker and bluer', () => {
    const noon = lightTint(NOON, EQUINOX, 1);
    const midnight = lightTint(MIDNIGHT, EQUINOX, 1);
    expect(luma(noon)).toBeGreaterThan(230);
    expect(luma(midnight)).toBeLessThan(luma(noon) * 0.7);
    const [r, , b] = channels(midnight);
    expect(b).toBeGreaterThan(r);
  });

  it('is never fully black: every channel at midnight stays at or above the night floor', () => {
    for (let season = 0; season < 4; season++) {
      for (const t of [0, 120, 240, 1320, 1439]) {
        for (const c of channels(lightTint(t, { ...EQUINOX, precipitation: 5 }, season))) {
          expect(c).toBeGreaterThanOrEqual(NIGHT_FLOOR);
        }
      }
    }
    expect(NIGHT_FLOOR).toBeGreaterThan(0x30);
  });

  it('names the four phases of the day around sunrise and sunset', () => {
    expect(lightPhase(MIDNIGHT, EQUINOX)).toBe('night');
    expect(lightPhase(EQUINOX.sunrise, EQUINOX)).toBe('dawn');
    expect(lightPhase(NOON, EQUINOX)).toBe('day');
    expect(lightPhase(EQUINOX.sunset, EQUINOX)).toBe('dusk');
    expect(lightPhase(23 * 60, EQUINOX)).toBe('night');
  });

  it('brightens monotonically through dawn and darkens through dusk', () => {
    let last = -1;
    for (let t = EQUINOX.sunrise - 60; t <= EQUINOX.sunrise + 60; t += 10) {
      const d = daylight(t, EQUINOX);
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
    }
    expect(daylight(EQUINOX.sunrise - 60, EQUINOX)).toBe(0);
    expect(daylight(EQUINOX.sunrise + 60, EQUINOX)).toBe(1);
    expect(daylight(EQUINOX.sunset + 60, EQUINOX)).toBe(0);
  });

  it('tints dawn and dusk warm: more red than blue', () => {
    const [r, , b] = channels(lightTint(EQUINOX.sunset, EQUINOX, 2));
    expect(r).toBeGreaterThan(b);
  });

  it('rain overcast dims the day', () => {
    expect(luma(lightTint(NOON, { ...EQUINOX, precipitation: 5 }, 1))).toBeLessThan(luma(lightTint(NOON, EQUINOX, 1)));
  });

  it('seasons tint the day differently: winter is cooler (bluer) than autumn', () => {
    const autumn = channels(lightTint(NOON, EQUINOX, 2));
    const winter = channels(lightTint(NOON, EQUINOX, 3));
    expect(winter[2] - winter[0]).toBeGreaterThan(autumn[2] - autumn[0]);
  });

  it('spring daylight on snow-covered ground is snow light, not a green cast', () => {
    // The snow tile is near-white (230,234,230): a green daylight turns it mint.
    const snowy = channels(lightTint(NOON, { ...EQUINOX, temperature: -2, snowCover: 10 }, 0));
    expect(snowy[2]).toBeGreaterThanOrEqual(snowy[1]);
    expect(snowy).toEqual(channels(lightTint(NOON, EQUINOX, 3)));
    // Bare spring ground keeps spring's green daylight.
    const bare = channels(lightTint(NOON, EQUINOX, 0));
    expect(bare[1]).toBeGreaterThan(bare[2]);
  });

  it('the snow light fades with the snow cover, not in one jump', () => {
    const blue = (cover: number) => channels(lightTint(NOON, { ...EQUINOX, snowCover: cover }, 0))[2];
    const covers = [0, 0.5, 1, 1.5, 2];
    const blues = covers.map(blue);
    for (let i = 1; i < blues.length; i++) expect(blues[i]).toBeGreaterThan(blues[i - 1]);
  });

  it('Y1 M1 day 2 at noon, a thaw with snow patches, is lit by spring daylight', () => {
    for (const seed of [1, 42, 99]) {
      const c = new Climate(seed);
      c.advanceDay();
      c.advanceDay();
      const sky = renderClimate(c.snapshot());
      expect(sky.snowCover, `seed ${seed}`).toBeGreaterThan(0);
      const [, g, b] = channels(lightTint(NOON, sky, 0));
      expect(g, `seed ${seed}: green cast`).toBeGreaterThan(b);
    }
  });

  it("a later Year's March 1 under the snowpack is still lit with snow light", () => {
    const c = new Climate(42);
    for (let d = 0; d < 361; d++) c.advanceDay();
    const snap = c.snapshot();
    expect([snap.year, snap.dayOfYear]).toEqual([1, 0]);
    const [, g, b] = channels(lightTint(NOON, renderClimate(snap), 0));
    expect(b).toBeGreaterThanOrEqual(g);
  });
});

describe('lighting: season-varying day length from the climate system', () => {
  const summer = climateOn(90); // longest day (mid-year peak of the day-length curve)
  const winter = climateOn(270); // shortest day

  it('a winter day is shorter than a summer day', () => {
    expect(winter.sunset - winter.sunrise).toBeLessThan(summer.sunset - summer.sunrise);
    expect(winter.sunrise).toBeGreaterThan(summer.sunrise);
    expect(winter.sunset).toBeLessThan(summer.sunset);
  });

  it('the same clock hour (19:00) is daylight in summer and night in winter', () => {
    const t = 19 * 60;
    expect(lightPhase(t, summer)).toBe('day');
    expect(lightPhase(t, winter)).toBe('night');
    expect(luma(lightTint(t, summer, 1))).toBeGreaterThan(luma(lightTint(t, winter, 3)) + 40);
  });

  it('sunrise and sunset are symmetric about noon and lie inside the day', () => {
    for (const c of [summer, winter]) {
      expect(c.sunrise + c.sunset).toBe(1440);
      expect(c.sunrise).toBeGreaterThan(0);
      expect(c.sunset).toBeLessThan(1440);
    }
  });
});

describe('render snapshot carries the live climate', () => {
  it('time of day, sunrise/sunset, temperature, precipitation and snow come from the worker climate', () => {
    init(42);
    for (let i = 0; i < 75; i++) tick();
    const climate = ww.climate!;
    for (let d = 0; d < 40; d++) climate.advanceDay(); // into late spring: days longer than 12 h
    const snap = climate.snapshot();
    const s = renderState();
    expect(s.timeOfDay).toBe(75);
    expect(s.climate).toEqual(renderClimate(snap));
    expect(s.climate.temperature).toBe(snap.temperature);
    expect(s.climate.precipitation).toBe(snap.precipitation);
    expect(s.climate.snowCover).toBe(snap.snowCover);
    expect(s.climate.sunset - s.climate.sunrise).toBeCloseTo(snap.daylightTicks, 0);
    expect(s.climate.sunrise).toBeLessThan(360);
  });
});

describe('first day (seed 42, Y1 M1 day 1): the dark tint is the hour, not the season', () => {
  // A capture at tick 124 looked night-dark under a "Spring" HUD: tick 124 is
  // 02:04, two hours past midnight. Noon the same day is full Spring daylight.
  it('tick 124 is night and noon is day, with Spring daylight at noon', () => {
    init(42);
    const at = new Map<number, SimRenderState>();
    for (let t = 1; t <= 720; t++) {
      tick();
      if (t === 124 || t === 720) at.set(t, renderState() as SimRenderState);
    }
    const night = at.get(124)!;
    const noon = at.get(720)!;
    expect(night.season).toBe(0); // Spring, what the HUD shows
    expect(lightPhase(night.timeOfDay, night.climate)).toBe('night');
    expect(lightPhase(noon.timeOfDay, noon.climate)).toBe('day');
    const brightness = (c: number) => ((c >> 16) & 0xff) + ((c >> 8) & 0xff) + (c & 0xff);
    expect(brightness(lightTint(noon.timeOfDay, noon.climate, noon.season))).toBeGreaterThan(
      brightness(lightTint(night.timeOfDay, night.climate, night.season)) + 200,
    );
  });
});

describe('night windows: lived-in houses glow after dark', () => {
  const world = generateWorld(42);
  const ZOOM = 2;
  function house(id: number, x: number, y: number, stage = 'active', typeId = 'woodenHouse'): RenderBuilding {
    return {
      id,
      typeId,
      x,
      y,
      stage,
      hearth: false,
      burning: false,
      footprint: [
        { dx: 0, dy: 0 },
        { dx: 1, dy: 0 },
        { dx: 0, dy: 1 },
        { dx: 1, dy: 1 },
      ],
    };
  }
  function town(timeOfDay: number, population: number, buildings: RenderBuilding[]): SimRenderState {
    return {
      tickCount: 0,
      season: 1,
      year: 0,
      month: 0,
      dayOfMonth: 0,
      timeOfDay,
      population,
      food: 0,
      climate: EQUINOX,
      villagers: [],
      buildings,
      animals: [],
      trees: { full: true, tiles: [] },
      fires: [],
      fields: [],
      wind: { dx: 0, dy: 0 },
    };
  }
  function commandsFor(s: SimRenderState): DrawCommand[] {
    return computeVisibleFrame({
      cameraX: 100,
      cameraY: 100,
      zoom: ZOOM,
      world,
      entities: buildEntities(s, 'Summer'),
      seasonIndex: 1,
      artReady: false,
      screenW: 1280,
      screenH: 720,
      selected: null,
      renderTime: 0,
    }).commands;
  }
  function lit(s: SimRenderState) {
    return litWindows(s, commandsFor(s), ZOOM);
  }

  it('window glow is 0 in full day, full at night, and fades in through dusk', () => {
    expect(windowGlow(NOON, EQUINOX)).toBe(0);
    expect(windowGlow(MIDNIGHT, EQUINOX)).toBe(1);
    const dusk = windowGlow(EQUINOX.sunset, EQUINOX);
    expect(dusk).toBeGreaterThan(0);
    expect(dusk).toBeLessThan(1);
    expect(windowGlow(EQUINOX.sunset + 30, EQUINOX)).toBeGreaterThan(dusk);
  });

  it('19:00 windows are lit on a short winter day and dark on a long summer day', () => {
    expect(windowGlow(19 * 60, climateOn(270))).toBeGreaterThan(0); // shortest day
    expect(windowGlow(19 * 60, climateOn(90))).toBe(0); // longest day
  });

  it('lived-in houses fill in build order, capacity 4 each; sites and non-houses never count', () => {
    const b = [
      house(1, 98, 98, 'under construction'),
      house(2, 103, 99),
      house(3, 96, 103, 'active', 'storehouse'),
      house(4, 101, 104),
      house(5, 106, 103, 'damaged'),
    ];
    expect([...occupiedHouses(town(0, 0, b))]).toEqual([]);
    expect([...occupiedHouses(town(0, 4, b))]).toEqual([2]);
    expect([...occupiedHouses(town(0, 5, b))]).toEqual([2, 4]);
    expect([...occupiedHouses(town(0, 99, b))]).toEqual([2, 4, 5]);
  });

  it('at midnight each lived-in 2x2 house shows two windows on its front walls; the empty one none', () => {
    const s = town(MIDNIGHT, 4, [house(1, 98, 98), house(2, 103, 99)]);
    const windows = lit(s);
    expect(windows.map((w) => w.key)).toEqual(['window:1:0', 'window:1:1']);
    const cmd = commandsFor(s).find((c) => c.entityKind === 'building' && c.id === BUILDING_ENTITY_ID_OFFSET)!;
    const [left, right] = windows;
    // The 2x2 footprint's front corner: a command's x, y is the origin tile's
    // top-left, so half a tile right, and two tile heights down.
    const front = { x: cmd.x + 32 * ZOOM, y: cmd.y + 2 * 32 * ZOOM };
    // One either side of that corner, each above its wall's ground line (which
    // rises 1 px in 2 from the corner) by less than a storey.
    expect(left.x).toBeLessThan(front.x);
    expect(right.x).toBeGreaterThan(front.x);
    for (const w of windows) {
      expect(w.strength).toBe(1);
      const out = Math.abs(w.x - front.x);
      expect(out).toBeLessThan(2 * 32 * ZOOM);
      const ground = front.y - out / 2;
      expect(w.y).toBeLessThan(ground);
      expect(w.y).toBeGreaterThan(ground - 24 * ZOOM);
    }
  });

  /** Window panes (a tent's door opening) measured on the house art, in frame
   *  pixels: x0, y0, x1, y1. The same in every stage and season drawing. */
  const PANES: Record<string, Array<[number, number, number, number]>> = {
    tent: [[26, 42, 39, 58]],
    woodenHouse: [[67, 84, 83, 96]],
    stoneHouse: [
      [32, 82, 45, 96],
      [83, 82, 97, 96],
    ],
  };
  const ASSETS = resolve(__dirname, '..', '..', 'assets');
  const ROOT: unknown = JSON.parse(readFileSync(resolve(ASSETS, 'manifest.json'), 'utf8'));
  const art = new ArtManifest(composeManifest(ROOT, bundledManifestFragments()).manifest as Manifest);
  const cases = Object.keys(PANES).flatMap((typeId) =>
    ['active', 'damaged'].flatMap((stage) => [1, 2, 3].map((season) => ({ typeId, stage, season }))),
  );

  it.each(cases)(
    '$typeId $stage in season $season glows at the windows of its art, never beside the house',
    ({ typeId, stage, season }) => {
      const b = { ...house(1, 98, 98, stage, typeId), ...(typeId === 'tent' ? { footprint: [{ dx: 0, dy: 0 }] } : {}) };
      const s = { ...town(MIDNIGHT, 4, [b]), season };
      const { commands } = computeVisibleFrame({
        cameraX: 100,
        cameraY: 100,
        zoom: ZOOM,
        world,
        entities: buildEntities(s, ['Spring', 'Summer', 'Autumn', 'Winter'][season]),
        seasonIndex: season,
        artReady: true,
        art,
        screenW: 1280,
        screenH: 720,
        selected: null,
        renderTime: 0,
      });
      const cmd = commands.find((c) => c.entityKind === 'building')!;
      expect(cmd.texture).not.toBe(cmd.placeholder);
      const file = art.entry(cmd.texture)!.file;
      const png = decodePng(readFileSync(resolve(ASSETS, '..', file)));
      const at = litWindows(s, commands, ZOOM, art).map((w) => [
        (w.x - cmd.x) / ZOOM + cmd.anchor[0],
        (w.y - cmd.y) / ZOOM + cmd.anchor[1],
      ]);
      expect(at).toHaveLength(PANES[typeId].length);
      at.forEach(([x, y], n) => {
        const [x0, y0, x1, y1] = PANES[typeId][n];
        expect(x).toBeGreaterThanOrEqual(x0);
        expect(x).toBeLessThanOrEqual(x1);
        expect(y).toBeGreaterThanOrEqual(y0);
        expect(y).toBeLessThanOrEqual(y1);
        expect(png.rgba[(Math.floor(y) * png.width + Math.floor(x)) * 4 + 3]).toBe(255);
      });
    },
  );

  it('no windows glow at noon, and none in a town with nobody in it', () => {
    expect(lit(town(NOON, 8, [house(1, 98, 98)]))).toEqual([]);
    expect(lit(town(MIDNIGHT, 0, [house(1, 98, 98)]))).toEqual([]);
  });

  it('a window hidden behind something drawn in front of the house does not glow through it', () => {
    const s = town(MIDNIGHT, 4, [house(1, 98, 98)]);
    const commands = commandsFor(s);
    const [left, right] = litWindows(s, commands, ZOOM);
    // A 20x40 sprite (zoom 1) whose box covers the left window only.
    const blocker = (zIndex: number): DrawCommand => ({
      key: 'blocker',
      layer: 9,
      tx: 0,
      ty: 0,
      x: left.x,
      y: left.y + 10 * ZOOM,
      zIndex,
      texture: 'x',
      placeholder: 'x',
      frame: { x: 0, y: 0, w: 20, h: 40 },
      anchor: [10, 30],
      tint: 0xffffff,
      alpha: 1,
      kind: 'entity',
      id: 999_999,
      entityKind: 'tree',
    });
    const houseCmd = commands.find((c) => c.entityKind === 'building')!;
    // Drawn after the house (in front): the left window is covered, the right one is not.
    const inFront = litWindows(s, [...commands, blocker(houseCmd.zIndex + 1)], ZOOM);
    expect(inFront.map((w) => w.key)).toEqual([right.key]);
    // The same sprite drawn before the house (behind it) hides nothing.
    const behind = litWindows(s, [blocker(houseCmd.zIndex - 1), ...commands], ZOOM);
    expect(behind.map((w) => w.key)).toEqual([left.key, right.key]);
  });

  it("only the occluder's opaque pixels hide a window, not its transparent box", () => {
    const s = town(MIDNIGHT, 4, [house(1, 98, 98)]);
    const commands = commandsFor(s);
    const [left, right] = litWindows(s, commands, ZOOM);
    const houseCmd = commands.find((c) => c.entityKind === 'building')!;
    // A 20x40 sprite, opaque only in its left half (frame columns 0..9).
    const blocker = (x: number): DrawCommand => ({
      key: 'blocker',
      layer: 9,
      tx: 0,
      ty: 0,
      x,
      y: left.y,
      zIndex: houseCmd.zIndex + 1,
      texture: 'x',
      placeholder: 'x',
      frame: { x: 0, y: 0, w: 20, h: 40 },
      anchor: [0, 20],
      tint: 0xffffff,
      alpha: 1,
      kind: 'entity',
      id: 999_999,
      entityKind: 'tree',
    });
    const seen: Array<[number, number]> = [];
    const leftHalf = (cmd: DrawCommand, fx: number, fy: number) => {
      seen.push([fx, fy]);
      return cmd.key === 'blocker' && fx < 10;
    };
    // Window over frame column 10: transparent there, so it still glows.
    const clear = litWindows(s, [...commands, blocker(left.x - 10 * ZOOM)], ZOOM, null, leftHalf);
    expect(clear.map((w) => w.key)).toEqual([left.key, right.key]);
    expect(seen).toContainEqual([10, 20]);
    // One pixel further right the window falls on column 9: opaque, hidden.
    const covered = litWindows(s, [...commands, blocker(left.x - 9 * ZOOM)], ZOOM, null, leftHalf);
    expect(covered.map((w) => w.key)).toEqual([right.key]);
  });

  it('a tent glows at its door: one window', () => {
    const tent: RenderBuilding = { ...house(7, 98, 98, 'active', 'tent'), footprint: [{ dx: 0, dy: 0 }] };
    expect(lit(town(MIDNIGHT, 2, [tent])).map((w) => w.key)).toEqual(['window:7:0']);
  });
});

describe('LightingSystem', () => {
  function fakeCtx(): RendererContext {
    return { worldContainer: { tint: 0xffffff } } as unknown as RendererContext;
  }
  function stateAt(timeOfDay: number, season: number): SimRenderState {
    return {
      tickCount: 0,
      season,
      year: 0,
      month: 0,
      dayOfMonth: 0,
      timeOfDay,
      population: 0,
      food: 0,
      climate: EQUINOX,
      villagers: [],
      buildings: [],
      animals: [],
      trees: { full: true, tiles: [] },
      fires: [],
      fields: [],
      wind: { dx: 0, dy: 0 },
    };
  }

  it('tints the world container from the latest sim state', () => {
    const source: { latest: SimRenderState | null } = { latest: stateAt(MIDNIGHT, 3) };
    const sys = new LightingSystem(source);
    const ctx = fakeCtx();
    sys.onFrame(ctx);
    expect(ctx.worldContainer.tint).toBe(lightTint(MIDNIGHT, EQUINOX, 3));
    source.latest = stateAt(NOON, 1);
    sys.onFrame(ctx);
    expect(ctx.worldContainer.tint).toBe(lightTint(NOON, EQUINOX, 1));
  });

  it('leaves the world untinted before the first sim state', () => {
    const ctx = fakeCtx();
    new LightingSystem({ latest: null }).onFrame(ctx);
    expect(ctx.worldContainer.tint).toBe(0xffffff);
  });
});
