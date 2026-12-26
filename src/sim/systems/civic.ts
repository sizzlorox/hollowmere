/** Civic buildings (civic.ts) act once a day, before skills reads the gathering
 *  place and the burial mood penalty they set. */
import { TICKS_PER_DAY } from '../config.js';
import { FOOD_POOL } from '../storage.js';
import { childCount, deadCount } from '../town-board.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext } from '../town-types.js';

registerTownSystem({
  name: 'civic',
  order: TICK_ORDER.civic,
  create: (town) => ({
    name: 'civic',
    onTick: (ctx: SimContext): void => {
      if (!ctx.dayChanged) return;
      town.civic.onDay(town.world, {
        tick: ctx.clock.ticks,
        day: Math.floor(ctx.clock.ticks / TICKS_PER_DAY),
        stocks: new Map([[FOOD_POOL, 0], ...town.economy.getStocks()]), // an empty pool is news too
        dead: deadCount(town),
      });
    },
    board: () => ({ children: childCount(town), dead: deadCount(town), bridgeSite: town.bridgeSite }),
  }),
});
