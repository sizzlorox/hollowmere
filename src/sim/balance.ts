/**
 * Balance harness: run N seeds x M years headless with the town council
 * driving farm and house construction. Reports first-winter survival (M2), the
 * share of seeds reaching 40+ people within the horizon (M3), causes of death,
 * population/food curves, council decision counts and a chronicle reason audit.
 * `--m1` instead runs the ecology with no settlers and charts its cycles (M1).
 *
 * Pure TypeScript, no DOM: the same Settlement source runs headless in Node.
 * Each seed is an independent Settlement + Council instance, so the run is
 * deterministic for a given seed list, and the CLI runs seeds in parallel on
 * worker threads (`--jobs`); the report is identical to a serial run.
 *
 * `npm run balance -- --seeds 50 --years 15`
 * `npm run balance -- --m1 --seeds 50 --years 20 --svg docs/devlog/m1-cycles.svg`
 */
import { TICKS_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from './config.js';
import { Settlement } from './settlement.js';
import type { DeathCause } from './needs.js';
import type { DisasterType } from './disasters.js';
import { Council } from './council.js';
import { generateWorld } from './worldgen.js';
import { buildSiteContext } from './site-context.js';
import {
  auditReasons,
  acceptanceLines,
  firstYearLosses,
  judgeM1,
  m1Summary,
  renderCyclesSvg,
  runEcologyBaseline,
  type M1Verdict,
} from './balance-report.js';

import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export type DeathCauseTally = Record<DeathCause, number>;

const CAUSES: readonly DeathCause[] = [
  'starvation', 'cold', 'thirst', 'health', 'oldAge', 'infant', 'fire', 'disease',
  'famine', 'storm', 'flood', 'wolf', 'blight', 'livestock', 'accident', 'other',
];
const DISASTERS: readonly DisasterType[] = [
  'fire', 'disease', 'famine', 'cold', 'storm', 'flood', 'wolf', 'blight', 'livestock', 'accident',
];

export interface PerSeedResult {
  seed: number;
  years: number;
  initialPopulation: number;
  initialFood: number;
  population: number; // final population
  survived: boolean; // population > 0 at end of the final year
  survivedFirstWinter: boolean; // population > 0 at the end of year one (the year ends with winter)
  reached40: boolean; // population hit 40+ at any point within the horizon
  yearReached40: number | null; // 1-indexed year in which population first hit 40+
  peakPopulation: number;
  deathsByCause: DeathCauseTally;
  food: number; // final food stock
  farms: number; // final field count
  houses: number; // final house count
  councilDecisions: number; // total council decisions (projects + deferrals) across the run
  disasters: Record<DisasterType, number>; // natural disaster events by type
  collapsed: boolean; // population reached zero at any point
  recovered: boolean; // lost at least half its peak population, then ended alive
  chronicleEntries: number; // total chronicle entries (every decision has one)
  decisionsWithReason: number; // chronicle entries carrying at least one non-blank reason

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
  /** Fraction of seeds alive at the end of year one, i.e. through the first winter (M2). */
  firstWinterSurvivalRate: number;
  /** Fraction of seeds that reached 40+ people at any point within the horizon (M3). */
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
  /** Chronicle entries with a logged reason (must equal totalCouncilDecisions). */
  totalDecisionsWithReason: number;
  /** Natural disaster events by type across every seed. */
  disasterCensus: Record<DisasterType, number>;
  /** Seeds whose population reached zero at any point. */
  collapsedSeeds: number[];
  /** Seeds that lost at least half their peak population, then ended alive. */
  recoveredSeeds: number[];
}

const tally = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** Run one seed's settlement (with its council) for `years` years. */
export function runSeed(seed: number, years: number): PerSeedResult {
  // The same generated world the worker builds, so the council can place buildings.
  const world = generateWorld(seed);
  const settlement = new Settlement(seed, world);
  const council = new Council(seed);
  const initialPopulation = settlement.getPopulation();
  const initialFood = settlement.getFood();
  let councilDecisions = 0;
  let peakPopulation = initialPopulation;
  let minPopulation = initialPopulation;
  let survivedFirstWinter = initialPopulation > 0;
  let yearReached40: number | null = initialPopulation >= 40 ? 1 : null;
  let lastCouncilMonth: { year: number; month: number } | null = null;

  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    settlement.tick();
    const tickCount = settlement.getTickCount();
    const day = Math.floor(tickCount / TICKS_PER_DAY);
    const year = Math.floor(tickCount / TICKS_PER_YEAR);
    const month = Math.floor(day / DAYS_PER_MONTH) % MONTHS_PER_YEAR;
    if (!lastCouncilMonth || year !== lastCouncilMonth.year || month !== lastCouncilMonth.month) {
      lastCouncilMonth = { year, month };
      const knowledge = settlement.getBoardKnowledge();
      const forecasts = council.assess(knowledge);
      const problems = council.prioritise(forecasts, knowledge);
      const decisions = council.act(tickCount, knowledge, problems, buildSiteContext(settlement, world));
      councilDecisions += decisions.length;
      for (const decision of decisions) {
        if (decision.type === 'project' && decision.projectId) {
          settlement.applyProject(decision);
        }
      }
    }
    const pop = settlement.getPopulation();
    peakPopulation = Math.max(peakPopulation, pop);
    minPopulation = Math.min(minPopulation, pop);
    if (yearReached40 === null && pop >= 40) {
      yearReached40 = Math.floor((tickCount - 1) / TICKS_PER_YEAR) + 1;
    }
    if (tickCount === TICKS_PER_YEAR) {
      survivedFirstWinter = pop > 0;
    }
  }

  const records = [...settlement.snapshot().records];
  // Each year record holds that year's deaths (the settlement resets its tally at
  // the year boundary), so the run's tally is the sum over every year record.
  const deathsByCause = tally(CAUSES);
  for (const r of records.length > 0 ? records.map((x) => x.deathsByCause) : [settlement.getDeathsByCause()]) {
    for (const cause of CAUSES) deathsByCause[cause] += r[cause] ?? 0;
  }
  const population = settlement.getPopulation();
  const survived = population > 0;
  const events = settlement.getDisasterEvents();
  const disasters = tally(DISASTERS);
  for (const type of DISASTERS) disasters[type] = events.filter((e) => e.type === type).length;
  const chronicle = council.chronicle();
  const audit = auditReasons(chronicle);
  return {
    seed,
    years,
    initialPopulation,
    initialFood,
    population,
    survived,
    survivedFirstWinter,
    reached40: peakPopulation >= 40,
    yearReached40,
    peakPopulation,
    disasters,
    collapsed: minPopulation === 0,
    recovered: peakPopulation > 0 && minPopulation <= peakPopulation / 2 && survived,
    deathsByCause,
    food: settlement.getFood(),
    farms: settlement.getFarms(),
    houses: settlement.getHouses(),
    councilDecisions,
    chronicleEntries: audit.entries,
    decisionsWithReason: audit.withReason,
    records: records.map((r) => ({
      year: r.year,
      population: r.population,
      births: r.births,
      deaths: r.deaths,
      food: r.food,
      deathsByCause: { ...r.deathsByCause },
    })),
  };
}

