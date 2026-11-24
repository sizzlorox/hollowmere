import { TICKS_PER_YEAR } from '../sim/config.js';

let tickCount = 0;

export function init(): { ticksPerYear: number } {
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  // One game-minute tick.
  return ++tickCount;
}

export function state(): { tickCount: number } {
  return { tickCount };
}
