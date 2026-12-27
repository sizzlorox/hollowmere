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
/** Stringify a value for an error message. If the value's own `toString()`
 * throws, the validation failure is still reported as a RangeError instead of
 * escaping as a raw Error. */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return `<${typeof value}>`;
  }
}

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
    if (typeof min !== 'number' || typeof max !== 'number') {
      throw new RangeError(`rng: bounds must be numbers, got min=${safeString(min)} max=${safeString(max)}`);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError(`rng: bounds must be finite, got min=${safeString(min)} max=${safeString(max)}`);
    }
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new RangeError(`rng: bounds must be integers, got min=${safeString(min)} max=${safeString(max)}`);
    }
    if (max < min) {
      throw new RangeError(`rng: max (${safeString(max)}) must be >= min (${safeString(min)})`);
    }
    const range = max - min + 1;
    if (!Number.isFinite(range)) {
      throw new RangeError(`rng: bounds too far apart, got min=${safeString(min)} max=${safeString(max)}`);
    }
    return min + Math.floor(this.nextFloat() * range);
  }

  /** true with the given probability (default 0.5). */
  nextBoolean(probability = 0.5): boolean {
    return this.nextFloat() < probability;
  }

  /** Current state, for save/load snapshots. */
  getState(): [number, number, number, number] {
    return [this.s0, this.s1, this.s2, this.s3];
  }

  /** Restore state produced by getState(). Rejects invalid state. */
  setState(state: [number, number, number, number]): void {
    [this.s0, this.s1, this.s2, this.s3] = Xoshiro128StarStar.validateState(state);
  }

  /**
   * Validate a state vector: four finite 32-bit integers (signed or unsigned bit
   * pattern), not all zero. xoshiro128** with an all-zero state is degenerate
   * (produces only zeros). Every read of the (potentially hostile) state vector --
   * its length and each element -- is guarded so a throwing accessor surfaces as
   * RangeError instead of escaping as a raw Error. Returns a fresh array so the
   * caller assigns from validated values, never re-reading the hostile input.
   */
  public static validateState(
    state: [number, number, number, number],
  ): [number, number, number, number] {
    let length: number;
    try {
      length = state.length;
    } catch {
      throw new RangeError('rng: state length is unreadable');
    }
    if (!Array.isArray(state) || length !== 4) {
      throw new RangeError(
        `rng: state must be an array of four 32-bit integers, got ${safeString(state)}`,
      );
    }
    const words: number[] = [];
    for (let i = 0; i < length; i++) {
      let word: unknown;
      try {
        word = state[i];
      } catch {
        throw new RangeError(`rng: state word ${i} is unreadable`);
      }
      if (
        typeof word !== 'number' ||
        !Number.isFinite(word) ||
        !Number.isInteger(word) ||
        // A 32-bit bit pattern: signed int32 negatives or unsigned [0, 0xffffffff].
        word < -0x80000000 ||
        word > 0xffffffff
      ) {
        throw new RangeError(`rng: state words must be 32-bit integers, got ${safeString(word)}`);
      }
      words.push(word);
    }
    // xoshiro128** with an all-zero bit pattern is degenerate (produces only zeros).
    if (
      (words[0] >>> 0) === 0 &&
      (words[1] >>> 0) === 0 &&
      (words[2] >>> 0) === 0 &&
      (words[3] >>> 0) === 0
    ) {
      throw new RangeError('rng: state must not be all zeros');
    }
    return [words[0], words[1], words[2], words[3]] as [number, number, number, number];
  }

  private next(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5), 7), 9);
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
