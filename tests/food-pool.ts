/** The food pool in tests. It lies in the economy's books like any other good,
 *  and SimState.food only reads it. */
import type { EconomySystem } from '../src/sim/economy.js';
import { FOOD_POOL } from '../src/sim/storage.js';

/** The town's food pool is now `kg`, all of it in the yard. */
export function setFoodPool(economy: EconomySystem, kg: number): void {
  economy.withdraw(FOOD_POOL, economy.getStock(FOOD_POOL));
  economy.putBack(FOOD_POOL, kg, 'pile');
}

/** `rest` as a town state whose `food` is the pool of `economy`. */
export function stateWithPool<T extends object>(economy: EconomySystem, rest: T): T & { readonly food: number } {
  return Object.defineProperty(rest, 'food', { enumerable: true, get: () => economy.getStock(FOOD_POOL) }) as T & { readonly food: number };
}
