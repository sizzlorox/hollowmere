/** Checking a saved economy before the town's own is touched. */
import { EconomySystem, type EconomyState } from './economy.js';

/** `value` tried out on a spare economy, so a bad one throws RangeError with the
 *  running town as it was. Undefined (no economy saved) keeps the running one. */
export function readEconomySave(value: unknown): EconomyState | undefined {
  if (value === undefined) return undefined;
  new EconomySystem(0).setState(value as EconomyState);
  return value as EconomyState;
}
