import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { getState, init, load, save, tick } from '../src/worker/index.js';

const SEED = 42;
const TICKS = 1_000;

/** Hash of a full world state. getState() emits keys in a fixed order, so the hash is reproducible. */
function hashState(state: unknown): string {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

function runWorld(seed: number, ticks: number): void {
  init(seed);
  for (let t = 0; t < ticks; t++) {
    tick();
  }
}

/** A save file with a schema version newer than the current one, gzipped. */
function unsupportedVersionBytes(): Uint8Array {
  const file = { version: 42, state: {} as Record<string, unknown> };
  return gzipSync(Buffer.from(JSON.stringify(file), 'utf8'));
}

describe('save/load: versioned JSON + gzip', () => {
  it('is a lossless round-trip: save, load, save again, same state hash', async () => {
    runWorld(SEED, TICKS);
    const before = hashState(getState());

    const first = await save();
    expect(first).toBeInstanceOf(Uint8Array);
    expect(first.byteLength).toBeGreaterThan(0);

    await load(first);
    expect(hashState(getState())).toBe(before);

    // Save again after loading: the re-serialised save must round-trip identically.
    const second = await save();
    expect(second.byteLength).toBeGreaterThan(0);
    await load(second);
    expect(hashState(getState())).toBe(before);
  });

  it('rejects a save with an unsupported schema version', async () => {
    runWorld(7, 100);
    await expect(load(unsupportedVersionBytes())).rejects.toThrow(
      /unsupported save schema version/,
    );
  });
  it('rejects an old pre-M3 save (schema version 2, state without farms/houses)', async () => {
    runWorld(7, 100);
    const state = getState();
    // Strip the fields the M3 rework added to the serialised state.
    const { farms, houses, ...oldState } = state;
    const file = { version: 2, state: oldState };
    const bytes = gzipSync(Buffer.from(JSON.stringify(file), 'utf8'));
    await expect(load(bytes)).rejects.toThrow(/unsupported save schema version/);
  });

  it('rejects a corrupted gzip payload', async () => {
    runWorld(7, 100);
    await expect(load(new Uint8Array([0, 1, 2, 3]))).rejects.toThrow();
  });
});