/** Aggregate per-seed results (in seed-list order) into a report. */
export function aggregate(perSeed: PerSeedResult[], years: number): BalanceReport {
  const causesOfDeath = tally(CAUSES);
  const disasterCensus = tally(DISASTERS);
  let totalCouncilDecisions = 0;
  let totalChronicleEntries = 0;
  let totalDecisionsWithReason = 0;
  for (const e of perSeed) {
    for (const c of CAUSES) causesOfDeath[c] += e.deathsByCause[c];
    for (const d of DISASTERS) disasterCensus[d] += e.disasters[d];
    totalCouncilDecisions += e.councilDecisions;
    totalChronicleEntries += e.chronicleEntries;
    totalDecisionsWithReason += e.decisionsWithReason;
  }
  const seedsWhere = (p: (e: PerSeedResult) => boolean): number[] => perSeed.filter(p).map((e) => e.seed);
  const rate = (n: number): number => (perSeed.length === 0 ? 0 : n / perSeed.length);
  const survivedSeeds = seedsWhere((e) => e.survived);
  const reached40Seeds = seedsWhere((e) => e.reached40);
  return {
    seeds: perSeed.length,
    years,
    survivalRate: rate(survivedSeeds.length),
    firstWinterSurvivalRate: rate(seedsWhere((e) => e.survivedFirstWinter).length),
    reached40Rate: rate(reached40Seeds.length),
    survivedSeeds,
    reached40Seeds,
    perSeed,
    causesOfDeath,
    totalCouncilDecisions,
    totalChronicleEntries,
    totalDecisionsWithReason,
    disasterCensus,
    collapsedSeeds: seedsWhere((e) => e.collapsed),
    recoveredSeeds: seedsWhere((e) => e.recovered),
  };
}

