/** Ageing, courtship, births and deaths, and an even spread of homes for them. */
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { rebuildLifecycleMap, reconcileLifecycle } from '../town-people.js';
import type { SimContext } from '../town-types.js';

registerTownSystem({
  name: 'lifecycle',
  order: TICK_ORDER.lifecycle,
  create: (town) => ({
    name: 'lifecycle',
    onInit: (_ctx: SimContext): void => {
      rebuildLifecycleMap(town, town.world);
    },
    onTick: (_ctx: SimContext): void => {
      // A mother conceives and gives birth only with a free slot in her own home,
      // so homes must be spread evenly over the living whenever anyone was born or
      // died (by any cause) or a house was added. Only the lifecycle reads homes.
      if (_ctx.state.population !== town.homesPopulation || _ctx.state.houses !== town.homesHouses) {
        town.rebalanceHomes();
      }
      const { births, deaths } = town.lifecycle.tick(town.world, _ctx.tick, {
        totalHouses: _ctx.state.houses,
        houseCapacity: _ctx.tuning.houseCapacity,
        population: _ctx.state.population,
        famine: _ctx.disasters.isFamine(),
        // Fewer conceptions on a thin store (lifecycle fertilityFoodFactor).
        foodReserveDays:
          Math.max(0, _ctx.state.food) / (Math.max(1, _ctx.state.population) * _ctx.tuning.foodPerPersonPerDay),
      });
      reconcileLifecycle(town, _ctx, births, deaths);
      if (births.length > 0 || deaths.length > 0) town.rebalanceHomes();
    },
  }),
});
