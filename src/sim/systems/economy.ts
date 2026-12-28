/** The town economy, ticked every minute; its daily work runs at the day's turn. */
import { isStanding } from '../building.js';
import { buildingsOf } from '../buildings-by-type.js';
import { crewIn, crewOf } from '../crews.js';
import { cropGrowthShare } from '../crop-growth.js';
import { EconomySystem, ORDINARY_YEAR, type Farming } from '../economy.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext, type SimSystem, type Staffing } from '../town-types.js';
import type { Town } from '../town.js';
import { townTable } from './food.js';

/** The town's fields: they lie under the land's climate and any cold snap, and
 *  field i is worked on the i-th field plot (ObservedTown.getFields). */
function farmingOf(town: Town): Farming {
  const { climate } = town;
  return {
    growthShare(dayOfYear) {
      if (climate === null) return ORDINARY_YEAR.growthShare(dayOfYear);
      const { temperature, soilMoisture } = climate.snapshot();
      return cropGrowthShare(temperature, soilMoisture);
    },
    frost(dayOfYear) {
      const frozen = climate === null ? ORDINARY_YEAR.frost(dayOfYear) : climate.snapshot().temperature <= 0;
      return frozen || (town.coldSnapC() ?? Infinity) <= 0;
    },
    handsOn(index) {
      const plot = buildingsOf(town.world, 'field')[index];
      // A field off the map has nowhere to stand and work: it is cut as it ripens.
      return plot === undefined ? ORDINARY_YEAR.handsOn(index) : crewOf(town, plot[0]);
    },
  };
}

/** Drive the town economy every tick; its daily activity runs on day boundaries. */
class EconomyTickSystem implements SimSystem {
  readonly name = 'economy-tick';

  /** The town's workshops make goods only by its people's work (crews.ts). */
  constructor(private readonly town: Town) {
    town.economy.staffedBy((typeId) => crewIn(town, typeId));
    town.economy.farmedBy(farmingOf(town));
  }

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

  /** Workshops whose goods run short, with something to work on, cannot stand
   *  empty: the town freezes with logs in the yard and nobody to split them. */
  staffing(): Staffing {
    const { world, economy, clock, state, genealogy, households, disasters } = this.town;
    const table = townTable({ economy, clock, state, genealogy, households, disasters, tuning });
    const first = [...economy.shortWorkshops(clock.season, state.population, table)].flatMap((typeId) =>
      buildingsOf(world, typeId)
        .filter(([, b]) => isStanding(b.state))
        .map(([entity]) => entity),
    );
    return { urgency: STAFF_FIRST.workshops, first };
  }
}

registerTownSystem({ name: 'economy-tick', order: TICK_ORDER.economy, create: (town) => new EconomyTickSystem(town) });