/** Run the settlement (with its council) for every seed and aggregate a deterministic report. */
export function runBalance(options: { seeds: readonly number[]; years: number }): BalanceReport {
  return aggregate(options.seeds.map((seed) => runSeed(seed, options.years)), options.years);
}

/**
 * Same report as runBalance, with seeds spread over `jobs` worker threads. Each
 * worker takes the next seed when it finishes one, so slow seeds don't stall a batch.
 */
export async function runBalanceParallel(options: {
  seeds: readonly number[];
  years: number;
  jobs: number;
  /** Called as each seed finishes (in completion order), e.g. for progress output. */
  onSeed?: (result: PerSeedResult) => void;
}): Promise<BalanceReport> {
  const { seeds, years } = options;
  const jobs = Math.max(1, Math.min(options.jobs, seeds.length));
  const results = new Array<PerSeedResult>(seeds.length);
  const self = new URL(import.meta.url);
  // A .ts source (tsx, vitest) needs the tsx loader inside the thread too.
  const execArgv = self.pathname.endsWith('.ts') ? ['--import', 'tsx'] : [];
  let next = 0;
  const runWorker = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(self, { workerData: { balanceYears: years }, execArgv });
      let current = -1;
      const feed = (): void => {
        if (next >= seeds.length) {
          void worker.terminate().then(() => resolve());
          return;
        }
        current = next++;
        worker.postMessage(seeds[current]);
      };
      worker.on('message', (result: PerSeedResult) => {
        results[current] = result;
        options.onSeed?.(result);
        feed();
      });
      worker.on('error', reject);
      worker.on('exit', (code) => {
        if (next < seeds.length || results[current] === undefined) {
          reject(new Error(`balance worker exited early (code ${code})`));
        }
      });
      feed();
    });
  await Promise.all(Array.from({ length: jobs }, runWorker));
  return aggregate(results, years);
}

if (!isMainThread && parentPort && typeof workerData?.balanceYears === 'number') {
  const port = parentPort;
  const years: number = workerData.balanceYears;
  port.on('message', (seed: number) => port.postMessage(runSeed(seed, years)));
}

function parseArgs(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) out[arg.slice(2, eq)] = arg.slice(eq + 1);
    else if (i + 1 < args.length && !args[i + 1].startsWith('--')) out[arg.slice(2)] = args[++i];
    else out[arg.slice(2)] = 'true';
  }
  return out;
}

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(n) || n < 1 || Math.floor(n) !== n) {
    throw new TypeError(`balance: --${name} must be a positive integer, got ${raw}`);
  }
  return n;
}

