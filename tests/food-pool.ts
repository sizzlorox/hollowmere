/** The food pool in tests. It lies in the economy's books like any other good,
 *  in a save too, and SimState.food only reads it. */
import type { EconomyState, EconomySystem } from '../src/sim/economy.js';
import { FOOD_POOL } from '../src/sim/storage.js';

/** The town's food pool is now `kg`, all of it in the yard. */
export function setFoodPool(economy: EconomySystem, kg: number): void {
  economy.withdraw(FOOD_POOL, economy.getStock(FOOD_POOL));
  economy.putBack(FOOD_POOL, kg, 'pile');
}

/** The saved town `state` with a food pool of `kg`. */
export function withFoodPool<S extends { economy: EconomyState }>(state: S, kg: number): S {
  const others = state.economy.stocks.filter(([id]) => id !== FOOD_POOL);
  return { ...state, economy: { ...state.economy, stocks: [[FOOD_POOL, kg], ...others] } };
}
