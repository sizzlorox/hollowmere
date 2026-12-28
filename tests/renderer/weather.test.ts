import { describe, it, expect } from 'vitest';
import { renderClimate, type RenderClimate } from '../../src/worker/render-state.js';
import { Climate } from '../../src/sim/climate.js';
import type { Tile, World } from '../../src/sim/worldgen.js';
import { worldGroundGrid } from '../../src/renderer/terrain-tiles.js';
import { SEASONS } from '../../src/renderer/frame-types.js';
import { ArtLoadSystem } from '../../src/renderer/systems/art-load.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import {
  MAX_WEATHER_PARTICLES,
  WeatherField,
  targetParticleCount,
  weatherKind,
} from '../../src/renderer/systems/weather.js';

const W = 1280;
const H = 720;
const FRAME_MS = 16;

function climate(temperature: number, precipitation: number): RenderClimate {
  return { sunrise: 360, sunset: 1080, temperature, precipitation, snowCover: 0 };
}

function run(field: WeatherField, c: RenderClimate, frames: number, w = W, h = H): void {
  for (let i = 0; i < frames; i++) field.update(c, FRAME_MS, w, h);
}

describe('weather: what falls', () => {
  it('nothing falls on a dry day, whatever the temperature', () => {
    expect(weatherKind(climate(15, 0))).toBe('none');
    expect(weatherKind(climate(-10, 0))).toBe('none');
    expect(targetParticleCount(climate(-10, 0), W, H)).toBe(0);
  });

  it('rain above freezing, snow below 0 C', () => {
    expect(weatherKind(climate(8, 2))).toBe('rain');
    expect(weatherKind(climate(0.5, 2))).toBe('rain');
    expect(weatherKind(climate(-0.5, 2))).toBe('snow');
    expect(weatherKind(climate(-12, 2))).toBe('snow');
  });

  it('snow is denser than rain at the same precipitation (slow flakes need numbers to read as a storm)', () => {
    expect(targetParticleCount(climate(-3, 3), W, H)).toBeGreaterThan(targetParticleCount(climate(3, 3), W, H) * 1.5);
  });

  it('heavier precipitation means more particles', () => {
    const light = targetParticleCount(climate(8, 0.5), W, H);
    const heavy = targetParticleCount(climate(8, 4), W, H);
    expect(light).toBeGreaterThan(0);
    expect(heavy).toBeGreaterThan(light);
  });
});

/** A one-tile-per-elevation strip of grass, 0.0 .. 0.9, for the ground grid. */
function slope(): World {
  const tiles: Tile[] = [];
  for (let x = 0; x < 10; x++) {
    tiles.push({
      x,
      y: 0,
      elevation: x / 10,
      terrain: 'grass',
      river: false,
      lake: false,
      fertility: 0.5,
      moisture: 0.5,
      forestDensity: 0,
      forestAge: 0,
      deposit: 'none',
      meadow: false,
      wildFood: false,
    });
  }
  return { seed: 0, width: 10, height: 1, tiles, getTile: (x, y) => (y === 0 ? tiles[x] : undefined) };
}

/** Each day of `years` years of seed `seed`'s climate: the HUD season name,
 *  month, what falls and how many slope tiles show snow ground. */
function seasonDays(seed: number, years: number) {
  const c = new Climate(seed);
  const world = slope();
  const out: Array<{ year: number; month: number; season: string; falls: string; snowTiles: number }> = [];
  for (let d = 0; d < 360 * years; d++) {
    c.advanceDay();
    const snap = c.snapshot();
    const season = SEASONS[snap.season];
    const grid = worldGroundGrid(world, { season, snowCover: snap.snowCover, entities: [], roads: new Set() });
    let snowTiles = 0;
    for (let x = 0; x < 10; x++) if (grid.ground(x, 0) === 'snow') snowTiles += 1;
    out.push({ year: snap.year, month: snap.month, season, falls: weatherKind(renderClimate(snap)), snowTiles });
  }
  return out;
}

describe('season to weather and ground: follows the day, never contradicts the HUD season', () => {
  const days = [1, 7, 42].flatMap((seed) => seasonDays(seed, 3));

  it('no snow falls and no snow lies in Summer', () => {
    const summer = days.filter((d) => d.season === 'Summer');
    expect(summer.length).toBeGreaterThan(0);
    expect(summer.filter((d) => d.falls === 'snow' || d.snowTiles > 0)).toEqual([]);
  });

  it('the first month of Spring may still be snowy: winter snow melts through Spring M1-M2', () => {
    // A hard frontier climate: the year begins just after the coldest weeks.
    // From the second year on, Spring M1 starts under the winter's snow.
    const earlySpring = days.filter((d) => d.season === 'Spring' && d.month === 0 && d.year > 0);
    expect(earlySpring.some((d) => d.snowTiles === 10)).toBe(true);
    expect(earlySpring.some((d) => d.falls === 'snow')).toBe(true);
  });

  it('by Spring M3 the snow is gone and it rains, never snows', () => {
    const lateSpring = days.filter((d) => d.season === 'Spring' && d.month === 2);
    expect(lateSpring.filter((d) => d.falls === 'snow' || d.snowTiles > 0)).toEqual([]);
    expect(lateSpring.some((d) => d.falls === 'rain')).toBe(true);
  });

  it('deep Winter (M11-M12) lies under snow and snows rather than rains', () => {
    const deepWinter = days.filter((d) => d.season === 'Winter' && d.month >= 10);
    expect(deepWinter.every((d) => d.snowTiles > 0)).toBe(true);
    expect(deepWinter.filter((d) => d.falls === 'rain').length).toBeLessThan(
      deepWinter.filter((d) => d.falls === 'snow').length,
    );
  });
});

