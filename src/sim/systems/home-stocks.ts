// Homes: by day, on the hour, each home running low sends someone to
// storage for more (home-stock.ts), and whoever wears a worn-out coat
// goes there for a new one (coats.ts). After movement and hauling, so whoever
// sets off takes its first step next tick, not a second one this tick.
import type { Entity } from '../ecs.js';
import { sendForCoats } from '../coats.js';
import type { TripGood } from '../haul.js';
import { dayPart } from '../scorer.js';
import { FOOD_POOL } from '../storage.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { holdsAny } from '../town-store.js';
import type { SimContext } from '../town-types.js';
import { storeRoomsOf } from './stores.js';

registerTownSystem({
  name: 'home-stocks',
  order: TICK_ORDER.homeStocks,
  create: (town) => ({
    name: 'home-stocks',
    onDay: (ctx: SimContext): void => {
      const left = town.households.clearEmptyHomes();
      ctx.economy.putBack(FOOD_POOL, left.food, 'pile');
      ctx.economy.putBack('firewood', left.firewood, 'pile');
    },
    onTick: (ctx: SimContext): void => {
      if (ctx.clock.ticks % 60 !== 0 || dayPart(ctx.clock.dayOfYear, ctx.clock.timeOfDay) !== 'work') return;
      const yard = (): Entity => town.ensureTownStockpile();
      const rooms = storeRoomsOf(town);
      const holds = (storage: Entity, good: TripGood): boolean => holdsAny(rooms.shelf(storage), good);
      town.households.sendForGoods((good) => town.inStore(good), yard, holds);
      sendForCoats(town.world, ctx.economy, yard, (storage) => holds(storage, 'clothing'));
    },
  }),
});
