/**
 * xoshiro128** 32-bit PRNG.
 *
 * Deterministic, fast, small: four 32-bit words of state per stream, all arithmetic on
 * plain JavaScript numbers (no bigint). One stream per simulation system (weather,
 * ecology, villagers, council, trade, migration, disasters) keeps each system's random
 * sequence independent and reproducible. Save/load serialises the four state words via
 * getState()/setState().
 *
 * Never uses Math.random; output depends only on the seed and the call sequence.
 */
const MASK = 0xffffffff;

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) & MASK;
}

function splitmix32(seed: number): number {
  let z = (seed + 0x9e3779b9) & MASK;
  z = ((z ^ (z >>> 16)) * 0x85ebca6b) & MASK;
  z = ((z ^ (z >>> 13)) * 0xc2b2ae35) & MASK;
  return (z ^ (z >>> 16)) & MASK;
}

export class Xoshiro128StarStar {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed: number) {
    let s = splitmix32(seed >>> 0);
    this.s0 = s;
    this.s1 = splitmix32(s + 1) & MASK;
    this.s2 = splitmix32(this.s1 + 1) & MASK;
    this.s3 = splitmix32(this.s2 + 1) & MASK;
    // xoshiro128** state must not be all zeros.
    if (this.s0 === 0 && this.s1 === 0 && this.s2 === 0 && this.s3 === 0) {
      this.s0 = 1;
    }
  }

  /** Next 32-bit unsigned value. */
  nextUint32(): number {
    return this.next() >>> 0;
  }

  /** Next floating point value in [0, 1) with 32-bit resolution. */
  nextFloat(): number {
    return (this.next() >>> 0) / 4294967296;
  }

  /** Next integer in the inclusive range [min, max]. */
  nextInt(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError(`rng: bounds must be finite, got min=${min} max=${max}`);
    }
    if (max < min) {
      throw new RangeError(`rng: max (${max}) must be >= min (${min})`);
    }
    return min + Math.floor(this.nextFloat() * (max - min + 1));
  }

  /** true with the given probability (default 0.5). */
  nextBoolean(probability = 0.5): boolean {
    return this.nextFloat() < probability;
  }

  /** Current state, for save/load snapshots. */
  getState(): [number, number, number, number] {
    return [this.s0, this.s1, this.s2, this.s3];
  }

  /** Restore state produced by getState(). */
  setState(state: [number, number, number, number]): void {
    [this.s0, this.s1, this.s2, this.s3] = state;
  }

  private next(): number {
    const result = (rotl(this.s1 * 5, 7) * 9) & MASK;
    const t = this.s1 << 9;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return result;
  }
}
