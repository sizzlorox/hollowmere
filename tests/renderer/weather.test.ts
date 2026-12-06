import { describe, it, expect } from 'vitest';
import type { RenderClimate } from '../../src/worker/render-state.js';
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
