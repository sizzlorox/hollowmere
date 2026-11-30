/**
 * M3 balance harness: run N seeds x M years headless with the town council
 * driving farm and house construction. Reports first-winter survival, the
 * share of seeds reaching 40+ people within the horizon, causes of death,
 * population/food curves, council decision counts and a full chronicle audit.
 *
 * Pure TypeScript, no DOM: the same Settlement source runs headless in Node.
 * Each seed is an independent Settlement + Council instance, so the run is
 * deterministic for a given seed list and trivially parallelisable across seeds.
 *
 * `npm run balance -- --seeds 50 --years 15`
 */
import { TICKS_PER_DAY, DAYS_PER_MONTH, TICKS_PER_YEAR } from './config.js';
import { Settlement } from './settlement.js';
import type { DeathCause } from './needs.js';
import type { DisasterType } from './disasters.js';
import { Council } from './council.js';

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type DeathCauseTally = Record<DeathCause, number>;

export interface PerSeedResult {
  seed: number;
  years: number;
  initialPopulation: number;
  initialFood: number;
  population: number; // final population
  survived: boolean; // population > 0 at end of the final year
  reached40: boolean; // population hit 40+ at any point within the horizon
  deathsByCause: DeathCauseTally;
  food: number; // final food stock
  farms: number; // final field count
  houses: number; // final house count
  councilDecisions: number; // total council decisions (projects + deferrals) across the run
  disasters: Record<DisasterType, number>; // natural disaster events by type
  collapsed: boolean; // population reached zero at any point
  recovered: boolean; // lost at least half its peak population, then ended alive
  chronicleEntries: number; // total chronicle entries (every decision has one)

  records: Array<{
    year: number;
    population: number;
    births: number;
    deaths: number;
    food: number;
    deathsByCause: DeathCauseTally;
  }>;
}

export interface BalanceReport {
  seeds: number;
  years: number;
  /** Fraction of seeds whose settlement survived the final year. */
  survivalRate: number;
  /** Fraction of seeds that reached 40+ people at any point within the horizon. */
  reached40Rate: number;
  survivedSeeds: number[];
  reached40Seeds: number[];
  perSeed: PerSeedResult[];
  /** Deaths by cause aggregated across every seed. */
  causesOfDeath: DeathCauseTally;
  /** Total council decisions across every seed. */
  totalCouncilDecisions: number;
  /** Total chronicle entries across every seed (must equal totalCouncilDecisions). */
  totalChronicleEntries: number;
  /** Natural disaster events by type across every seed. */
  disasterCensus: Record<DisasterType, number>;
  /** Seeds whose population reached zero at any point. */
  collapsedSeeds: number[];
  /** Seeds that lost at least half their peak population, then ended alive. */
  recoveredSeeds: number[];
}

const emptyTally = (): DeathCauseTally => {
  return {
    starvation: 0,
    cold: 0,
    thirst: 0,
    health: 0,
    oldAge: 0,
    infant: 0,
    fire: 0,
    disease: 0,
    famine: 0,
    storm: 0,
    flood: 0,
    wolf: 0,
    blight: 0,
    livestock: 0,
    accident: 0,
    other: 0,
  };
};

const sumTallies = (tallies: readonly DeathCauseTally[]): DeathCauseTally => {
  const sum = emptyTally();
  for (const tally of tallies) {
    for (const cause of Object.keys(sum) as DeathCause[]) {
      sum[cause] += tally[cause] ?? 0;
    }
  }
  return sum;
};

