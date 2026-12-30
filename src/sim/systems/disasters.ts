/** The day's weather and disasters, on a fire grid laid over the town. */
import simData from '../../../data/tuning.js';
import type { FloodReach } from '../disasters.js';
import { malnutritionShare } from '../needs.js';
import { floodOnGrid, layFireMap } from '../town-disasters.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext, SimSystem } from '../town-types.js';
import { daysToHarvest } from './food.js';

/** Advance the disaster system one game day and apply its effects to the settlement. */
class DisastersDaySystem implements SimSystem {
  readonly name = 'disasters-day';
  /** @param flood what a river in flood would reach of the town today, on the disaster grid. */
  constructor(private readonly flood: () => FloodReach | null) {}

  onDay(ctx: SimContext): void {
    if (ctx.state.population === 0) {
      // A collapsed town has no one to be affected; keep the clock ticking.
      return;
    }
    const dayOfYear = ctx.clock.dayOfYear;
    const season = ctx.clock.season;

    // Seasonal temperature with daily noise, clamped to seasonal bounds.
    const phase = (2 * Math.PI * (dayOfYear - 135)) / 360;
    const baseTemp = 6 + 12 * Math.cos(phase);
    let temperature = baseTemp + (ctx.weatherRng.nextFloat() - 0.5) * 8;
    // Cold snap: an occasional sharp winter temperature drop (climate data) that
    // can push the temperature below the cold-disaster threshold.
    if (season === 3 && ctx.weatherRng.nextFloat() < simData.climate.coldSnapProbability) {
      temperature -= simData.climate.coldSnapDrop;
    }
    const tMin = [-20, -5, -5, -20][season] ?? -20;
    const tMax = [24, 34, 34, 24][season] ?? 24;
    temperature = Math.min(tMax, Math.max(tMin, temperature));

    // Precipitation (mm) with a seasonal chance.
    const precipChance = [0.4, 0.3, 0.4, 0.5][season] ?? 0;
    const precipitation = ctx.weatherRng.nextFloat() < precipChance ? ctx.weatherRng.nextFloat() * 6 : 0;

    // Wind vector driving fire spread.
    const wind = {
      dx: ctx.weatherRng.nextFloat() * 2 - 1,
      dy: ctx.weatherRng.nextFloat() * 2 - 1,
    };

    const need = ctx.state.population * ctx.tuning.foodPerPersonPerDay;
    // What the town eats today, not whether its store is bare: a rationing
    // town is malnourished with grain still in the granary. The granary
    // counts too: FoodSystem eats it once the pool is bare.
    const stores = Math.max(0, ctx.state.food) + (ctx.households?.foodKg() ?? 0) + ctx.economy.famineFoodKg();
    const malnutrition = malnutritionShare(stores, need, daysToHarvest(dayOfYear));
    const capacity = ctx.state.houses * ctx.tuning.houseCapacity;
    const crowding = capacity > 0 ? Math.min(1, ctx.state.population / capacity) : 0;

    const inputs = {
      tick: ctx.clock.ticks,
      dayOfYear,
      season,
      temperature,
      precipitation,
      wind,
      foodStockKg: ctx.state.food,
      population: ctx.state.population,
      herdSize: ctx.economy.getTotalAnimals(),
      cropAcres: ctx.state.farms,
      wolfPop: ctx.state.wolfPop,
      hasHealer: ctx.economy.hasBuilding('herbalist'),
      hasQuarantine: ctx.economy.hasBuilding('herbalist'),
      hasMigrant: false,
      flood: this.flood(),
      malnutrition,
      crowding,
    };

    const outcome = ctx.disasters.advanceDay(inputs);
    ctx.applyDisasterEffects(outcome, malnutrition);
    for (const event of outcome.events) {
      ctx.recordDisasterEvent(event);
    }

    // Wolf population: breed in warm seasons, thin in winter.
    if (season === 3) {
      ctx.state.wolfPop = Math.max(0, ctx.state.wolfPop - 1);
    } else if (ctx.weatherRng.nextFloat() < 0.1) {
      ctx.state.wolfPop = Math.min(30, ctx.state.wolfPop + 1);
    }
  }
}

registerTownSystem({
  name: 'fire-map',
  order: TICK_ORDER.fireMap,
  create: (town) => ({ name: 'fire-map', onDay: () => layFireMap(town) }),
});
registerTownSystem({
  name: 'disasters-day',
  order: TICK_ORDER.disastersDay,
  create: (town) => new DisastersDaySystem(() => floodOnGrid(town)),
});
