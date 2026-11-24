/**
 * Worker-bundle harness for the M0 determinism test.
 *
 * Bundled with esbuild and executed in an isolated VM realm by
 * tests/determinism.test.ts. It mirrors the Web Worker boundary: the same sim source
 * (src/worker/index.ts), a separate realm, and the message-style API (init / tick /
 * getState). Node in this toolchain has no WHATWG `Worker`, so an isolated realm over
 * this boundary is the closest available equivalent of "the worker bundle" — same
 * source, separate state, no shared heap with the Node run.
 */
import { init, tick, getState } from '../src/worker/index.js';

export interface HollowmereWorkerApi {
  init: (seed: number) => void;
  tick: () => number;
  getState: () => unknown;
}

declare global {
  // eslint-disable-next-line no-var
  var __hollowmereWorker: HollowmereWorkerApi | undefined;
}

globalThis.__hollowmereWorker = { init, tick, getState };
