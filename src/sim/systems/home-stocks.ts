// Homes: by day, on the hour, each home running low sends someone to
// storage for more (home-stock.ts), and whoever wears a worn-out coat
// goes there for a new one (coats.ts). After movement and hauling, so whoever
// sets off takes its first step next tick, not a second one this tick.
import type { Entity } from '../ecs.js';
import { sendForCoats } from '../coats.js';
import { MindComponent } from '../mind.js';
import { dayPart } from '../scorer.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { townStore } from '../town-store.js';
import type { SimContext } from '../town-types.js';
import { Movement } from '../villager.js';

registerTownSystem({
  name: 'home-stocks',
  order: TICK_ORDER.homeStocks,
  create: (town) => ({
    name: 'home-stocks',
    onDay: (ctx: SimContext): void => {
      const left = town.households.clearEmptyHomes();
      ctx.state.food += left.food;
      ctx.economy.putBack('firewood', left.firewood);
    },
    onTick: (ctx: SimContext): void => {
      if (ctx.clock.ticks % 60 !== 0 || dayPart(ctx.clock.dayOfYear, ctx.clock.timeOfDay) !== 'work') return;
      const yard = (): Entity => town.ensureTownStockpile();
      const sent = town.households.sendForGoods((good) => town.inStore(good), yard);
      const takeCoat = (): boolean => townStore(town).withdraw('clothing', 1) > 0;
      sent.push(...sendForCoats(town.world, ctx.economy.getStock('clothing'), takeCoat, yard));
      for (const entity of sent) {
        // Its old route starts where it no longer is once the trip is done,
        // and a worker's 'work at job' step ended on arrival: drop the route
        // and think again, so it walks back to work from its door.
        const move = town.world.getComponent(entity, Movement);
        if (move) Object.assign(move, new Movement());
        const mind = town.world.getComponent(entity, MindComponent);
        if (mind) mind.interrupted = true;
      }
    },
  }),
});
