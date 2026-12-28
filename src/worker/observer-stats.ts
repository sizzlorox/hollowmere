/**
 * Statistics history for the observer's charts. A worker system samples the
 * town once per game month (population, food by type, average health and
 * mood, temperature, deaths by cause) and statsHistory() serves those samples
 * plus a live "now" sample and the council's current resource forecasts.
 *
 * Pure reads: sampling never mutates the settlement, climate or council, so
 * the simulation's outcome is identical with or without this module.
 */
import type { DeathCause } from '../sim/needs.js';
import type { ResourceForecast } from '../sim/council.js';
import type { SettlementRecord } from '../sim/settlement.js';
import { ITEM_TYPES } from '../sim/items.js';
import { TICKS_PER_DAY, DAYS_PER_MONTH, TICKS_PER_YEAR } from '../sim/config.js';
import { registerSystem } from './lifecycle.js';
import { ww } from './state.js';
import { townJobs, type TownJob } from './town-jobs.js';

/** One point-in-time reading of the town. */
export interface StatsSample {
  readonly tick: number;
  /** Months since world start (x axis of the monthly charts). */
  readonly monthIndex: number;
  readonly population: number;
  /** Food kg by type: 'store' (the town food store) plus every food item in
   *  the economy's stocks. */
  readonly foodByType: Readonly<Record<string, number>>;
  /** Stock (kg / units) of every resource the town board tracks; one missing
   *  here had none. */
  readonly stocks: Readonly<Record<string, number>>;
  /** Average health and mood of living villagers, 0..1 (null with no one alive). */
  readonly avgHealth: number | null;
  readonly avgMood: number | null;
  /** Air temperature, °C. */
  readonly temperature: number;
}

/** What the statistics panel reads. */
export interface StatsHistory {
  /** Monthly samples, oldest first, then a live sample for "now". */
  readonly samples: ReadonlyArray<StatsSample>;
  /** Current stock (kg / units) of every resource the town board tracks. */
  readonly stocks: Readonly<Record<string, number>>;
  /** The council's current forecast for every tracked resource. */
  readonly forecasts: ReadonlyArray<ResourceForecast>;
  /** Deaths by cause per completed year, then the year in progress; years
   *  count from 0 like the sim clock. */
  readonly deathsByYear: ReadonlyArray<{
    readonly year: number;
    readonly deaths: Readonly<Record<DeathCause, number>>;
  }>;
  /** Every job with its holders now, and the working-age villagers with no
   *  job; together the working population. */
  readonly jobs: ReadonlyArray<TownJob>;
  readonly labourers: number;
}

/** Food item ids, in data order, so every sample lists the same types. */
const FOOD_ITEMS: readonly string[] = [...ITEM_TYPES.values()].filter((t) => t.category === 'food').map((t) => t.id);

const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH;

let samples: StatsSample[] = [];
/** The settlement the samples belong to: a load() or init() swaps it, and the
 *  old world's history must not leak into the new one. */
let owner: unknown = null;

function ownSamples(): StatsSample[] {
  if (owner !== ww.settlement) {
    owner = ww.settlement;
    samples = [];
  }
  return samples;
}

/** Drop the history: a save was loaded. A load of this seed keeps the same
 *  settlement, and one of another seed samples the fresh town it is built on. */
export function restartStatsHistory(): void {
  samples = [];
}

/** Remember the history as it is; the returned function puts it back (a load
 *  that was rejected after another town's init() had started a new one). */
export function keepStatsHistory(): () => void {
  const kept = { owner, samples: [...samples] };
  return () => {
    ({ owner, samples } = kept);
  };
}

/** Read the town now. Throws before init(). */
export function sampleNow(): StatsSample {
  const settlement = ww.settlement;
  const climate = ww.climate;
  if (!settlement || !climate) {
    throw new Error('statsHistory: not initialized; call init() first');
  }
  const tick = settlement.getTickCount();
  const knowledge = settlement.getBoardKnowledge();
  const foodByType: Record<string, number> = { store: settlement.getFood() };
  for (const id of FOOD_ITEMS) {
    foodByType[id] = knowledge.stocks.get(id) ?? 0;
  }
  let alive = 0;
  let health = 0;
  let mood = 0;
  for (const v of settlement.getVillagers()) {
    if (v.dead) continue;
    alive++;
    health += v.health;
    mood += v.mood;
  }
  return {
    tick,
    monthIndex: Math.floor(tick / TICKS_PER_MONTH),
    population: settlement.getPopulation(),
    foodByType,
    stocks: Object.fromEntries(knowledge.stocks),
    avgHealth: alive > 0 ? health / alive : null,
    avgMood: alive > 0 ? mood / alive : null,
    temperature: climate.snapshot().temperature,
  };
}

/** Monthly history, a live sample, council forecasts and deaths by year. */
export function statsHistory(): StatsHistory {
  const settlement = ww.settlement;
  const council = ww.council;
  if (!settlement || !council) {
    throw new Error('statsHistory: not initialized; call init() first');
  }
  const now = sampleNow();
  const monthly = ownSamples();
  const last = monthly[monthly.length - 1];
  const all = last && last.tick === now.tick ? [...monthly] : [...monthly, now];
  const snapshot = settlement.snapshot();
  const records: SettlementRecord[] = snapshot.records;
  // Elapsed years from ticks, as the settlement's year flush counts them
  // (Clock.year divides dayOfYear and so always reads 0).
  const year = Math.floor(snapshot.clock.ticks / TICKS_PER_YEAR);
  const knowledge = settlement.getBoardKnowledge();
  return {
    samples: all,
    stocks: Object.fromEntries(knowledge.stocks),
    forecasts: council.assess(knowledge),
    deathsByYear: [
      // Settlement records number completed years from 1; the clock (and the
      // charts' month axis) counts years from 0.
      ...records.map((r) => ({ year: r.year - 1, deaths: { ...r.deathsByCause } })),
      { year, deaths: settlement.getDeathsByCause() },
    ],
    ...townJobs(settlement.agentView().world),
  };
}

registerSystem({
  name: 'observer-stats',
  // The founders as they arrive: the charts start at tick 0, not at the
  // month hook's first call (tick 1), and the opening week draws a line.
  onInit: () => {
    owner = ww.settlement;
    samples = [sampleNow()];
  },
  onMonth: () => {
    const now = sampleNow();
    const own = ownSamples();
    // The month hook fires on tick 1 too, still month 0: the tick-0 sample
    // already stands for it.
    if (own.length > 0 && own[own.length - 1].monthIndex === now.monthIndex) return;
    own.push(now);
  },
});
