/** Civic buildings (civic.ts) act once a day, before skills reads the gathering
 *  place and the burial mood penalty they set. */
import { TICKS_PER_DAY } from '../config.js';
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
      const stocks = new Map<string, number>([['food', ctx.state.food]]);
      for (const [id, qty] of town.economy.getStocks()) stocks.set(id, qty);
      town.civic.onDay(town.world, {
        tick: ctx.clock.ticks,
        day: Math.floor(ctx.clock.ticks / TICKS_PER_DAY),
        stocks,
        dead: deadCount(town),
      });
    },
    board: () => ({ children: childCount(town), dead: deadCount(town), bridgeSite: town.bridgeSite }),
  }),
});
