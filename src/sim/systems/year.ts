/** The turn of the year: its record is closed and the counts start again. */
import { TICKS_PER_YEAR } from '../config.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { emptyDeathsByCause, type SimContext, type SimSystem } from '../town-types.js';

/** Flush the just-completed year's record and reset the per-year counters. */
class YearFlushSystem implements SimSystem {
  readonly name = 'year-flush';
  onYear(ctx: SimContext): void {
    const recordYear = ctx.state.completedYears + 1;
    ctx.state.records.push({
      year: recordYear,
      population: ctx.state.population,
      births: ctx.state.birthsThisYear,
      deaths: ctx.state.deathsThisYear,
      food: Math.max(0, ctx.state.food),
      deathsByCause: { ...ctx.state.deathsByCause },
    });
    const elapsedYear = Math.floor(ctx.clock.ticks / TICKS_PER_YEAR);
    ctx.state.completedYears = elapsedYear;
    ctx.state.birthsThisYear = 0;
    ctx.state.deathsThisYear = 0;
    ctx.state.deathsByCause = emptyDeathsByCause();
  }
}

registerTownSystem({ name: 'year-flush', order: TICK_ORDER.yearFlush, create: () => new YearFlushSystem() });
