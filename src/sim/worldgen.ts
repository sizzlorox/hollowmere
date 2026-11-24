/**
 * Procedural world generation, fully deterministic from the seed.
 *
 * Produces a 256x256 tilemap with:
 * - a heightmap (elevation), which drives fertility;
 * - rivers and lakes (water tiles);
 * - soil fertility and moisture per tile (moisture collects near water);
 * - forest density and age per tile;
 * - stone and iron deposits;
 * - meadows and wild-food patches.
 *
 * Every random choice comes from one seeded xoshiro128** stream, so the same
 * seed always yields the same world. No Math.random, no Date.now, no
 * iteration-order dependence. The same module runs in a Web Worker and
 * headless in Node.
 *
 * Temperature is not a tile field yet: the climate system (later milestone)
 * derives daily temperature from elevation plus the seasonal curve.
 */

import { Xoshiro128StarStar } from './rng.js';

export const WORLD_WIDTH = 256;
export const WORLD_HEIGHT = 256;

export type Terrain = 'grass' | 'dirt' | 'water';
export type Deposit = 'none' | 'stone' | 'iron';

export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly elevation: number;      // 0..1
  readonly terrain: Terrain;
  readonly river: boolean;
  readonly lake: boolean;
  readonly fertility: number;      // 0..1
  readonly moisture: number;       // 0..1
  readonly forestDensity: number;  // 0..1
  readonly forestAge: number;      // 0..1
  readonly deposit: Deposit;
  readonly meadow: boolean;
  readonly wildFood: boolean;
}

export interface World {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly tiles: ReadonlyArray<Tile>; // flat array, index y * width + x
  getTile(x: number, y: number): Tile | undefined;
}

const HASH_MOD = 4294967296;
/** Worldgen allocates several typed arrays sized width*height, so dimensions
 * are capped to keep memory bounded and reject absurd input up front instead
 * of hanging or exhausting memory. */
export const MAX_WORLD_DIMENSION = 4096;
/** Worldgen also caps the total tile count: each dimension may be within
 * MAX_WORLD_DIMENSION while width*height still allocates gigabytes
 * (4096x4096 = 16,777,216 tiles x several typed arrays plus one Tile object
 * each). 65,536 tiles is the default 256x256 world; nothing larger is needed. */
export const MAX_WORLD_TILES = 65_536;

/** 32-bit integer hash of (seed, a, b) mapped to [0, 1). Fully deterministic. */
function hashFloat(seed: number, a: number, b: number): number {
  let h = ((Math.imul(seed, 0x9e3779b9) ^ Math.imul(a, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35)) | 0);
  h = ((h ^ (h >>> 16)) * 0x85ebca6b) | 0;
  h = ((h ^ (h >>> 13)) * 0xc2b2ae35) | 0;
  h = h ^ (h >>> 16);
  return (h >>> 0) / HASH_MOD;
}

/** Octaved bilinear value noise in [0, 1]. All randomness from the seed. */
class ValueNoise {
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
  }

  /** Hash of one grid cell at one octave, in [-1, 1]. */
  private cell(cx: number, cy: number, octave: number): number {
    return (
      hashFloat(this.seed, cx ^ (octave * 0x9e3779b9), cy ^ (octave * 0x85ebca6b)) * 2 -
      1
    );
  }

  /**
   * Fractional Brownian motion over bilinearly interpolated cell values.
   * octaves, persistence, lacunarity, cellSize control the shape.
   */
  noise(
    x: number,
    y: number,
    octaves: number,
    persistence: number,
    lacunarity: number,
    cellSize: number,
  ): number {
    let sum = 0;
    let amp = 1;
    let maxAmp = 0;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      const scale = cellSize / freq;
      const fx = x / scale;
      const fy = y / scale;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;

      const v00 = this.cell(x0, y0, o);
      const v10 = this.cell(x0 + 1, y0, o);
      const v01 = this.cell(x0, y0 + 1, o);
      const v11 = this.cell(x0 + 1, y0 + 1, o);

      const vx0 = v00 + tx * (v10 - v00);
      const vx1 = v01 + tx * (v11 - v01);
      sum += (vx0 + ty * (vx1 - vx0)) * amp;

      maxAmp += amp;
      amp *= persistence;
      freq *= lacunarity;
    }
    return (sum / maxAmp + 1) / 2;
  }
}

/** Clamp a value to [0, 1]. */
function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
const DEPOSIT_STONE = 1;
const DEPOSIT_IRON = 2;

const dirsX = [-1, 1, 0, 0];
const dirsY = [0, 0, -1, 1];

function tileNeighbours(idx: number, width: number, height: number): number[] {
  const cx = idx % width;
  const cy = (idx - cx) / width;
  const out: number[] = [];
  for (let d = 0; d < 4; d++) {
    const nx = cx + dirsX[d];
    const ny = cy + dirsY[d];
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
      out.push(ny * width + nx);
    }
  }
  return out;
}

