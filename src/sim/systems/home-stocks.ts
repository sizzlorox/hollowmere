// Homes: by day, on the hour, each home running low sends someone to
// storage for more (home-stock.ts), and whoever wears a worn-out coat
// goes there for a new one (coats.ts). After movement and hauling, so whoever
// sets off takes its first step next tick, not a second one this tick.
import type { Entity } from '../ecs.js';
import { sendForCoats } from '../coats.js';
import { EDIBLE_IDS } from '../food-draw.js';
import type { HouseholdGood } from '../haul.js';
import { dayPart } from '../scorer.js';
import { FOOD_POOL } from '../storage.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext } from '../town-types.js';
import { leaveForTrip, storeRoomsOf } from './stores.js';

registerTownSystem({
  name: 'home-stocks',
  order: TICK_ORDER.homeStocks,
  create: (town) => ({
    name: 'home-stocks',
    onDay: (ctx: SimContext): void => {
      const left = town.households.clearEmptyHomes();
      ctx.state.food += ctx.economy.takeIn(FOOD_POOL, left.food);
      ctx.economy.putBack('firewood', left.firewood);
    },
    onTick: (ctx: SimContext): void => {
      if (ctx.clock.ticks % 60 !== 0 || dayPart(ctx.clock.dayOfYear, ctx.clock.timeOfDay) !== 'work') return;
      const yard = (): Entity => town.ensureTownStockpile();
      const rooms = storeRoomsOf(town);
      const holds = (storage: Entity, good: HouseholdGood): boolean => {
        const shelf = rooms.shelf(storage);
        return good === 'firewood' ? shelf.getStock(good) >= 1 : shelf.getStock(FOOD_POOL) >= 1 || EDIBLE_IDS.some((id) => shelf.getStock(id) >= 1);
      };
      const sent = town.households.sendForGoods((good) => town.inStore(good), yard, holds);
      const takeCoat = (): boolean => ctx.economy.getStock('clothing') >= 1 && ctx.economy.withdraw('clothing', 1) > 0;
      sent.push(...sendForCoats(town.world, ctx.economy.getStock('clothing'), takeCoat, yard, (storage) => rooms.shelf(storage).getStock('clothing') >= 1));
      for (const entity of sent) leaveForTrip(town, entity);
    },
  }),
});
