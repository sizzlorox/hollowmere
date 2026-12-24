/**
 * The town's books as its carriers use them (haul.ts HaulSystem): what a
 * villager takes out of the store, brings home, or brings in.
 */
import { putOnCoat } from './coats.js';
import { drawFreshFood } from './food-draw.js';
import type { TownStore } from './haul.js';
import { itemType } from './items.js';
import { gatheringOf } from './systems/gathering.js';
import { stoneworkOf } from './systems/stonework.js';
import type { Town } from './town.js';

export function townStore(town: Town): Required<TownStore> {
  return {
    /** Take up to `kg` of `good` out of the store (food: some of it
     *  fresh fish and wild food, then the pool, then the granary) for a
     *  villager to carry home. */
    withdraw(good, kg) {
      // Coats go out whole: half a coat in the books (a trade) dresses nobody.
      if (good === 'clothing') return town.economy.getStock('clothing') >= 1 ? town.economy.withdraw('clothing', 1) : 0;
      if (good === 'firewood') return town.economy.withdraw('firewood', kg);
      const fresh = drawFreshFood(town.economy, kg, town.clock.season);
      const fromPool = Math.min(town.state.food, kg - fresh);
      town.state.food -= fromPool;
      return fresh + fromPool + town.economy.drawFamineFood(kg - fresh - fromPool, town.clock.season);
    },
    /** Put a carried load in the home at `home`; back in the store when no one
     *  can live there any more (a house ruined on the way). A coat goes on its
     *  `carrier`'s back instead. */
    deposit(home, good, kg, carrier) {
      if (good === 'clothing') return putOnCoat(town.world, carrier);
      const stock = town.households.stockIn(home);
      if (good === 'food') {
        if (stock) stock.foodKg += kg;
        else town.state.food += kg;
      } else if (stock) stock.firewoodKg += kg;
      else town.economy.putBack('firewood', kg);
    },
    /** The books count the work loads that come out of the land: logs, each
     *  load a tree felled (systems/logging.ts), the quarry's stone
     *  (systems/stonework.ts), and the huts' fish and wild food, in kg like
     *  all food (systems/gathering.ts). */
    received(typeId, quantity, source) {
      if (typeId === 'log' && town.forest !== null) town.economy.putBack('log', quantity);
      else if (typeId === 'stone' && stoneworkOf(town)?.isQuarry(source)) town.economy.putBack('stone', quantity);
      else if (gatheringOf(town)?.isCatch(typeId, source)) town.economy.putBack(typeId, quantity * itemType(typeId).weightKg);
    },
  };
}
