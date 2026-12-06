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
} from '../../src/renderer/systems/lighting.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { SimRenderState } from '../../src/renderer/sim-feed.js';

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

describe('LightingSystem', () => {
  function fakeCtx(): RendererContext {
    return { worldContainer: { tint: 0xffffff } } as unknown as RendererContext;
  }
  function stateAt(timeOfDay: number, season: number): SimRenderState {
    return {
      tickCount: 0, season, year: 0, month: 0, dayOfMonth: 0, timeOfDay, population: 0, food: 0,
      climate: EQUINOX, villagers: [], buildings: [], animals: [], trees: { full: true, tiles: [] },
      fires: [], fields: [], wind: { dx: 0, dy: 0 },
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