/**
 * Carve one river: start at the given tile, then repeatedly flow to the
 * steepest downhill neighbour until a local minimum. Occasionally widens by a
 * tile and may peter out into a marsh. Strictly downhill steps guarantee
 * termination.
 */
function flowRiver(
  rng: Xoshiro128StarStar,
  elevation: Float64Array,
  river: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
): void {
  let cx = startX;
  let cy = startY;
  for (let step = 0; step < 600; step++) {
    river[cy * width + cx] = 1;
    const curElev = elevation[cy * width + cx];

    // Occasional width: mark one neighbour that is not uphill.
    if (rng.nextFloat() < 0.35) {
      const nx = cx + rng.nextInt(-1, 1);
      const ny = cy + rng.nextInt(-1, 1);
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        const nIdx = ny * width + nx;
        if (river[nIdx] === 0 && elevation[nIdx] <= curElev + 0.05) {
          river[nIdx] = 1;
        }
      }
    }

    let bestIdx = -1;
    let bestElev = curElev;
    for (const n of tileNeighbours(cy * width + cx, width, height)) {
      const e = elevation[n];
      if (e < bestElev) {
        bestElev = e;
        bestIdx = n;
      }
    }
    if (bestIdx < 0) {
      return; // local minimum: river ends here
    }
    cx = bestIdx % width;
    cy = (bestIdx - cx) / width;
    if (rng.nextFloat() < 0.02) {
      return; // river peters out into a marsh
    }
  }
}

