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
 * `npm run balance -- --seeds 50 --years 15 [--stop-when-decided]`
 * `npm run balance -- --seeds 50 --years 50 --jobs 4 --checkpoint out/run.jsonl` (resumable)
 * `npm run balance -- --seeds 50 --years 50 --checkpoint out/run.jsonl --report-only` (finished seeds only)
 * `npm run balance -- --m1 --seeds 50 --years 20 --svg docs/devlog/m1-cycles.svg`
 */
import { TICKS_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from './config.js';
import { Settlement } from './settlement.js';
import type { DeathCause } from './needs.js';
import type { DisasterType } from './disasters.js';
import { Council } from './council.js';
import { foundLand, liveDay, matureNear } from './land.js';
import { loggingOf } from './systems/logging.js';
import { generateWorld } from './worldgen.js';
import { buildSiteContext } from './site-context.js';
import {
  auditReasons,
  collapseAndRecovery,
  judgeM1,
  judgeM5,
  m1Summary,
  m2m3Decided,
  m4Snapshot,
  reached40Within,
  M4_YEAR,
  M5_YEARS,
  renderCyclesSvg,
  runEcologyBaseline,
  summaryLines,
  trackedResources,
  type M1Verdict,
  type M4Snapshot,
  type M5Verdict,
} from './balance-report.js';

import { createHash } from 'node:crypto';
import { appendFileSync,existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
  yearsRun: number; // years actually simulated: less than `years` when stopped once M2/M3 were decided
  initialPopulation: number;
  initialFood: number;
  population: number; // final population
  survived: boolean; // population > 0 at end of the final year
  survivedFirstWinter: boolean; // population > 0 at the end of year one (the year ends with winter)
  reached40: boolean; // population hit 40+ within M3_YEARS (15), whatever the horizon
  yearReached40: number | null; // 1-indexed year in which population first hit 40+
  peakPopulation: number;
  deathsByCause: DeathCauseTally;
  food: number; // final food stock
  farms: number; // final field count
  houses: number; // final house count
  /** Trees the loggers felled, and the mature trees near the camp (matureNear)
   *  at the start and the end. Absent in checkpoints from before logging. */
  forest?: { felled: number; nearStart: number; nearEnd: number };
  councilDecisions: number; // total council decisions (projects + deferrals) across the run
  disasters: Record<DisasterType, number>; // natural disaster events by type
  collapsed: boolean; // population reached zero at any point
  recovered: boolean; // crashed below half its running peak, then regrew (collapseAndRecovery)
  monthlyPopulation: number[]; // population at the start of each month
  monthlyStocks: Array<Record<string, number>>; // tracked resource stocks at the start of each month
  chainsFirstYear: Record<string, number>; // production chain -> 1-indexed year it first ran
  m4: M4Snapshot | null; // genealogy at the end of year min(M4_YEAR, years); null when the town died first
  m5: M5Verdict; // chains and resources over the first min(M5_YEARS, years) years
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
  /** Fraction of seeds that reached 40+ people within M3_YEARS (M3). */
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

/**
 * Run one seed's settlement (with its council) for `years` years. With
 * `stopWhenDecided`, stop as soon as the seed's M2 and M3 outcomes are fixed.
 */
export function runSeed(seed: number, years: number, opts: { stopWhenDecided?: boolean } = {}): PerSeedResult {
  // The same generated world the worker builds, so the council can place buildings.
  const world = generateWorld(seed);
  const land = foundLand(seed, world);
  const settlement = new Settlement(seed, world, { forest: land.ecology });
  const standingNearCamp = (): number => matureNear(land.ecology.treeStages(), world.width, settlement.getCamp());
  const nearStart = standingNearCamp();
  let landDay = 0;
  const council = new Council(seed);
  const initialPopulation = settlement.getPopulation();
  const initialFood = settlement.getFood();
  let councilDecisions = 0;
  let peakPopulation = initialPopulation;
  let minPopulation = initialPopulation;
  let survivedFirstWinter = initialPopulation > 0;
  let yearReached40: number | null = initialPopulation >= 40 ? 1 : null;
  let lastCouncilMonth: { year: number; month: number } | null = null;
  const monthlyPopulation: number[] = [];
  const monthlyStocks: Array<Record<string, number>> = [];
  const chainsFirstYear: Record<string, number> = {};
  const m4Year = Math.min(M4_YEAR, years);
  let m4: M4Snapshot | null = null;
  const tracked = trackedResources();
  // At the end of each 1-indexed year: date newly run chains, snapshot the genealogy for M4.
  const endOfYear = (completed: number): void => {
    for (const chain of settlement.getExercisedChains()) chainsFirstYear[chain] ??= completed;
    if (completed === m4Year && settlement.getPopulation() > 0) {
      m4 = m4Snapshot(settlement.getGenealogyRecords(), completed);
    }
  };

  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    settlement.tick();
    const tickCount = settlement.getTickCount();
    const day = Math.floor(tickCount / TICKS_PER_DAY);
    if (day !== landDay) {
      landDay = day;
      liveDay(land, settlement);
    }
    const year = Math.floor(tickCount / TICKS_PER_YEAR);
    const month = Math.floor(day / DAYS_PER_MONTH) % MONTHS_PER_YEAR;
    if (!lastCouncilMonth || year !== lastCouncilMonth.year || month !== lastCouncilMonth.month) {
      if (lastCouncilMonth && year !== lastCouncilMonth.year) endOfYear(year);
      lastCouncilMonth = { year, month };
      const knowledge = settlement.getBoardKnowledge();
      // The last tick lands on the first month after the horizon; it is not a month of the run.
      if (year < years) {
        monthlyPopulation.push(settlement.getPopulation());
        monthlyStocks.push(
          Object.fromEntries(tracked.map((r) => [r, Math.round((knowledge.stocks.get(r) ?? 0) * 100) / 100])),
        );
      }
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
    if (opts.stopWhenDecided && m2m3Decided(tickCount, yearReached40, TICKS_PER_YEAR)) break;
  }
  const yearsRun = Math.ceil(settlement.getTickCount() / TICKS_PER_YEAR);
  // The run ends on a year boundary, so the final year's end never reaches the loop's month check.
  if (settlement.getTickCount() % TICKS_PER_YEAR === 0) endOfYear(yearsRun);
  const outcome = collapseAndRecovery([...monthlyPopulation, settlement.getPopulation()]);
  const m5 = judgeM5({
    chainsFirstYear,
    stocks: monthlyStocks,
    population: monthlyPopulation,
    years: Math.min(M5_YEARS, yearsRun),
  });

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
    yearsRun,
    initialPopulation,
    initialFood,
    population,
    survived,
    survivedFirstWinter,
    reached40: reached40Within(yearReached40),
    yearReached40,
    peakPopulation,
    disasters,
    collapsed: outcome.collapsed || minPopulation === 0,
    recovered: outcome.recovered,
    monthlyPopulation,
    monthlyStocks,
    chainsFirstYear,
    m4,
    m5,
    deathsByCause,
    food: settlement.getFood(),
    farms: settlement.getFarms(),
    houses: settlement.getHouses(),
    forest: { felled: loggingOf(settlement)?.felled ?? 0, nearStart, nearEnd: standingNearCamp() },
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
export function runBalance(options: { seeds: readonly number[]; years: number; stopWhenDecided?: boolean }): BalanceReport {
  const { years, stopWhenDecided } = options;
  return aggregate(options.seeds.map((seed) => runSeed(seed, years, { stopWhenDecided })), years);
}

/**
 * Finished seeds from a checkpoint file (one PerSeedResult JSON per line), keyed
 * by seed. A brief-scale run takes hours, so `--checkpoint` lets it stop and
 * resume. Skips a torn line (a run killed mid-write), a result for another
 * horizon, and a seed stopped early unless this run also stops when decided.
 */
export function readCheckpoint(
  path: string,
  run: { years: number; stopWhenDecided?: boolean },
): Map<number, PerSeedResult> {
  const done = new Map<number, PerSeedResult>();
  if (!existsSync(path)) return done;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    let result: PerSeedResult;
    try {
      result = JSON.parse(line) as PerSeedResult;
    } catch {
      continue;
    }
    if (result.years !== run.years) continue;
    if (result.yearsRun < run.years && !run.stopWhenDecided) continue;
    done.set(result.seed, result);
  }
  return done;
}

/**
 * The report over only the seeds of `seeds` already in `done`, in seed-list order,
 * running nothing (`--report-only`). Lets an unfinished brief-scale run be reported
 * honestly as "N of M seeds" instead of not at all.
 */
export function checkpointReport(
  seeds: readonly number[],
  years: number,
  done: ReadonlyMap<number, PerSeedResult>,
): BalanceReport {
  const finished = seeds.flatMap((seed) => {
    const result = done.get(seed);
    return result ? [result] : [];
  });
  return aggregate(finished, years);
}

/** Append one finished seed to a checkpoint file as a single JSON line. */
export function appendCheckpoint(path: string, result: PerSeedResult): void {
  mkdirSync(dirname(path), { recursive: true });
  // A run killed mid-write leaves an unterminated fragment; start a fresh line so
  // this result is not glued onto it and lost.
  const torn = existsSync(path) && !readFileSync(path, 'utf8').endsWith('\n') && statSync(path).size > 0;
  appendFileSync(path, (torn ? '\n' : '') + JSON.stringify(result) + '\n', 'utf8');
}

/**
 * Same report as runBalance, with seeds spread over `jobs` worker threads. Each
 * worker takes the next seed when it finishes one, so slow seeds don't stall a batch.
 * Seeds in `done` (from readCheckpoint) are reported as they are, not run again.
 */
export async function runBalanceParallel(options: {
  seeds: readonly number[];
  years: number;
  jobs: number;
  stopWhenDecided?: boolean;
  /** Finished seeds to reuse instead of running, e.g. from a checkpoint. */
  done?: ReadonlyMap<number, PerSeedResult>;
  /** Called as each seed finishes (in completion order), e.g. for progress output. */
  onSeed?: (result: PerSeedResult) => void;
}): Promise<BalanceReport> {
  const { years, stopWhenDecided = false, done } = options;
  const results = new Array<PerSeedResult>(options.seeds.length);
  // Indices into options.seeds still to run; the rest come from `done`.
  const todo: number[] = [];
  options.seeds.forEach((seed, i) => {
    const prior = done?.get(seed);
    if (prior) results[i] = prior;
    else todo.push(i);
  });
  const seeds = todo.map((i) => options.seeds[i]);
  if (seeds.length === 0) return aggregate(results, years);
  const jobs = Math.max(1, Math.min(options.jobs, seeds.length));
  const self = new URL(import.meta.url);
  // A .ts source (tsx, vitest) needs the tsx loader inside the thread too.
  const execArgv = self.pathname.endsWith('.ts') ? ['--import', 'tsx'] : [];
  let next = 0;
  const runWorker = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(self, { workerData: { balanceYears: years, stopWhenDecided }, execArgv });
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
        results[todo[current]] = result;
        options.onSeed?.(result);
        feed();
      });
      worker.on('error', reject);
      worker.on('exit', (code) => {
        if (next < seeds.length || results[todo[current]] === undefined) {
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
  const stopWhenDecided = workerData.stopWhenDecided === true;
  port.on('message', (seed: number) => port.postMessage(runSeed(seed, years, { stopWhenDecided })));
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

/** `--seeds`: a count runs seeds 0..n-1; a comma list (`15,23,43,45`) runs exactly those seeds. */
export function parseSeeds(raw: string | undefined, fallback: number): number[] {
  if (raw === undefined || !raw.includes(',')) {
    const n = positiveInt('seeds', raw, fallback);
    return Array.from({ length: n }, (_, i) => i);
  }
  return raw.split(',').map((part) => {
    const seed = Number(part.trim());
    if (part.trim() === '' || !Number.isInteger(seed) || seed < 0) {
      throw new TypeError(`balance: --seeds list must hold non-negative integers, got ${raw}`);
    }
    return seed;
  });
}

/** A longer seed list is named by its ends, size and a hash: a file name holds 255 characters. */
const MAX_SEED_TAG = 100;

/** The report's file name under out/. */
export function balanceReportName(seeds: readonly number[], isList: boolean, years: number, partial: boolean): string {
  let seedTag = isList ? `s${seeds.join('-')}` : `${seeds.length}`;
  if (seedTag.length > MAX_SEED_TAG) {
    const hash = createHash('sha1').update(seeds.join(',')).digest('hex').slice(0, 8);
    seedTag = `s${seeds[0]}-to-${seeds[seeds.length - 1]}_x${seeds.length}_${hash}`;
  }
  return `balance_seed${seedTag}_years${years}${partial ? '_partial' : ''}.json`;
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
  if (flags.m1) {
    mainM1(positiveInt('seeds', flags.seeds, 50), positiveInt('years', flags.years, 20), flags.svg);
    return;
  }
  const seeds = parseSeeds(flags.seeds, 50);
  const isList = flags.seeds?.includes(',') === true;
  const seedCount = seeds.length;
  const years = positiveInt('years', flags.years, 15);
  const jobs = positiveInt('jobs', flags.jobs, availableParallelism());
  const started = Date.now();
  const onSeed = (e: PerSeedResult): void =>
    console.error(
      `seed ${e.seed} done: peak ${e.peakPopulation}, end ${e.population}, year40 ${e.yearReached40 ?? '-'}, ` +
        `winter ${e.survivedFirstWinter ? 'ok' : 'lost'}${e.collapsed ? ', COLLAPSED' : ''}${e.recovered ? ', RECOVERED' : ''}`,
    );
  const stopWhenDecided = flags['stop-when-decided'] === 'true';
  const checkpoint = flags.checkpoint;
  const done = checkpoint ? readCheckpoint(checkpoint, { years, stopWhenDecided }) : undefined;
  if (checkpoint) console.error(`checkpoint ${checkpoint}: ${done?.size ?? 0} seed(s) already done`);
  const reportOnly = flags['report-only'] === 'true';
  if (reportOnly && !done) throw new Error('--report-only needs --checkpoint <file>');
  const report = reportOnly && done
    ? checkpointReport(seeds, years, done)
    : jobs > 1 || checkpoint
    ? await runBalanceParallel({
        seeds,
        years,
        jobs,
        stopWhenDecided,
        done,
        onSeed: (e) => {
          if (checkpoint) appendCheckpoint(checkpoint, e);
          onSeed(e);
        },
      })
    : runBalance({ seeds, years, stopWhenDecided });

  console.log(
    `Hollowmere balance — ${report.seeds}${reportOnly ? ` of ${seedCount} (report-only, from checkpoint)` : ''} ` +
      `seed(s) x ${report.years} year(s), ${jobs} job(s), ` +
      `${((Date.now() - started) / 1000).toFixed(0)} s${stopWhenDecided ? ', --stop-when-decided' : ''}`,
  );
  for (const line of summaryLines(report)) console.log(line);

  mkdirSync('out', { recursive: true });
  const outPath = join('out', balanceReportName(seeds, isList, years, reportOnly));
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`wrote ${outPath}`);
}

if (isMainThread && import.meta.main) {
  await main();
}
