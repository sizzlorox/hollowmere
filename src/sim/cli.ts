#!/usr/bin/env node
/**
 * Headless simulation CLI.
 *
 * `npm run sim -- --seed <n> --years <n>` runs the settlement without a renderer,
 * prints a yearly summary (population, births, deaths, food stock) and writes
 * `out/sim_<seed>_<years>.csv` with a header row and one row per simulated year.
 *
 * Pure TypeScript, no DOM: the same simulation source runs headless in Node.
 */
import { init, tick, yearlyRecords, world } from '../worker/index.js';
import { TICKS_PER_YEAR } from './config.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Args {
  seed: number;
  years: number;
}

function parseArgs(argv: string[]): Args {
  let seed = 7;
  let years = 1;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--seed') {
      seed = Number(argv[++i]);
    } else if (arg === '--years') {
      years = Number(argv[++i]);
    } else if (arg.startsWith('--seed=')) {
      seed = Number(arg.slice('--seed='.length));
    } else if (arg.startsWith('--years=')) {
      years = Number(arg.slice('--years='.length));
    }
  }
  if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
    throw new TypeError(`sim: --seed must be a non-negative integer, got ${seed}`);
  }
  if (!Number.isFinite(years) || years < 1 || Math.floor(years) !== years) {
    throw new TypeError(`sim: --years must be a positive integer, got ${years}`);
  }
  return { seed, years };
}

async function main(): Promise<void> {
  const { seed, years } = parseArgs(process.argv.slice(2));

  init(seed);
  const w = world();
  const rivers = w.tiles.filter((t) => t.river).length;
  const lakes = w.tiles.filter((t) => t.lake).length;
  const forest = w.tiles.filter((t) => t.forestDensity > 0.2).length;
  const stone = w.tiles.filter((t) => t.deposit === 'stone').length;
  const iron = w.tiles.filter((t) => t.deposit === 'iron').length;
  const meadows = w.tiles.filter((t) => t.meadow).length;
  console.log(
    `worldgen: ${w.width}x${w.height} tiles, rivers=${rivers} lakes=${lakes} forest=${forest} stone=${stone} iron=${iron} meadows=${meadows}`,
  );
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    tick();
  }
  const records = yearlyRecords();

  // Yearly summary to stdout.
  console.log(`Hollowmere headless sim — seed ${seed}, ${years} year(s)`);
  console.log('year,population,births,deaths,food');
  for (const record of records) {
    console.log(
      `${record.year},${record.population},${record.births},${record.deaths},${Math.round(record.food)}`,
    );
  }

  // CSV output.
  mkdirSync('out', { recursive: true });
  const outPath = join('out', `sim_seed${seed}_years${years}.csv`);
  const lines = ['year,population,births,deaths,food', ...records.map((r) => `${r.year},${r.population},${r.births},${r.deaths},${Math.round(r.food)}`)];
  writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
  console.log(`wrote ${outPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
