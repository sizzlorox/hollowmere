/**
 * The town's goods as its carriers handle them (haul.ts HaulSystem): what a
 * villager takes out of a storage, brings home, brings in, or carries over to
 * a storehouse.
 */
import { bookedUnits } from './booked-loads.js';
import { putOnCoat, takeCoat } from './coats.js';
import { drawFreshFood, drawSoonestToRot, EDIBLE_IDS, type FoodStore } from './food-draw.js';
import type { TownStore, TripGood } from './haul.js';
import { FOOD_POOL } from './storage.js';
import { storeRoomsOf } from './systems/stores.js';
import type { Town } from './town.js';

/** What a trip for `good` may draw on. */
const drawnFor = (good: TripGood): readonly string[] => (good === 'food' ? [FOOD_POOL, ...EDIBLE_IDS] : [good]);

/** Whether a trip for `good` finds any worth the walk on `shelf`. */
export const holdsAny = (shelf: FoodStore, good: TripGood): boolean =>
  drawnFor(good).some((id) => shelf.getStock(id) >= 1);

export function townStore(town: Town): Required<TownStore> {
  return {
    /** Take up to `kg` of `good` off the shelves of `source` (food: some of it
     *  fresh fish and wild food, then the pool, then the granary) for a
     *  villager to carry home. */
    withdraw(good, kg, source) {
      const shelf = storeRoomsOf(town).shelf(source);
      if (good === 'clothing') return takeCoat(shelf);
      if (good === 'firewood') return shelf.withdraw('firewood', kg);
      const { season } = town.clock;
      const fresh = drawFreshFood(shelf, kg, season);
      const fromPool = shelf.withdraw(FOOD_POOL, kg - fresh);
      return fresh + fromPool + drawSoonestToRot(shelf, EDIBLE_IDS, kg - fresh - fromPool, season);
    },
    /** Put a carried load in the home at `home`; back in the store when no one
     *  can live there any more (a house ruined on the way). A coat goes on its
     *  `carrier`'s back instead. */
    deposit(home, good, kg, carrier) {
      if (good === 'clothing') return putOnCoat(town.world, carrier);
      const stock = town.households.stockIn(home);
      if (!stock) this.giveBack(good, kg);
      else if (good === 'food') stock.foodKg += kg;
      else stock.firewoodKg += kg;
    },
    giveBack: (typeId, quantity) => void town.economy.putBack(typeId, quantity, 'pile'),
    load: (typeId, quantity, source) => storeRoomsOf(town).shelf(source).withdraw(typeId, quantity),
    unload: (store, typeId, quantity) => void town.economy.putBack(typeId, quantity, 'pile', store),
    /** The books count the work loads that come out of the land, by the
     *  system that wins them (SimSystem.booked). */
    received(typeId, quantity, source) {
      town.economy.putBack(typeId, bookedUnits(town, typeId, quantity, source) ?? 0, 'pile');
    },
  };
}
