/**
 * M2 balance harness: run N seeds x M years headless and report first-winter
 * survival, causes of death, and population / food stock curves.
 *
 * Pure TypeScript, no DOM: the same Settlement source runs headless in Node.
 * Each seed is an independent Settlement instance, so the run is deterministic
 * for a given seed list and trivially parallelisable across seeds.
 *
 * `npm run balance -- --seeds 50 --years 1`
 */
import { Settlement } from './settlement.js';
import { TICKS_PER_YEAR } from './config.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface DeathCauseTally {
  starvation: number;
  cold: number;
  other: number;
}

export interface PerSeedResult {
  seed: number;
  years: number;
  initialPopulation: number;
  initialFood: number;
  population: number; // final population
  survived: boolean; // population > 0 at end of the final (first winter) year
  deathsByCause: DeathCauseTally;
  food: number; // final food stock
  records: Array<{
    year: number;
    population: number;
    births: number;
    deaths: number;
    food: number;
  }>;
}

export interface BalanceReport {
  seeds: number;
  years: number;
  /** Fraction of seeds whose settlement survived the final year (first winter). */
  survivalRate: number;
  survivedSeeds: number[];
  perSeed: PerSeedResult[];
  /** Deaths by cause aggregated across every seed. */
  causesOfDeath: DeathCauseTally;
}

const emptyTally = (): DeathCauseTally => ({ starvation: 0, cold: 0, other: 0 });

/** Run the settlement for every seed and aggregate a deterministic report. */
export function runBalance(options: {
  seeds: readonly number[];
  years: number;
}): BalanceReport {
  const { seeds, years } = options;
  const perSeed: PerSeedResult[] = [];
  const causesOfDeath = emptyTally();
  const survivedSeeds: number[] = [];

  for (const seed of seeds) {
    const settlement = new Settlement(seed);
    const initialPopulation = settlement.getPopulation();
    const initialFood = settlement.getFood();

    for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
      settlement.tick();
    }

    const snap = settlement.snapshot();
    const records = [...snap.records];
    // The year-boundary reset wipes the running counter on the final tick of the
    // run, so read the final completed year's per-cause tally from the last record.
    const causes =
      records.length > 0
        ? { ...records[records.length - 1].deathsByCause }
        : settlement.getDeathsByCause();
    const population = settlement.getPopulation();
    const survived = population > 0;
    const food = settlement.getFood();

    if (survived) {
      survivedSeeds.push(seed);
    }
    causesOfDeath.starvation += causes.starvation;
    causesOfDeath.cold += causes.cold;
    causesOfDeath.other += causes.other;

    perSeed.push({
      seed,
      years,
      initialPopulation,
      initialFood,
      population,
      survived,
      deathsByCause: { ...causes },
      food,
      records,
    });
  }

  const survivalRate = perSeed.length === 0 ? 0 : survivedSeeds.length / perSeed.length;
  return {
    seeds: perSeed.length,
    years,
    survivalRate,
    survivedSeeds,
    perSeed,
    causesOfDeath,
  };
}

/** CLI entry point: `tsx src/sim/balance.ts --seeds <n> --years <n>`. */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let seedCount = 50;
  let years = 1;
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
      `first-winter survival: ${(report.survivalRate * 100).toFixed(1)}% ` +
      `(${report.survivedSeeds.length}/${report.seeds})`,
  );
  console.log(
    `causes of death (all seeds): starvation=${report.causesOfDeath.starvation} ` +
      `cold=${report.causesOfDeath.cold} other=${report.causesOfDeath.other}`,
  );
  console.log('seed,population,survived,starvation,cold,other,food');
  for (const entry of report.perSeed) {
    console.log(
      `${entry.seed},${entry.population},${entry.survived ? 1 : 0},` +
        `${entry.deathsByCause.starvation},${entry.deathsByCause.cold},` +
        `${entry.deathsByCause.other},${Math.round(entry.food)}`,
    );
  }

  // Machine-readable report.
  mkdirSync('out', { recursive: true });
  const outPath = join('out', `balance_seed${seedCount}_years${years}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`wrote ${outPath}`);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
