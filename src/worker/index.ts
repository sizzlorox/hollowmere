import { TICKS_PER_YEAR } from '../sim/config.js';

let tickCount = 0;

export function init(seed?: number, config?: unknown): { ticksPerYear: number } {
  if (seed !== undefined && !Number.isFinite(seed)) {
    throw new TypeError(`init: seed must be a finite number, got ${seed}`);
  }
  if (config !== undefined && (config === null || typeof config !== 'object')) {
    throw new TypeError(`init: config must be an object, got ${config}`);
  }
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  tickCount = 0;
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  // One game-minute tick.
  return ++tickCount;
}

export function state(): { tickCount: number } {
  return { tickCount };
}
