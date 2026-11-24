import { describe, it, expect } from 'vitest';
import { generateWorld, type World } from '../src/sim/worldgen.js';


const WIDTH = 256;
const HEIGHT = 256;

/** Collapse a tile to the fields a consumer can observe (position is derivable). */
function observe(world: World): Array<{
  elevation: number;
  terrain: string;
  fertility: number;
  moisture: number;
  forestDensity: number;
  forestAge: number;
  deposit: string;
  meadow: boolean;
  wildFood: boolean;
  river: boolean;
  lake: boolean;
}> {
  return world.tiles.map((t) => ({
    elevation: t.elevation,
    terrain: t.terrain,
    fertility: t.fertility,
    moisture: t.moisture,
    forestDensity: t.forestDensity,
    forestAge: t.forestAge,
    deposit: t.deposit,
    meadow: t.meadow,
    wildFood: t.wildFood,
    river: t.river,
    lake: t.lake,
  }));
}

describe('worldgen: deterministic procedural terrain from seed (256x256)', () => {
  it('generates a 256x256 tilemap', () => {
    const world = generateWorld(42);
    expect(world.width).toBe(WIDTH);
    expect(world.height).toBe(HEIGHT);
    expect(world.tiles).toHaveLength(WIDTH * HEIGHT);
    expect(world.getTile(0, 0)?.x).toBe(0);
    expect(world.getTile(WIDTH - 1, HEIGHT - 1)?.x).toBe(WIDTH - 1);
    expect(world.getTile(-1, 0)).toBeUndefined();
    expect(world.getTile(0, HEIGHT)).toBeUndefined();
  });

  it('is deterministic: the same seed yields identical tiles', () => {
    expect(observe(generateWorld(42))).toEqual(observe(generateWorld(42)));
    expect(observe(generateWorld(7))).toEqual(observe(generateWorld(7)));
  });

  it('is seed-sensitive: different seeds produce different worlds', () => {
    const a = JSON.stringify(observe(generateWorld(42)));
    const b = JSON.stringify(observe(generateWorld(43)));
    expect(a).not.toBe(b);
  });

  it('keeps every tile attribute in range', () => {
    const world = generateWorld(42);
    for (const t of world.tiles) {
      expect(t.elevation).toBeGreaterThanOrEqual(0);
      expect(t.elevation).toBeLessThanOrEqual(1);
      expect(t.fertility).toBeGreaterThanOrEqual(0);
      expect(t.fertility).toBeLessThanOrEqual(1);
      expect(t.moisture).toBeGreaterThanOrEqual(0);
      expect(t.moisture).toBeLessThanOrEqual(1);
      expect(t.forestDensity).toBeGreaterThanOrEqual(0);
      expect(t.forestDensity).toBeLessThanOrEqual(1);
      expect(t.forestAge).toBeGreaterThanOrEqual(0);
      expect(t.forestAge).toBeLessThanOrEqual(1);
      expect(['none', 'stone', 'iron']).toContain(t.deposit);
    }
  });

  it('has rivers', () => {
    const world = generateWorld(42);
    expect(world.tiles.some((t) => t.river)).toBe(true);
    // rivers and lakes never overlap
    expect(world.tiles.every((t) => !(t.river && t.lake))).toBe(true);
  });

  it('has forests and forest age where there is forest', () => {
    const world = generateWorld(42);
    const forested = world.tiles.filter((t) => t.forestDensity > 0.2);
    expect(forested).not.toHaveLength(0);
    for (const t of forested) {
      expect(t.forestAge).toBeGreaterThan(0);
    }
    // water tiles are never forested
    expect(
      world.tiles.every((t) => t.terrain !== 'water' || t.forestDensity === 0),
    ).toBe(true);
  });

  it('has stone and iron deposits', () => {
    const world = generateWorld(42);
    expect(world.tiles.some((t) => t.deposit === 'stone')).toBe(true);
    expect(world.tiles.some((t) => t.deposit === 'iron')).toBe(true);
    // deposits never sit in water
    expect(
      world.tiles.filter((t) => t.deposit !== 'none').every((t) => t.terrain !== 'water'),
    ).toBe(true);
  });

  it('has meadows', () => {
    const world = generateWorld(42);
    expect(world.tiles.some((t) => t.meadow)).toBe(true);
    // meadows are never water and are lightly forested
    expect(
      world.tiles.every((t) => !t.meadow || (t.terrain !== 'water' && t.forestDensity < 0.25)),
    ).toBe(true);
  });

  it('fertility follows elevation: mid elevations are more fertile than extremes', () => {
    const world = generateWorld(42);
    const mid: number[] = [];
    const extreme: number[] = [];
    for (const t of world.tiles) {
      if (t.terrain === 'water') {
        continue;
      }
      if (t.elevation >= 0.35 && t.elevation <= 0.65) {
        mid.push(t.fertility);
      } else if (t.elevation <= 0.2 || t.elevation >= 0.8) {
        extreme.push(t.fertility);
      }
    }
    expect(mid.length).toBeGreaterThan(0);
    expect(extreme.length).toBeGreaterThan(0);
    const midMean = mid.reduce((a, b) => a + b, 0) / mid.length;
    const extremeMean = extreme.reduce((a, b) => a + b, 0) / extreme.length;
    expect(midMean).toBeGreaterThan(extremeMean);
  });

  it('moisture is higher next to water than far from it', () => {
    const world = generateWorld(42);
    const near: number[] = [];
    const far: number[] = [];
    for (const t of world.tiles) {
      if (t.terrain === 'water') {
        continue;
      }
      const nextToWater = [-1, 0, 1]
        .flatMap((dx) => [-1, 0, 1].map((dy) => ({ dx, dy })))
        .some(({ dx, dy }) => {
          const n = world.getTile(t.x + dx, t.y + dy);
          return n !== undefined && n.terrain === 'water';
        });
      if (nextToWater) {
        near.push(t.moisture);
      } else if (t.x > 4 && t.x < WIDTH - 5 && t.y > 4 && t.y < HEIGHT - 5) {
        far.push(t.moisture);
      }
    }
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    const nearMean = near.reduce((a, b) => a + b, 0) / near.length;
    const farMean = far.reduce((a, b) => a + b, 0) / far.length;
    expect(nearMean).toBeGreaterThan(farMean);
  });
});
