import { describe, it, expect } from 'vitest';
import { generateWorld, MAX_WORLD_DIMENSION, MAX_WORLD_TILES } from '../src/sim/worldgen.js';

describe('worldgen: invalid dimension rejection fuzz (edge cases & invalid input)', () => {
  // These pass the integer checks but would allocate gigabytes of typed arrays
  // (width*height tiles x several Float64Array/Uint8Array attributes). generateWorld
  // must reject them up front with RangeError instead of hanging or OOMing.
  const absurdDims: Array<[number, number, number]> = [
    [42, 100_000, 100_000],
    [42, 70_000, 1],
    [42, 1, 70_000],
    [42, 100_000, 256],
    [42, 256, 100_000],
    [7, MAX_WORLD_DIMENSION + 1, MAX_WORLD_DIMENSION + 1],
    [7, MAX_WORLD_DIMENSION + 1, 1],
    [7, 1, MAX_WORLD_DIMENSION + 1],
  ];

  for (const [seed, width, height] of absurdDims) {
    it(`throws RangeError for ${width}x${height} (seed ${seed})`, () => {
      expect(() => generateWorld(seed, width, height)).toThrow(RangeError);
    });
  }

  it('still generates at the maximum allowed dimension (thin world, fast)', () => {
    const world = generateWorld(42, MAX_WORLD_DIMENSION, 1);
    expect(world.width).toBe(MAX_WORLD_DIMENSION);
    expect(world.height).toBe(1);
    expect(world.tiles).toHaveLength(MAX_WORLD_DIMENSION);
    expect(world.getTile(MAX_WORLD_DIMENSION - 1, 0)?.x).toBe(MAX_WORLD_DIMENSION - 1);
    expect(world.getTile(MAX_WORLD_DIMENSION, 0)).toBeUndefined();
  });

  it('keeps generating normal worlds after rejecting absurd ones', () => {
    const a = generateWorld(42, MAX_WORLD_DIMENSION, 1);
    const b = generateWorld(42, 256, 256);
    expect(b.tiles).toHaveLength(256 * 256);
    expect(a.seed).toBe(42);
  });
});
describe('worldgen: invalid seed rejection (edge cases & invalid input)', () => {
  // The documented contract: a seed must be a finite non-negative integer and every
  // invalid seed is rejected with RangeError. The error message interpolates the seed,
  // so a value whose template-literal coercion throws (Symbol) must still yield
  // RangeError, not TypeError.
  const badSeeds: unknown[] = [
    NaN,
    Infinity,
    -Infinity,
    -1,
    0.5,
    1.5,
    '42',
    null,
    undefined,
    true,
    [],
    {},
    Symbol('x'),
    1n,
  ];

  for (const seed of badSeeds) {
    it(`throws RangeError for seed ${String(seed)}`, () => {
      expect(() => generateWorld(seed as number, 4, 4)).toThrow(RangeError);
    });
  }
  it('throws RangeError (not Error) when the seed\'s string coercion throws', () => {
    // The error message interpolates the seed, so a seed whose toString() throws
    // must still surface as RangeError, not a raw Error/TypeError.
    const badSeed = { toString: () => {
      throw new Error('seed toString throws');
    } } as unknown as number;
    expect(() => generateWorld(badSeed, 4, 4)).toThrow(RangeError);
  });

  it('still accepts zero and normal integer seeds', () => {
    expect(() => generateWorld(0, 4, 4)).not.toThrow();
    expect(() => generateWorld(42, 4, 4)).not.toThrow();
    expect(generateWorld(0, 4, 4).tiles).toHaveLength(16);
  });
});

describe('worldgen: total tile count cap (invalid input that passes the per-dimension check)', () => {
  // Each dimension is within MAX_WORLD_DIMENSION, but width*height tiles would
  // allocate several typed arrays plus one Tile object per tile, so these must
  // be rejected up front with RangeError instead of hanging or OOMing.
  const overTileCap: Array<[number, number, number]> = [
    [42, MAX_WORLD_DIMENSION, MAX_WORLD_DIMENSION], // 16,777,216 tiles
    [42, MAX_WORLD_DIMENSION, 17],                  // 69,632 tiles
    [42, 1024, 65],                                 // 66,560 tiles
  ];

  for (const [seed, width, height] of overTileCap) {
    it(`throws RangeError for ${width}x${height} (${width * height} tiles, seed ${seed})`, () => {
      expect(() => generateWorld(seed, width, height)).toThrow(RangeError);
    });
  }

  it('still generates at the tile-count boundary (MAX_WORLD_TILES tiles, thin world)', () => {
    const width = MAX_WORLD_DIMENSION;
    const height = Math.floor(MAX_WORLD_TILES / width); // 16
    const world = generateWorld(42, width, height);
    expect(world.width).toBe(width);
    expect(world.height).toBe(height);
    expect(world.tiles).toHaveLength(MAX_WORLD_TILES);
  });

  it('keeps generating normal worlds after rejecting over-cap worlds', () => {
    expect(() => generateWorld(42, MAX_WORLD_DIMENSION, MAX_WORLD_DIMENSION)).toThrow(RangeError);
    const world = generateWorld(42, 256, 256);
    expect(world.tiles).toHaveLength(256 * 256);
  });
});
