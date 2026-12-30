/** Which food leaves the town store first: whatever would rot soonest. */
import simData from '../../data/tuning.js';
import { TABLE_CROPS } from './crops.js';
import { ITEM_TYPES, itemType, spoilageRatePerTick } from './items.js';

/** The part of the economy's store that food is drawn from. */
export interface FoodStore {
  getStock(id: string): number;
  /** Take up to `kg` of `id`; returns the kg taken. */
  withdraw(id: string, kg: number): number;
}

/** Item ids a starving town eats from its stores (data/tuning.ts items, edible). */
export const EDIBLE_IDS: readonly string[] = [...ITEM_TYPES.values()].filter((t) => t.edible).map((t) => t.id);

const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
/** What the fisher's and forager's huts bring in (data/tuning.ts gathering). */
const FRESH_IDS: readonly string[] = Object.keys(simData.gathering.huts).map((hut) => PRODUCTS[hut]);

/** The kilos of a meal in a kilo of each food: solid food fills a meal by its
 *  weight, thin food (milk) by its calories. */
const MEAL_SHARE: ReadonlyMap<string, number> = new Map(
  EDIBLE_IDS.map((id) => {
    const { calories, weightKg } = itemType(id);
    return [id, Math.min(1, calories / weightKg / simData.settlement.mealCaloriesPerKg)];
  }),
);
const mealShare = (id: string): number => MEAL_SHARE.get(id) ?? 1;

/** The kilos of meals in the edible stocks of `store`. */
export const mealKgIn = (store: Pick<FoodStore, 'getStock'>): number =>
  EDIBLE_IDS.reduce((total, id) => total + store.getStock(id) * mealShare(id), 0);

/** Take up to `kg` of meals of the foods `ids` out of `store`, soonest to rot
 *  in `season` first. Returns the kg of meals taken. */
export function drawSoonestToRot(store: FoodStore, ids: readonly string[], kg: number, season: number): number {
  if (!Number.isFinite(kg) || kg <= 0) return 0;
  const byRot = ids
    .filter((id) => store.getStock(id) > 0)
    .sort((a, b) => spoilageRatePerTick(b, season) - spoilageRatePerTick(a, season) || (a < b ? -1 : 1));
  let taken = 0;
  for (const id of byRot) {
    if (taken >= kg) break;
    taken += store.withdraw(id, (kg - taken) / mealShare(id)) * mealShare(id);
  }
  return taken;
}

/** The fresh part of a meal, or of what a home fetches, of `kg`: fish and wild
 *  food, which would only rot in store, up to `freshShare` of it, and each
 *  table crop (crops.ts) up to its own share. Returns the kg taken. */
export function drawFreshFood(store: FoodStore, kg: number, season: number): number {
  let taken = drawSoonestToRot(store, FRESH_IDS, kg * simData.gathering.freshShare, season);
  for (const [crop, share] of TABLE_CROPS) taken += drawSoonestToRot(store, [crop], kg * share, season);
  return taken;
}
