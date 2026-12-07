/**
 * Acceptance reporting for the balance harness (BRIEF milestones M1-M3).
 *
 * - M1: an ecology-only baseline (no settlers): monthly samples of trees and
 *   the four animal species, a pass/fail judgement of "plausible forest and
 *   animal population cycles", and an SVG chart for the devlog.
 * - M2/M3: pass/fail lines against the brief's thresholds, and an audit that
 *   every council chronicle entry carries a logged reason.
 *
 * The judgement thresholds below are acceptance criteria (what "plausible"
 * means), not simulation tuning: the sim reads its tuning from data/sim.json.
 */
import { Climate } from './climate.js';
import { Ecology, type EcologyYearlyRecord } from './ecology.js';
import { generateWorld } from './worldgen.js';
import { speciesCaps, SPECIES_COUNT } from './animal-population.js';
import { ANIMAL_SPECIES } from './animals.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from './config.js';
import type { BalanceReport } from './balance.js';

/** One month-end sample of the ecology. */
export interface EcologySample {
  /** 0-indexed month since the start of the run. */
  month: number;
  trees: number;
  /** [rabbit, deer, boar, wolf]. */
  animals: number[];
}

/** Brief thresholds. */
export const M2_FIRST_WINTER_SURVIVAL = 0.7;
export const M3_REACHED_40_RATE = 0.6;

/** A turning point counts only when the series moves at least this share of its mean. */
const CYCLE_SWING_OF_MEAN = 0.1;
/** A species "cycles" with at least this many peaks over the run. */
const MIN_PEAKS = 2;
/** A species sitting at its carrying cap for more than this share of months is pinned, not cycling. */
const MAX_SHARE_AT_CAP = 0.5;
/** Over the final five years the forest may drift at most this much per year (it has settled). */
const MAX_FOREST_DRIFT_PER_YEAR = 0.02;
/** The forest must keep at least this share of its starting trees. */
const MIN_FOREST_KEPT = 0.25;

export interface CycleStats {
  min: number;
  max: number;
  mean: number;
  peaks: number;
  troughs: number;
  /** Samples equal to zero. */
  zeroes: number;
}

/**
 * Turning points with hysteresis: a peak is confirmed once the series falls
 * `threshold` below it, a trough once it rises `threshold` above it. The
 * default threshold is 10% of the series range.
 */
export function cycleStats(series: readonly number[], threshold?: number): CycleStats {
  if (series.length === 0) {
    return { min: 0, max: 0, mean: 0, peaks: 0, troughs: 0, zeroes: 0 };
  }
  const min = Math.min(...series);
  const max = Math.max(...series);
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const thr = threshold ?? (max - min) * 0.1;
  let peaks = 0;
  let troughs = 0;
  let dir = 0;
  let hi = series[0];
  let lo = series[0];
  for (const v of series) {
    if (dir === 0) {
      hi = Math.max(hi, v);
      lo = Math.min(lo, v);
      if (thr > 0 && v - lo >= thr) {
        dir = 1;
        hi = v;
      } else if (thr > 0 && hi - v >= thr) {
        dir = -1;
        lo = v;
      }
    } else if (dir === 1) {
      if (v > hi) hi = v;
      else if (hi - v >= thr) {
        peaks += 1;
        dir = -1;
        lo = v;
      }
    } else if (v < lo) {
      lo = v;
    } else if (v - lo >= thr) {
      troughs += 1;
      dir = 1;
      hi = v;
    }
  }
  return { min, max, mean, peaks, troughs, zeroes: series.filter((v) => v === 0).length };
}

/** Mean of each run of `MONTHS_PER_YEAR` values (a trailing partial year is dropped). */
function annualMeans(series: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + MONTHS_PER_YEAR <= series.length; i += MONTHS_PER_YEAR) {
    out.push(series.slice(i, i + MONTHS_PER_YEAR).reduce((a, b) => a + b, 0) / MONTHS_PER_YEAR);
  }
  return out;
}

export interface M1Verdict {
  pass: boolean;
  /**
   * A failure no seed may show: a species went extinct or sat pinned at its cap,
   * or the forest died out, collapsed or was still drifting. A species that
   * merely shows one long swing instead of two peaks is a soft failure.
   */
  hardFail: boolean;
  /** One line per series, each starting PASS or FAIL. */
  reasons: string[];
}

/** Across many seeds, at most this share may show a soft failure (a species missing its second peak). */
const M1_MAX_SOFT_FAIL_SHARE = 0.1;

/**
 * The 50-seed M1 verdict. Each seed is stochastic, so a species occasionally
 * shows one long swing over 20 years instead of two peaks; up to 10% of seeds
 * may do that. Extinction, pinning at cap and a collapsing forest fail outright.
 */