/** Generate the complete tilemap for one seed. */
export function generateWorld(
  seed: number,
  width: number = WORLD_WIDTH,
  height: number = WORLD_HEIGHT,
): World {
  if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
    let seedRepr: string;
    try {
      seedRepr = String(seed);
    } catch {
      seedRepr = `<${typeof seed}>`;
    }
    throw new RangeError(`worldgen: seed must be a finite non-negative integer, got ${seedRepr}`);
  }
  if (
    !Number.isInteger(width) ||
    width <= 0 ||
    !Number.isInteger(height) ||
    height <= 0
  ) {
    throw new RangeError(`worldgen: width and height must be positive integers`);
  }
  if (width > MAX_WORLD_DIMENSION || height > MAX_WORLD_DIMENSION) {
    throw new RangeError(
      `worldgen: width and height must not exceed ${MAX_WORLD_DIMENSION}, got width=${width} height=${height}`,
    );
  }
  if (width * height > MAX_WORLD_TILES) {
    throw new RangeError(
      `worldgen: width*height must not exceed ${MAX_WORLD_TILES} tiles, got width=${width} height=${height} (${width * height} tiles)`,
    );
  }

  const rng = new Xoshiro128StarStar(seed);
  // Decorrelated noise streams: terrain/ecology vs. mineral deposits.
  const noise = new ValueNoise(seed);
  const noiseB = new ValueNoise((seed * 2654435761) | 0);
  const size = width * height;

  // 1. Heightmap: broad hills from octaved value noise.
  const elevation = new Float64Array(size);
  for (let y = 0; y < height; y++) {
    const base = y * width;
    for (let x = 0; x < width; x++) {
      elevation[base + x] = noise.noise(x, y, 4, 0.5, 2, 48);
    }
  }

  // 2. Rivers: start on high ground, flow downhill.
  const river = new Uint8Array(size);
  const startCount = 4 + rng.nextInt(0, 4);
  for (let attempt = 0, starts = 0; attempt < startCount * 60 && starts < startCount; attempt++) {
    const x = rng.nextInt(0, width - 1);
    const y = rng.nextInt(0, height - 1);
    const idx = y * width + x;
    if (elevation[idx] > 0.55 && river[idx] === 0) {
      river[idx] = 1;
      starts += 1;
      flowRiver(rng, elevation, river, width, height, x, y);
    }
  }

  // 3. Lakes: flood low-lying depressions next to (or far from) rivers.
  const lake = new Uint8Array(size);
  const lakeCount = 1 + rng.nextInt(0, 3);
  for (let l = 0; l < lakeCount; l++) {
    let seedIdx = -1;
    for (let attempt = 0; attempt < 300 && seedIdx < 0; attempt++) {
      const x = rng.nextInt(0, width - 1);
      const y = rng.nextInt(0, height - 1);
      const idx = y * width + x;
      if (elevation[idx] < 0.4 && river[idx] === 0 && lake[idx] === 0) {
        seedIdx = idx;
      }
    }
    if (seedIdx < 0) {
      continue;
    }
    const waterLevel = elevation[seedIdx] + 0.1;
    const queue: number[] = [seedIdx];
    lake[seedIdx] = 1;
    for (let head = 0; head < queue.length && queue.length < 400; head++) {
      const idx = queue[head];
      for (const n of tileNeighbours(idx, width, height)) {
        if (lake[n] === 0 && river[n] === 0 && elevation[n] <= waterLevel) {
          lake[n] = 1;
          queue.push(n);
        }
      }
    }
  }

  // 4. Water mask.
  const water = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    water[i] = river[i] === 1 || lake[i] === 1 ? 1 : 0;
  }

  // 5. Moisture: distance from water, plus noise.
  const dist = new Int32Array(size);
  for (let i = 0; i < size; i++) {
    dist[i] = -1;
  }
  const flood: number[] = [];
  for (let i = 0; i < size; i++) {
    if (water[i] === 1) {
      dist[i] = 0;
      flood.push(i);
    }
  }
  for (let head = 0; head < flood.length; head++) {
    const idx = flood[head];
    const next = dist[idx] + 1;
    for (const n of tileNeighbours(idx, width, height)) {
      if (dist[n] < 0) {
        dist[n] = next;
        flood.push(n);
      }
    }
  }
  const moisture = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i - x) / width;
    let m = 1 - dist[i] / 20;
    if (m < 0) {
      m = 0;
    }
    m += noise.noise(x, y, 3, 0.5, 2, 30) * 0.25;
    moisture[i] = clamp01(m);
  }

  // 6. Fertility: bell curve on elevation (mid elevations most fertile),
  // boosted by moisture and noise.
  const fertility = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i - x) / width;
    const e = elevation[i];
    const elevComp = 1 - 4 * (e - 0.5) * (e - 0.5);
    let f = 0.45 * (elevComp > 0 ? elevComp : 0) + 0.35 * moisture[i];
    f += 0.15 * noise.noise(x, y, 3, 0.5, 2, 40);
    fertility[i] = clamp01(f);
  }

  // 7. Forest density and age, then meadows in clearings.
  const forestDensity = new Float64Array(size);
  const forestAge = new Float64Array(size);
  const meadow = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i - x) / width;
    if (water[i] === 1) {
      forestDensity[i] = 0;
      forestAge[i] = 0;
      continue;
    }
    const base =
      0.5 * moisture[i] + 0.25 * (1 - elevation[i]) + 0.25 * fertility[i];
    const n = noise.noise(x, y, 3, 0.6, 2, 24);
    let d = base * (0.6 + 0.8 * n);
    d = clamp01(d);
    forestDensity[i] = d;
    let age = d > 0.2 ? d * 0.5 + noise.noise(x, y, 2, 0.6, 2, 16) * 0.5 : 0;
    age = clamp01(age);
    forestAge[i] = age;
    if (d < 0.25 && fertility[i] > 0.35 && elevation[i] >= 0.15 && elevation[i] <= 0.85) {
      meadow[i] = 1;
    }
  }

  // 8. Stone and iron deposits, never in water.
  const dep = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if (water[i] === 1) {
      continue;
    }
    const x = i % width;
    const y = (i - x) / width;
    if (noiseB.noise(x, y, 2, 0.7, 2, 14) > 0.78) {
      dep[i] = DEPOSIT_STONE;
    } else if (noiseB.noise(x + 1001, y + 13, 2, 0.7, 2, 14) > 0.9) {
      dep[i] = DEPOSIT_IRON;
    }
  }

  // 9. Terrain: water, dirt patches, grass (meadows are grassy too).
  const terrain: Terrain[] = new Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i - x) / width;
    if (water[i] === 1) {
      terrain[i] = 'water';
    } else if (meadow[i] === 0 && noise.noise(x, y, 2, 0.7, 2, 20) > 0.72) {
      terrain[i] = 'dirt';
    } else {
      terrain[i] = 'grass';
    }
  }

  // 10. Wild-food patches: meadows and wet ground, in small clusters.
  const wildFood = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if (water[i] === 1) {
      continue;
    }
    if (meadow[i] === 1 || moisture[i] > 0.65) {
      if (rng.nextFloat() < 0.015) {
        wildFood[i] = 1;
        const below = i + width;
        const right = i + 1;
        if (
          below < size &&
          water[below] === 0 &&
          rng.nextFloat() < 0.4
        ) {
          wildFood[below] = 1;
        }
        if ((i % width) < width - 1 && water[right] === 0 && rng.nextFloat() < 0.4) {
          wildFood[right] = 1;
        }
      }
    }
  }

  // 11. Materialise tiles.
  const tiles: Tile[] = new Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i - x) / width;
    let deposit: Deposit;
    if (dep[i] === DEPOSIT_STONE) {
      deposit = 'stone';
    } else if (dep[i] === DEPOSIT_IRON) {
      deposit = 'iron';
    } else {
      deposit = 'none';
    }
    tiles[i] = {
      x,
      y,
      elevation: elevation[i],
      terrain: terrain[i],
      river: river[i] === 1,
      lake: lake[i] === 1,
      fertility: fertility[i],
      moisture: moisture[i],
      forestDensity: forestDensity[i],
      forestAge: forestAge[i],
      deposit,
      meadow: meadow[i] === 1,
      wildFood: wildFood[i] === 1,
    };
  }

  function getTile(x: number, y: number): Tile | undefined {
    if (x < 0 || x >= width || y < 0 || y >= height) {
      return undefined;
    }
    return tiles[y * width + x];
  }

  return {
    seed,
    width,
    height,
    tiles,
    getTile,
  };
}
