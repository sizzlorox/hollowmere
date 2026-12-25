/** The town economy, ticked every minute; its daily work runs at the day's turn. */
import { EconomySystem } from '../economy.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext, SimSystem } from '../town-types.js';
import { townTable } from './food.js';

/** Drive the town economy every tick; its daily activity runs on day boundaries. */
class EconomyTickSystem implements SimSystem {
  readonly name = 'economy-tick';
  onTick(ctx: SimContext): void {
    const { households, clock, state } = ctx;
    // Each home burns its own wood; only campers burn the store's.
    let hearthKg: number | undefined;
    if (ctx.dayChanged && households) {
      if (EconomySystem.heatingSeason(clock.season)) hearthKg = households.burnDay(state.population);
      else households.hearthsOut();
    }
    ctx.economy.tick(clock.ticks, clock.season, state.population, ctx.dayChanged, hearthKg, townTable(ctx));
  }
}

registerTownSystem({ name: 'economy-tick', order: TICK_ORDER.economy, create: () => new EconomyTickSystem() });