/** Run the settlement (with its council) for every seed and aggregate a deterministic report. */
export function runBalance(options: {
  seeds: readonly number[];
  years: number;
}): BalanceReport {
  const { seeds, years } = options;
  const perSeed: PerSeedResult[] = [];
  const causesOfDeath = emptyTally();
  const survivedSeeds: number[] = [];
  const reached40Seeds: number[] = [];
  const collapsedSeeds: number[] = [];
  const recoveredSeeds: number[] = [];
  const disasterCensus: Record<DisasterType, number> = {
    fire: 0,
    disease: 0,
    famine: 0,
    cold: 0,
    storm: 0,
    flood: 0,
    wolf: 0,
    blight: 0,
    livestock: 0,
    accident: 0,
  };
  let totalCouncilDecisions = 0;
  let totalChronicleEntries = 0;

  for (const seed of seeds) {
    const settlement = new Settlement(seed);
    const council = new Council(seed);
    const initialPopulation = settlement.getPopulation();
    const initialFood = settlement.getFood();
    let councilDecisions = 0;
    let peakPopulation = initialPopulation;
    let minPopulation = initialPopulation;

    let lastCouncilMonth: { year: number; month: number } | null = null;

    for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
      settlement.tick();
      const tickCount = settlement.getTickCount();
      const day = Math.floor(tickCount / TICKS_PER_DAY);
      const year = Math.floor(tickCount / TICKS_PER_YEAR);
      const month = Math.floor(day / DAYS_PER_MONTH) % DAYS_PER_MONTH;
      const councilMonth = { year, month };
      if (
        !lastCouncilMonth ||
        councilMonth.year !== lastCouncilMonth.year ||
        councilMonth.month !== lastCouncilMonth.month
      ) {
        lastCouncilMonth = councilMonth;
        const knowledge = settlement.getBoardKnowledge();
        const forecasts = council.assess(knowledge);
        const problems = council.prioritise(forecasts, knowledge);
        const decisions = council.act(tickCount, knowledge, problems, null);
        councilDecisions += decisions.length;
        for (const decision of decisions) {
          if (decision.type === 'project' && decision.projectId) {
            settlement.applyProject(decision);
          }
        }
      }
      const pop = settlement.getPopulation();
      if (pop > peakPopulation) {
        peakPopulation = pop;
      }
      if (pop < minPopulation) {
        minPopulation = pop;
      }
    }


    const snap = settlement.snapshot();
    const records = [...snap.records];
    // Each year record holds that year's deaths (the settlement resets its tally at
    // the year boundary), so the run's tally is the sum over every year record.
    const causes = sumTallies(
      records.length > 0 ? records.map((r) => r.deathsByCause) : [settlement.getDeathsByCause()],
    );
    const population = settlement.getPopulation();
    const survived = population > 0;
    const reached40 = peakPopulation >= 40;
    const disasterEvents = settlement.getDisasterEvents();
    const disasters: Record<DisasterType, number> = {} as Record<DisasterType, number>;
    for (const type of [
      'fire',
      'disease',
      'famine',
      'cold',
      'storm',
      'flood',
      'wolf',
      'blight',
      'livestock',
      'accident',
    ] as const) {
      disasters[type] = disasterEvents.filter((e) => e.type === type).length;
    }
    const collapsed = minPopulation === 0;
    const recovered = peakPopulation > 0 && minPopulation <= peakPopulation / 2 && survived;
    const food = settlement.getFood();
    const chronicle = council.chronicle();

    if (survived) {
      survivedSeeds.push(seed);
    }
    if (reached40) {
      reached40Seeds.push(seed);
    }
    if (collapsed) {
      collapsedSeeds.push(seed);
    }
    if (recovered) {
      recoveredSeeds.push(seed);
    }
    for (const type of Object.keys(disasters) as DisasterType[]) {
      disasterCensus[type] += disasters[type];
    }
    for (const cause of Object.keys(causes) as DeathCause[]) {
      causesOfDeath[cause] += causes[cause];
    }
    totalCouncilDecisions += councilDecisions;
    totalChronicleEntries += chronicle.length;

    perSeed.push({
      seed,
      years,
      initialPopulation,
      initialFood,
      population,
      survived,
      reached40,
      disasters,
      collapsed,
      recovered,
      deathsByCause: { ...causes },
      food,
      farms: settlement.getFarms(),
      houses: settlement.getHouses(),
      councilDecisions,
      chronicleEntries: chronicle.length,
      records: records.map((r) => ({
        year: r.year,
        population: r.population,
        births: r.births,
        deaths: r.deaths,
        food: r.food,
        deathsByCause: { ...r.deathsByCause },
      })),
    });
  }

  const survivalRate = perSeed.length === 0 ? 0 : survivedSeeds.length / perSeed.length;
  const reached40Rate = perSeed.length === 0 ? 0 : reached40Seeds.length / perSeed.length;
  return {
    seeds: perSeed.length,
    years,
    survivalRate,
    reached40Rate,
    survivedSeeds,
    reached40Seeds,
    perSeed,
    causesOfDeath,
    totalCouncilDecisions,
    totalChronicleEntries,
    disasterCensus,
    collapsedSeeds,
    recoveredSeeds,
  };
}