describe('art season follows the sim season the HUD shows', () => {
  it('ArtLoadSystem draws terrain in the season of the entities it is fed', () => {
    const system = new ArtLoadSystem();
    const ctx = { entities: [{ season: 'Spring' }], seasonIndex: 3 } as unknown as RendererContext;
    system.onFrame(ctx, []);
    expect(SEASONS[ctx.seasonIndex]).toBe('Spring');
    for (const season of ['Summer', 'Autumn', 'Winter', 'Spring']) {
      (ctx.entities as unknown as Array<{ season: string }>)[0].season = season;
      system.onFrame(ctx, []);
      expect(SEASONS[ctx.seasonIndex]).toBe(season);
    }
  });

  it('a debug season override holds until the sim season next changes', () => {
    const system = new ArtLoadSystem();
    const ctx = { entities: [{ season: 'Autumn' }], seasonIndex: 0 } as unknown as RendererContext;
    system.onFrame(ctx, []);
    ctx.seasonIndex = 3; // debug key
    system.onFrame(ctx, []);
    expect(SEASONS[ctx.seasonIndex]).toBe('Winter');
  });
});

describe('WeatherField: pooled screen-space particles', () => {
  it('has no live particles when dry', () => {
    const f = new WeatherField(1);
    run(f, climate(10, 0), 30);
    expect(f.active).toBe(0);
    expect(f.particles()).toHaveLength(0);
  });

  it('a wet day fills the field with rain; a freezing one with snow', () => {
    const rain = new WeatherField(1);
    run(rain, climate(10, 3), 5);
    expect(rain.kind).toBe('rain');
    expect(rain.active).toBe(targetParticleCount(climate(10, 3), W, H));

    const snow = new WeatherField(1);
    run(snow, climate(-5, 3), 5);
    expect(snow.kind).toBe('snow');
    expect(snow.active).toBeGreaterThan(0);
  });

  it('caps the particle count however heavy the storm or large the screen', () => {
    const f = new WeatherField(1);
    run(f, climate(-5, 1e6), 20, 7680, 4320);
    expect(f.active).toBe(MAX_WEATHER_PARTICLES);
    expect(f.poolSize).toBeLessThanOrEqual(MAX_WEATHER_PARTICLES);
    expect(targetParticleCount(climate(10, Number.POSITIVE_INFINITY), 7680, 4320)).toBe(MAX_WEATHER_PARTICLES);
  });

  it('reuses pooled particles: dry then wet again allocates nothing new', () => {
    const f = new WeatherField(1);
    run(f, climate(10, 4), 3);
    const first = f.particles().slice();
    const pool = f.poolSize;
    run(f, climate(10, 0), 3);
    expect(f.active).toBe(0);
    run(f, climate(10, 4), 3);
    expect(f.poolSize).toBe(pool);
    expect(f.particles()[0]).toBe(first[0]);
  });

  it('particles fall and stay on screen over many frames', () => {
    const f = new WeatherField(3);
    run(f, climate(10, 3), 1);
    const p = f.particles()[0];
    const y0 = p.y;
    f.update(climate(10, 3), FRAME_MS, W, H);
    expect(p.y === y0).toBe(false);
    run(f, climate(-4, 3), 600);
    for (const q of f.particles()) {
      expect(q.x).toBeGreaterThanOrEqual(0);
      expect(q.x).toBeLessThan(W);
      expect(q.y).toBeGreaterThanOrEqual(0);
      expect(q.y).toBeLessThan(H);
    }
  });

  it('rain falls faster than snow', () => {
    const rain = new WeatherField(2);
    const snow = new WeatherField(2);
    run(rain, climate(10, 3), 1);
    run(snow, climate(-5, 3), 1);
    const speed = (f: WeatherField) => f.particles().reduce((s, p) => s + p.vy, 0) / f.active;
    expect(speed(rain)).toBeGreaterThan(speed(snow) * 3);
  });

  it('ignores bad input: NaN precipitation or a zero-size screen yields no particles', () => {
    expect(targetParticleCount(climate(10, Number.NaN), W, H)).toBe(0);
    expect(targetParticleCount(climate(10, 3), 0, 0)).toBe(0);
    const f = new WeatherField(1);
    run(f, climate(10, 3), 3, 0, 0);
    expect(f.active).toBe(0);
  });
});