export function m1Summary(verdicts: readonly M1Verdict[]): string {
  const n = verdicts.length;
  const passed = verdicts.filter((v) => v.pass).length;
  const hard = verdicts.filter((v) => v.hardFail).length;
  const soft = n - passed - hard;
  const ok = n > 0 && hard === 0 && soft <= n * M1_MAX_SOFT_FAIL_SHARE;
  return (
    `M1 cycles: ${ok ? 'PASS' : 'FAIL'} ${passed}/${n} seeds plausible on every series; ` +
    `${hard} hard failure(s) (need 0), ${soft} seed(s) with a species missing a second peak ` +
    `(allow <= ${Math.floor(n * M1_MAX_SOFT_FAIL_SHARE)})`
  );
}

/** Judge "plausible forest and animal population cycles" from monthly samples. */
export function judgeM1(samples: readonly EcologySample[]): M1Verdict {
  const reasons: string[] = [];
  let pass = true;
  let hardFail = false;
  const caps = speciesCaps();
  for (let s = 0; s < SPECIES_COUNT; s++) {
    const monthly = samples.map((x) => x.animals[s]);
    const yearly = annualMeans(monthly);
    const all = cycleStats(monthly);
    const cyc = cycleStats(yearly, cycleStats(yearly).mean * CYCLE_SWING_OF_MEAN);
    const atCap = monthly.filter((v) => v >= caps[s]).length / Math.max(1, monthly.length);
    const problems: string[] = [];
    if (all.zeroes > 0) problems.push(`extinct in ${all.zeroes} month(s)`);
    if (atCap > MAX_SHARE_AT_CAP) problems.push(`at cap ${caps[s]} in ${(atCap * 100).toFixed(0)}% of months`);
    hardFail ||= problems.length > 0;
    if (cyc.peaks < MIN_PEAKS) problems.push(`only ${cyc.peaks} peak(s), need ${MIN_PEAKS}`);
    const ok = problems.length === 0;
    pass &&= ok;
    reasons.push(
      `${ok ? 'PASS' : 'FAIL'} ${ANIMAL_SPECIES[s]}: range ${all.min}-${all.max} (cap ${caps[s]}), ` +
        `${cyc.peaks} peak(s) / ${cyc.troughs} trough(s) in annual means` +
        (ok ? '' : ` — ${problems.join('; ')}`),
    );
  }
  const trees = samples.map((x) => x.trees);
  const yearlyTrees = annualMeans(trees);
  const t = cycleStats(trees);
  const problems: string[] = [];
  if (t.min <= 0) problems.push('forest died out');
  let drift = 0;
  if (yearlyTrees.length >= 6) {
    const end = yearlyTrees[yearlyTrees.length - 1];
    const start = yearlyTrees[yearlyTrees.length - 6];
    drift = Math.abs(end - start) / Math.max(1, start) / 5;
    if (drift > MAX_FOREST_DRIFT_PER_YEAR) {
      problems.push(`still drifting ${(drift * 100).toFixed(1)}%/year over the final 5 years`);
    }
  }
  const kept = trees.length > 0 ? trees[trees.length - 1] / Math.max(1, trees[0]) : 0;
  if (kept < MIN_FOREST_KEPT) problems.push(`kept only ${(kept * 100).toFixed(0)}% of its starting trees`);
  const ok = problems.length === 0;
  pass &&= ok;
  hardFail ||= !ok;
  reasons.push(
    `${ok ? 'PASS' : 'FAIL'} trees: ${trees[0] ?? 0} -> ${trees[trees.length - 1] ?? 0} ` +
      `(min ${t.min}, max ${t.max}), final-5-year drift ${(drift * 100).toFixed(1)}%/year` +
      (ok ? '' : ` — ${problems.join('; ')}`),
  );
  return { pass, hardFail, reasons };
}

/**
 * M1 baseline: the world's climate and ecology with no settlers, stepped day by
 * day exactly as the worker does (src/worker/lifecycle.ts), sampled at each month end.
 */
export function runEcologyBaseline(
  seed: number,
  years: number,
): { samples: EcologySample[]; records: EcologyYearlyRecord[] } {
  const world = generateWorld(seed);
  const climate = new Climate(seed);
  const ecology = new Ecology(seed, world);
  // Worker init order: two climate days, then ecology's day 0.
  climate.advanceDay();
  climate.advanceDay();
  ecology.advanceDay(climate.snapshot());
  const samples: EcologySample[] = [];
  const months = years * MONTHS_PER_YEAR;
  for (let month = 0; month < months; month++) {
    for (let d = 0; d < DAYS_PER_MONTH; d++) {
      climate.advanceDay();
      ecology.advanceDay(climate.snapshot());
    }
    const snap = ecology.snapshot();
    samples.push({ month, trees: snap.treesTotal, animals: [...snap.animalsBySpecies] });
  }
  return { samples, records: ecology.yearlyRecords() };
}

