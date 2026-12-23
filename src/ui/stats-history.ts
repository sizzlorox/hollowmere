/** Reading the worker's town history, shared by the statistics providers. */
import { TICKS_PER_DAY, DAYS_PER_MONTH } from '../sim/config.js';
import type { SimBindings, StatsHistory, StatsSample } from './types.js';

const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH;

/** The town's history, or null until the worker has answered. */
export function townHistory(sim: SimBindings): StatsHistory | null {
  const h = sim.statsHistory?.() ?? null;
  return h && h.samples.length > 0 ? h : null;
}

/** x position of a sample: fractional months since world start, so the live
 *  sample sits between monthly ones. */
export function sampleX(s: StatsSample): number {
  return s.tick / TICKS_PER_MONTH;
}
