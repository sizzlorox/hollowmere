/** Building sites, stage by stage, under the day's weather. */
import { TICKS_PER_DAY } from '../config.js';
import { buildingFrozen, type Weather } from '../construction.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext } from '../town-types.js';
import type { Town } from '../town.js';

/** Weather snapshot for the construction system, computed once per game day. */
export function constructionWeather(town: Town, ctx: SimContext): Weather {
  const day = Math.floor(ctx.clock.ticks / TICKS_PER_DAY);
  if (day !== town.constructionWeatherDay) {
    town.constructionWeatherDay = day;
    const season = ctx.clock.season;
    const phase = (2 * Math.PI * (day % 360 - 135)) / 360;
    let temperature =
      6 + 12 * Math.cos(phase) + (town.weatherRng.nextFloat() - 0.5) * 8;
    const tMin = [-20, -5, -5, -20][season] ?? -20;
    const tMax = [24, 34, 34, 24][season] ?? 24;
    temperature = Math.min(tMax, Math.max(tMin, temperature));
    let precipitation = 0;
    const precipChance = [0.4, 0.3, 0.4, 0.5][season] ?? 0;
    if (town.weatherRng.nextFloat() < precipChance) {
      precipitation = town.weatherRng.nextFloat() * 6;
    }
    town.constructionTemperature = temperature;
    town.constructionPrecipitation = precipitation;
  }
  return town.lastConstructionWeather();
}

registerTownSystem({
  name: 'construction',
  order: TICK_ORDER.construction,
  create: (town) => ({
    name: 'construction',
    onTick: (ctx: SimContext): void => {
      const weather = constructionWeather(town, ctx);
      town.construction.tick(town.world, weather);
      // The day's weather is drawn after midnight's job round: when frost
      // sets in or lifts, the next tick assigns jobs again, just as the
      // first tick of a town loaded here does.
      if (buildingFrozen(weather) !== town.jobsFrozen) town.jobsHour = -1;
      // Once a day the economy learns which workshops stand (active or
      // damaged), so a finished smithy smiths and a burned one stops.
      if (ctx.dayChanged) town.economy.setBuildingCounts(town.workingBuildingCounts());
    },
  }),
});
