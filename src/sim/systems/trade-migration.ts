/** Monthly trader visits and the council's intake of migrants. */
import simData from '../../../data/sim.json';
import { migrantIntake, type MigrantIntakeTuning } from '../migrant-intake.js';
import { admitSettlers } from '../town-people.js';
import { readNumberField } from '../town-save-read.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SavedPart, SimContext, SimSystem } from '../town-types.js';

/** Migrant group size, yearly cap and food reserve (data/sim.json migrant). */
const migrantTuning: MigrantIntakeTuning = simData.migrant;

class TradeAndMigrationSystem implements SimSystem {
  readonly name = 'trade-and-migration';
  /** Last calendar month processed, so month-boundary logic runs once per month. */
  private lastMonth = -1;
  /** Earliest month a new migrant group may be considered (cooldown between groups). */
  private nextMigrantMonth = 0;
  /** Migrant groups admitted this calendar year (capped by migrant.groupsPerYear). */
  private migrantsThisYear = 0;
  /** Trade and migrant decisions logged this run, drained by the settlement layer. */
  private readonly events: string[] = [];

  /** @param admit brings an admitted group into the town as villagers (Settlement.admitSettlers). */
  constructor(private readonly admit: (count: number, tick: number) => void) {}

  onInit(ctx: SimContext): void {
    this.lastMonth = ctx.clock.month;
  }

  onYear(ctx: SimContext): void {
    this.migrantsThisYear = 0;
    // Reset the intake cooldown relative to the new year's first month so
    // council consideration runs in every year, not only the first.
    this.nextMigrantMonth = ctx.clock.month;
  }

  onTick(ctx: SimContext): void {
    const month = ctx.clock.month;
    if (month === this.lastMonth) return;
    this.lastMonth = month;
    this.handleMonthChange(ctx);
  }

  private handleMonthChange(ctx: SimContext): void {
    const month = ctx.clock.month;
    const season = ctx.clock.season;
    const arrived = ctx.economy.traderVisit(season);
    if (arrived) {
      const seasonName = ['Spring', 'Summer', 'Autumn', 'Winter'][season] ?? 'Spring';
      this.events.push(`economy: trader arrived in ${seasonName} and bartered at the trading post`);
    }

    if (month >= this.nextMigrantMonth) {
      this.nextMigrantMonth = month + 2; // consider a new group every other month
      this.considerMigrants(ctx);
    }
  }

  private considerMigrants(ctx: SimContext): void {
    const groupSize = migrantTuning.groupSize;
    const { accept, reasons } = migrantIntake(
      {
        everSettled: ctx.genealogy.getVillagers().length > 0,
        population: ctx.state.population,
        housingCapacity: ctx.state.houses * ctx.tuning.houseCapacity,
        food: ctx.state.food,
        foodPerPersonPerDay: ctx.tuning.foodPerPersonPerDay,
        admittedThisYear: this.migrantsThisYear,
      },
      migrantTuning,
    );
    if (accept) {
      this.migrantsThisYear += 1;
      this.admit(groupSize, ctx.clock.ticks);
      const disease = ctx.economy.admitMigrants(groupSize);
      this.events.push(`economy: admitted ${groupSize} migrant(s); disease=${disease}`);
      if (disease) {
        ctx.disasters.seedDisease(1);
        this.events.push('economy: migrants introduced disease');
      }
    } else {
      this.events.push(`economy: refused ${groupSize} migrant(s) — ${reasons.join('; ')}`);
    }
  }

  /** Drain the trade/migrant decision log. */
  drainEvents(): string[] {
    const out = [...this.events];
    this.events.length = 0;
    return out;
  }

  /** The month cooldown and the annual intake cap, so a restored town keeps the
   *  same intake budget a continuous run would have. */
  readonly saved: SavedPart = {
    key: 'tradeMigration',
    take: () => ({
      lastMonth: this.lastMonth,
      nextMigrantMonth: this.nextMigrantMonth,
      migrantsThisYear: this.migrantsThisYear,
    }),
    read: (value) => {
      if (typeof value !== 'object' || value === null) {
        throw new RangeError('settlement.setState: tradeMigration state is unreadable');
      }
      const lastMonth = readMonths(value, 'lastMonth');
      const nextMigrantMonth = readMonths(value, 'nextMigrantMonth');
      const migrantsThisYear = readMonths(value, 'migrantsThisYear');
      if (migrantsThisYear < 0) {
        throw new RangeError(
          `settlement.setState: tradeMigration.migrantsThisYear must be a non-negative integer, got ${migrantsThisYear}`,
        );
      }
      return () => Object.assign(this, { lastMonth, nextMigrantMonth, migrantsThisYear });
    },
  };
}

function readMonths(value: object, key: string): number {
  const n = readNumberField(value, key);
  if (!Number.isInteger(n)) throw new RangeError(`settlement.setState: tradeMigration.${key} must be a finite integer, got ${n}`);
  return n;
}

registerTownSystem({
  name: 'trade-and-migration',
  order: TICK_ORDER.tradeAndMigration,
  create: (town) => new TradeAndMigrationSystem((count, tick) => admitSettlers(town, count, tick)),
});
