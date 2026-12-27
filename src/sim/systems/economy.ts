/** The town economy, ticked every minute; its daily work runs at the day's turn. */
import { Building, isStanding } from '../building.js';
import { countCrews } from '../crews.js';
import { EconomySystem } from '../economy.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext, type SimSystem, type Staffing } from '../town-types.js';
import type { Town } from '../town.js';
import { townTable } from './food.js';

/** Drive the town economy every tick; its daily activity runs on day boundaries. */
class EconomyTickSystem implements SimSystem {
  readonly name = 'economy-tick';

  /** People at work this minute, by kind of workshop. */
  private readonly crews = new Map<string, number>();

  /** The town's workshops make goods only by its people's work (crews.ts). */
  constructor(private readonly town: Town) {
    town.economy.staffedBy((typeId) => this.crews.get(typeId) ?? 0);
  }

  onTick(ctx: SimContext): void {
    countCrews(this.town, this.crews);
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
    const { world, economy, clock, state, genealogy, households } = this.town;
    const table = townTable({ economy, clock, state, genealogy, households, tuning });
    const standing = world.query(Building).filter(([, b]) => isStanding(b.state));
    const first = [...economy.shortWorkshops(clock.season, state.population, table)].flatMap((typeId) =>
      standing.filter(([, b]) => b.typeId === typeId).map(([entity]) => entity),
    );
    return { urgency: STAFF_FIRST.workshops, first };
  }
}

registerTownSystem({ name: 'economy-tick', order: TICK_ORDER.economy, create: (town) => new EconomyTickSystem(town) });
