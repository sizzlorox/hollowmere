import { TICKS_PER_YEAR } from '../sim/config.js';
import { Settlement, type SettlementRecord, type WorldState } from '../sim/settlement.js';

let settlement: Settlement | null = null;

/**
 * Headless simulation worker boundary. The same source runs in a Web Worker
 * (browser) and under Node (tests, `npm run sim`, `npm run balance`). No DOM.
 */
export function init(seed?: number, config?: unknown): { ticksPerYear: number } {
  if (seed !== undefined && !Number.isFinite(seed)) {
    throw new TypeError(`init: seed must be a finite number, got ${seed}`);
  }
  if (config !== undefined && (config === null || typeof config !== 'object')) {
    throw new TypeError(`init: config must be an object, got ${config}`);
  }
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  settlement = new Settlement(seed ?? 1);
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  if (!settlement) {
    throw new Error('tick: settlement not initialized; call init() first');
  }
  settlement.tick();
  return settlement.getTickCount();
}

export function state(): { tickCount: number } {
  if (!settlement) {
    throw new Error('state: settlement not initialized; call init() first');
  }
  return { tickCount: settlement.getTickCount() };
}

/** Completed yearly records (population, births, deaths, food). */
export function yearlyRecords(): SettlementRecord[] {
  if (!settlement) {
    throw new Error('yearlyRecords: settlement not initialized; call init() first');
  }
  return settlement.snapshot().records;
}

export function getState(): WorldState {
  if (!settlement) {
    throw new Error('getState: settlement not initialized; call init() first');
  }
  return settlement.getState();
}