const SERIES_COLOURS = ['#2f6b2f', '#b07b3b', '#8a5a2b', '#5b4636', '#5a6e8c'];

/** Line chart: trees on the left axis, animals on the right axis, months along x. */
export function renderCyclesSvg(samples: readonly EcologySample[], title: string): string {
  const W = 900;
  const H = 420;
  const L = 70;
  const R = 70;
  const T = 40;
  const B = 50;
  const pw = W - L - R;
  const ph = H - T - B;
  const n = Math.max(1, samples.length - 1);
  const treeMax = Math.max(1, ...samples.map((s) => s.trees));
  const animalMax = Math.max(1, ...samples.flatMap((s) => s.animals));
  const x = (i: number): string => (L + (pw * i) / n).toFixed(1);
  const y = (v: number, max: number): string => (T + ph - (ph * v) / max).toFixed(1);
  const line = (values: number[], max: number, colour: string, width: number): string =>
    `<polyline fill="none" stroke="${colour}" stroke-width="${width}" points="${values
      .map((v, i) => `${x(i)},${y(v, max)}`)
      .join(' ')}"/>`;
  const names = ['trees', ...ANIMAL_SPECIES];
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif" font-size="12">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#f7f3e8"/>`,
    `<text x="${W / 2}" y="22" text-anchor="middle" font-size="15">M1 ecology, no settlers — ${escapeXml(title)}</text>`,
    `<rect x="${L}" y="${T}" width="${pw}" height="${ph}" fill="none" stroke="#999"/>`,
  ];
  for (let yr = 0; yr * MONTHS_PER_YEAR <= n; yr += 1) {
    const xi = x(yr * MONTHS_PER_YEAR);
    parts.push(`<line x1="${xi}" y1="${T}" x2="${xi}" y2="${T + ph}" stroke="#ddd"/>`);
    if (yr % 2 === 0) parts.push(`<text x="${xi}" y="${T + ph + 16}" text-anchor="middle">${yr}</text>`);
  }
  parts.push(`<text x="${L + pw / 2}" y="${H - 10}" text-anchor="middle">year</text>`);
  parts.push(`<text x="${L - 8}" y="${T + 4}" text-anchor="end">${treeMax}</text>`);
  parts.push(`<text x="${L - 8}" y="${T + ph}" text-anchor="end">0</text>`);
  parts.push(`<text x="${W - R + 8}" y="${T + 4}">${animalMax}</text>`);
  parts.push(`<text x="${W - R + 8}" y="${T + ph}">0</text>`);
  parts.push(`<text x="16" y="${T + ph / 2}" transform="rotate(-90 16 ${T + ph / 2})" text-anchor="middle">trees</text>`);
  parts.push(`<text x="${W - 16}" y="${T + ph / 2}" transform="rotate(90 ${W - 16} ${T + ph / 2})" text-anchor="middle">animals</text>`);
  parts.push(line(samples.map((s) => s.trees), treeMax, SERIES_COLOURS[0], 2.5));
  for (let s = 0; s < SPECIES_COUNT; s++) {
    parts.push(line(samples.map((x2) => x2.animals[s]), animalMax, SERIES_COLOURS[s + 1], 1.5));
  }
  names.forEach((name, i) => {
    const lx = L + 10 + i * 90;
    parts.push(`<line x1="${lx}" y1="${T + 12}" x2="${lx + 20}" y2="${T + 12}" stroke="${SERIES_COLOURS[i]}" stroke-width="3"/>`);
    parts.push(`<text x="${lx + 25}" y="${T + 16}">${name}</text>`);
  });
  parts.push('</svg>');
  return parts.join('\n') + '\n';
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** How many chronicle entries carry at least one non-blank reason. */
export function auditReasons(entries: ReadonlyArray<{ readonly reasons: readonly string[] }>): {
  entries: number;
  withReason: number;
} {
  return {
    entries: entries.length,
    withReason: entries.filter((e) => e.reasons.some((r) => r.trim().length > 0)).length,
  };
}

/** The numbers acceptanceLines needs from a BalanceReport. */
export interface AcceptanceInput {
  seeds: number;
  firstWinterSurvivalRate: number;
  reached40Rate: number;
  totalCouncilDecisions: number;
  totalChronicleEntries: number;
  totalDecisionsWithReason: number;
}

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`;

/**
 * The strict reading of M2: did all the founders live through year one, not just
 * the settlement? Reported next to the verdict, not part of it.
 */
export function firstYearLosses(perSeed: ReadonlyArray<{ records: ReadonlyArray<{ deaths: number }> }>): {
  seedsWithNoDeaths: number;
  meanDeaths: number;
  line: string;
} {
  const deaths = perSeed.map((e) => e.records[0]?.deaths ?? 0);
  const seedsWithNoDeaths = deaths.filter((d) => d === 0).length;
  const meanDeaths = deaths.length === 0 ? 0 : deaths.reduce((a, b) => a + b, 0) / deaths.length;
  return {
    seedsWithNoDeaths,
    meanDeaths,
    line: `M2 strict: ${seedsWithNoDeaths}/${perSeed.length} seeds lost nobody in year one; mean year-one deaths ${meanDeaths.toFixed(2)}`,
  };
}

/**
 * True once a seed's M2 and M3 outcomes can no longer change: year one (and its
 * winter) is over and the town has reached 40. Running further only adds cost,
 * so `--stop-when-decided` ends the seed here. A seed that has not reached 40
 * keeps running to the horizon.
 */
export function m2m3Decided(tickCount: number, yearReached40: number | null, ticksPerYear: number): boolean {
  return tickCount >= ticksPerYear && yearReached40 !== null;
}

/** M2 and M3 verdicts against the brief's thresholds. */
export function acceptanceLines(r: AcceptanceInput): string[] {
  const m2 = r.firstWinterSurvivalRate >= M2_FIRST_WINTER_SURVIVAL;
  const m3 = r.reached40Rate >= M3_REACHED_40_RATE;
  const reasons =
    r.totalChronicleEntries === r.totalCouncilDecisions &&
    r.totalDecisionsWithReason === r.totalCouncilDecisions;
  return [
    `M2 first winter: ${m2 ? 'PASS' : 'FAIL'} ${pct(r.firstWinterSurvivalRate)} of ${r.seeds} seeds survived (need >= ${pct(M2_FIRST_WINTER_SURVIVAL)})`,
    `M3 growth: ${m3 ? 'PASS' : 'FAIL'} ${pct(r.reached40Rate)} of ${r.seeds} seeds reached 40+ (need >= ${pct(M3_REACHED_40_RATE)})`,
    `M3 reasons: ${reasons ? 'PASS' : 'FAIL'} ${r.totalDecisionsWithReason}/${r.totalCouncilDecisions} decisions logged with a reason (${r.totalChronicleEntries} chronicle entries)`,
  ];
}

/** The full text report `npm run balance` prints: verdicts, aggregates, then one CSV row per seed. */
export function summaryLines(report: BalanceReport): string[] {
  const { years } = report;
  const causes = Object.keys(report.causesOfDeath) as Array<keyof BalanceReport['causesOfDeath']>;
  const disasters = Object.keys(report.disasterCensus) as Array<keyof BalanceReport['disasterCensus']>;
  const years40 = report.perSeed.flatMap((e) => (e.yearReached40 === null ? [] : [e.yearReached40]));
  const median = years40.length ? [...years40].sort((a, b) => a - b)[Math.floor(years40.length / 2)] : 'n/a';
  const stoppedEarly = report.perSeed.filter((e) => e.yearsRun < years).length;
  const lines = [...acceptanceLines(report), firstYearLosses(report.perSeed).line];
  lines.push(
    `alive at end of run: ${pct(report.survivalRate)} (${report.survivedSeeds.length}/${report.seeds}); ` +
      `median year reaching 40: ${median}; ${stoppedEarly} seed(s) stopped early once M2 and M3 were decided`,
    `causes of death (all seeds): ${causes.map((c) => `${c}=${report.causesOfDeath[c]}`).join(', ')}`,
    `disaster census (all seeds): ${disasters.map((d) => `${d}=${report.disasterCensus[d]}`).join(', ')} | ` +
      `collapsed=${report.collapsedSeeds.length} recovered=${report.recoveredSeeds.length}`,
    'average population by year (seeds still running): ' +
      Array.from({ length: years }, (_, y) => {
        const pops = report.perSeed.flatMap((e) => (e.records[y] ? [e.records[y].population] : []));
        return pops.length ? `${y + 1}:${(pops.reduce((a, b) => a + b, 0) / pops.length).toFixed(1)}` : '';
      }).filter(Boolean).join(' '),
    `seed,population,peak,yearReached40,survivedFirstWinter,yearsRun,${causes.join(',')},food,farms,houses,councilDecisions`,
  );
  for (const e of report.perSeed) {
    lines.push(
      `${e.seed},${e.population},${e.peakPopulation},${e.yearReached40 ?? ''},${e.survivedFirstWinter ? 1 : 0},` +
        `${e.yearsRun},${causes.map((c) => e.deathsByCause[c]).join(',')},` +
        `${Math.round(e.food)},${e.farms},${e.houses},${e.councilDecisions}`,
    );
  }
  return lines;
}
