/** Which food leaves the town store first: whatever would rot soonest. */
import simData from '../../data/sim.json';
import { TABLE_CROPS } from './crops.js';
import { ITEM_TYPES, spoilageRatePerTick } from './items.js';

/** The part of the economy's store that food is drawn from. */
export interface FoodStore {
  getStock(id: string): number;
  /** Take up to `kg` of `id`; returns the kg taken. */
  withdraw(id: string, kg: number): number;
}

/** Item ids a starving town eats from its stores (data/sim.json items, edible). */
export const EDIBLE_IDS: readonly string[] = [...ITEM_TYPES.values()].filter((t) => t.edible).map((t) => t.id);

const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
/** What the fisher's and forager's huts bring in (data/sim.json gathering). */
const FRESH_IDS: readonly string[] = Object.keys(simData.gathering.huts).map((hut) => PRODUCTS[hut]);

/** Take up to `kg` of the foods `ids` out of `store`, soonest to rot in
 *  `season` first. Returns the kg taken. */
export function drawSoonestToRot(store: FoodStore, ids: readonly string[], kg: number, season: number): number {
  if (!Number.isFinite(kg) || kg <= 0) return 0;
  const byRot = ids
    .filter((id) => store.getStock(id) > 0)
    .sort((a, b) => spoilageRatePerTick(b, season) - spoilageRatePerTick(a, season) || (a < b ? -1 : 1));
  let taken = 0;
  for (const id of byRot) {
    if (taken >= kg) break;
    taken += store.withdraw(id, kg - taken);
  }
  return taken;
}

/** The fresh part of a meal, or of what a home fetches, of `kg`: fish and wild
 *  food, which would only rot in store, up to `freshShare` of it, and each
 *  table crop (crops.ts) up to its own share. Returns the kg taken. */
export function drawFreshFood(store: FoodStore, kg: number, season: number): number {
  let taken = drawSoonestToRot(store, FRESH_IDS, kg * simData.gathering.freshShare, season);
  for (const [crop, mealShare] of TABLE_CROPS) taken += store.withdraw(crop, kg * mealShare);
  return taken;
}