/** CLI entry point: `tsx src/sim/balance.ts --seeds <n> --years <n>`. */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let seedCount = 50;
  let years = 15;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--seeds') {
      seedCount = Number(args[++i]);
    } else if (arg.startsWith('--seeds=')) {
      seedCount = Number(arg.slice('--seeds='.length));
    } else if (arg === '--years') {
      years = Number(args[++i]);
    } else if (arg.startsWith('--years=')) {
      years = Number(arg.slice('--years='.length));
    }
  }
  if (!Number.isFinite(seedCount) || seedCount < 1 || Math.floor(seedCount) !== seedCount) {
    throw new TypeError(`balance: --seeds must be a positive integer, got ${seedCount}`);
  }
  if (!Number.isFinite(years) || years < 1 || Math.floor(years) !== years) {
    throw new TypeError(`balance: --years must be a positive integer, got ${years}`);
  }

  const seeds = Array.from({ length: seedCount }, (_, i) => i);
  const report = runBalance({ seeds, years });

  // Human-readable summary to stdout.
  console.log(
    `Hollowmere balance — ${report.seeds} seed(s) x ${report.years} year(s), ` +
      `reached 40+: ${(report.reached40Rate * 100).toFixed(1)}% ` +
      `(${report.reached40Seeds.length}/${report.seeds}), ` +
      `survived: ${(report.survivalRate * 100).toFixed(1)}% ` +
      `(${report.survivedSeeds.length}/${report.seeds})`,
  );
  console.log(
    `council decisions: ${report.totalCouncilDecisions} total, ` +
      `chronicle entries: ${report.totalChronicleEntries} ` +
      `(audit: ${(report.totalChronicleEntries / Math.max(1, report.totalCouncilDecisions) * 100).toFixed(1)}% logged)`,
  );
  console.log(
    `causes of death (all seeds): ${Object.entries(report.causesOfDeath)
      .map(([cause, n]) => `${cause}=${n}`)
      .join(', ')}`,
  );
  console.log(
    `disaster census (all seeds): ${Object.entries(report.disasterCensus)
      .map(([t, n]) => `${t}=${n}`)
      .join(', ')} | ` +
      `collapsed=${report.collapsedSeeds.length} recovered=${report.recoveredSeeds.length}`,
  );

  const causeHeader = [
    'starvation',
    'cold',
    'thirst',
    'health',
    'oldAge',
    'infant',
    'fire',
    'disease',
    'famine',
    'storm',
    'flood',
    'wolf',
    'blight',
    'livestock',
    'accident',
    'other',
  ].join(',');
  console.log(`seed,population,reached40,survived,${causeHeader},food,farms,houses,councilDecisions`);
  for (const entry of report.perSeed) {
    console.log(
      `${entry.seed},${entry.population},${entry.reached40 ? 1 : 0},` +
        `${entry.survived ? 1 : 0},` +
        `${Object.values(entry.deathsByCause).join(',')}` +
        `,${Math.round(entry.food)},` +
        `${entry.farms},${entry.houses},${entry.councilDecisions}`,
    );
  }

  // Machine-readable report.
  mkdirSync('out', { recursive: true });
  const outPath = join('out', `balance_seed${seedCount}_years${years}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`wrote ${outPath}`);
}

if (import.meta.main) {
  await main();
}
