/**
 * The town's goods as its carriers handle them (haul.ts HaulSystem): what a
 * villager takes out of a storage, brings home, brings in, or carries over to
 * a storehouse.
 */
import { putOnCoat } from './coats.js';
import { drawFreshFood, drawSoonestToRot, EDIBLE_IDS } from './food-draw.js';
import type { TownStore } from './haul.js';
import { FOOD_POOL } from './storage.js';
import { storeRoomsOf } from './systems/stores.js';
import type { Town } from './town.js';

export function townStore(town: Town): Required<TownStore> {
  return {
    /** Take up to `kg` of `good` off the shelves of `source` (food: some of it
     *  fresh fish and wild food, then the pool, then the granary) for a
     *  villager to carry home. */
    withdraw(good, kg, source) {
      const shelf = storeRoomsOf(town).shelf(source);
      // Coats go out whole: half a coat in the books (a trade) dresses nobody.
      if (good === 'clothing') return shelf.getStock('clothing') >= 1 ? shelf.withdraw('clothing', 1) : 0;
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
      if (good === 'food') {
        if (stock) stock.foodKg += kg;
        else town.state.food += town.economy.takeIn(FOOD_POOL, kg);
      } else if (stock) stock.firewoodKg += kg;
      else town.economy.putBack('firewood', kg);
    },
    load: (typeId, quantity, source) => storeRoomsOf(town).shelf(source).withdraw(typeId, quantity),
    unload: (store, typeId, quantity) => storeRoomsOf(town).unload(store, typeId, quantity),
    /** The books count the work loads that come out of the land, by the
     *  system that wins them (SimSystem.booked). */
    received(typeId, quantity, source) {
      const booked = town.systems.ask('booked', typeId, quantity, source);
      if (booked !== undefined) town.economy.putBack(typeId, booked);
    },
  };
}
