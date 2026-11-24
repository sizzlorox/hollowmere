import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { init as nodeInit, tick as nodeTick, getState as nodeGetState } from '../src/worker/index.js';

const TICKS = 10_000;
const SEED = 42;

/** Hash of a full world state. getState() emits keys in a fixed order, so the hash is reproducible. */
function hashState(state: unknown): string {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

/** Node run: the worker module executed directly in this process. */
function runNode(seed: number, ticks: number): unknown {
  nodeInit(seed);
  for (let t = 0; t < ticks; t++) {
    nodeTick();
  }
  return nodeGetState();
}

/** Worker-bundle run: the same worker source bundled into an isolated VM realm. */
const testsDir = dirname(fileURLToPath(import.meta.url));
const runnerSource = readFileSync(join(testsDir, 'determinism.worker.ts'), 'utf8');
const bundledWorker = buildSync({
  stdin: { contents: runnerSource, resolveDir: testsDir, loader: 'ts' },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2020',
  logLevel: 'silent',
}).outputFiles![0].text;
const realm = createContext({});
runInContext(bundledWorker, realm);

function runWorkerBundle(seed: number, ticks: number): unknown {
  const api = realm.__hollowmereWorker as {
    init: (seed: number) => void;
    tick: () => number;
    getState: () => unknown;
  } | undefined;
  if (!api) {
    throw new Error('worker bundle did not expose __hollowmereWorker');
  }
  api.init(seed);
  for (let t = 0; t < ticks; t++) {
    api.tick();
  }
  return api.getState();
}

describe('M0 determinism: identical state hash after 10,000 ticks', () => {
  it('is deterministic in Node: same seed gives the same hash across runs', () => {
    expect(hashState(runNode(SEED, TICKS))).toBe(hashState(runNode(SEED, TICKS)));
  });

  it('is deterministic in the worker bundle: same seed gives the same hash across runs', () => {
    expect(hashState(runWorkerBundle(SEED, TICKS))).toBe(hashState(runWorkerBundle(SEED, TICKS)));
  });

  it('agrees between Node and the worker bundle', () => {
    expect(hashState(runNode(SEED, TICKS))).toBe(hashState(runWorkerBundle(SEED, TICKS)));
  });

  it('is sensitive to the seed: a different seed produces a different hash', () => {
    expect(hashState(runNode(SEED, TICKS))).not.toBe(hashState(runNode(SEED + 1, TICKS)));
  });
});
