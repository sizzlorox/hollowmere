import { init, tick, getState } from '../../src/worker/index.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

export type SimState = ReturnType<typeof getState>;

/** Run the full worker sim for `years` game-years from a fresh seed and return its state. */
export function runYears(seed: number, years: number): SimState {
  init(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    tick();
  }
  return getState();
}