/** `--m1`: the ecology with no settlers, judged per seed, charted for the first seed. */
function mainM1(seedCount: number, years: number, svgPath: string | undefined): void {
  const verdicts: M1Verdict[] = [];
  console.log(`Hollowmere M1 ecology baseline — ${seedCount} seed(s) x ${years} year(s), no settlers`);
  for (let seed = 0; seed < seedCount; seed++) {
    const { samples } = runEcologyBaseline(seed, years);
    const verdict = judgeM1(samples);
    verdicts.push(verdict);
    console.log(`seed ${seed}: ${verdict.pass ? 'PASS' : 'FAIL'}`);
    for (const reason of verdict.reasons) console.log(`  ${reason}`);
    if (seed === 0) {
      console.log('  year | trees | rabbit | deer | boar | wolf   (month-end of each year)');
      for (let m = 11; m < samples.length; m += 12) {
        const s = samples[m];
        console.log(`  ${String((m + 1) / 12).padStart(4)} | ${s.trees} | ${s.animals.join(' | ')}`);
      }
      if (svgPath) {
        mkdirSync(dirname(svgPath), { recursive: true });
        writeFileSync(svgPath, renderCyclesSvg(samples, `seed ${seed}, ${years} years, monthly`), 'utf8');
        console.log(`  wrote ${svgPath}`);
      }
    }
  }
  console.log(m1Summary(verdicts));
}

/** CLI entry point: `tsx src/sim/balance.ts --seeds <n> --years <n> [--jobs <n>] [--m1 --svg <path>]`. */
async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  const seedCount = positiveInt('seeds', flags.seeds, 50);
  if (flags.m1) {
    mainM1(seedCount, positiveInt('years', flags.years, 20), flags.svg);
    return;
  }
  const years = positiveInt('years', flags.years, 15);
  const jobs = positiveInt('jobs', flags.jobs, availableParallelism());
  const seeds = Array.from({ length: seedCount }, (_, i) => i);
  const started = Date.now();
  const onSeed = (e: PerSeedResult): void =>
    console.error(`seed ${e.seed} done: peak ${e.peakPopulation}, year40 ${e.yearReached40 ?? '-'}, winter ${e.survivedFirstWinter ? 'ok' : 'lost'}`);
  const report = jobs > 1 ? await runBalanceParallel({ seeds, years, jobs, onSeed }) : runBalance({ seeds, years });

  console.log(
    `Hollowmere balance — ${report.seeds} seed(s) x ${report.years} year(s), ${jobs} job(s), ` +
      `${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  for (const line of [...acceptanceLines(report), firstYearLosses(report.perSeed).line]) console.log(line);
  const years40 = report.perSeed.flatMap((e) => (e.yearReached40 === null ? [] : [e.yearReached40]));
  console.log(
    `survived to year ${years}: ${(report.survivalRate * 100).toFixed(1)}% (${report.survivedSeeds.length}/${report.seeds}); ` +
      `median year reaching 40: ${years40.length ? [...years40].sort((a, b) => a - b)[Math.floor(years40.length / 2)] : 'n/a'}`,
  );
  console.log(`causes of death (all seeds): ${CAUSES.map((c) => `${c}=${report.causesOfDeath[c]}`).join(', ')}`);
  console.log(
    `disaster census (all seeds): ${DISASTERS.map((d) => `${d}=${report.disasterCensus[d]}`).join(', ')} | ` +
      `collapsed=${report.collapsedSeeds.length} recovered=${report.recoveredSeeds.length}`,
  );
  console.log('average population by year: ' +
    Array.from({ length: years }, (_, y) => {
      const pops = report.perSeed.map((e) => e.records[y]?.population ?? 0);
      return `${y + 1}:${(pops.reduce((a, b) => a + b, 0) / Math.max(1, pops.length)).toFixed(1)}`;
    }).join(' '));
  console.log(`seed,population,peak,yearReached40,survivedFirstWinter,survived,${CAUSES.join(',')},food,farms,houses,councilDecisions`);
  for (const e of report.perSeed) {
    console.log(
      `${e.seed},${e.population},${e.peakPopulation},${e.yearReached40 ?? ''},${e.survivedFirstWinter ? 1 : 0},` +
        `${e.survived ? 1 : 0},${CAUSES.map((c) => e.deathsByCause[c]).join(',')},` +
        `${Math.round(e.food)},${e.farms},${e.houses},${e.councilDecisions}`,
    );
  }

  mkdirSync('out', { recursive: true });
  const outPath = join('out', `balance_seed${seedCount}_years${years}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`wrote ${outPath}`);
}

if (isMainThread && import.meta.main) {
  await main();
}
