/**
 * Acceptance reporting for the balance harness (BRIEF milestones M1-M6).
 *
 * - M1: an ecology-only baseline (no settlers): monthly samples of trees and
 *   the four animal species, a pass/fail judgement of "plausible forest and
 *   animal population cycles", and an SVG chart for the devlog.
 * - M2/M3: pass/fail lines against the brief's thresholds, and an audit that
 *   every council chronicle entry carries a logged reason.
 * - M4: age pyramid, life expectancy and living generations at year 40.
 * - M5: every production chain exercised within 30 years; per-resource
 *   min/max/time-at-zero, and whether a resource sits at zero or grows unbounded.
 * - M4 and M5 judge only the seeds whose town is alive at the judged year; a
 *   collapsed town counts for M6 only (human decision 2026-12-08, docs/devlog/29).
 * - M6: the natural disaster census, and towns that collapse or recover.
 *
 * The judgement thresholds below are acceptance criteria (what "plausible"
 * means), not simulation tuning: the sim reads its tuning from data/sim.json.
 */
import type { EcologyYearlyRecord } from './ecology.js';
import { landLines } from './balance-land.js';
import { foundLand, liveDay } from './land.js';
import { generateWorld } from './worldgen.js';
import { speciesCaps, SPECIES_COUNT } from './animal-population.js';
import { ANIMAL_SPECIES } from './animals.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from './config.js';
import { genealogyAnalysis, type VillagerRecord } from './genealogy.js';
import type { BalanceReport } from './balance.js';
import simData from '../../data/sim.json';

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
/** M3's window: "reaches 40+ people within 15 years", however long the run. */
export const M3_YEARS = 15;

/** Whether a seed that first hit 40+ in 1-indexed `yearReached40` counts for M3. */
export function reached40Within(yearReached40: number | null): boolean {
  return yearReached40 !== null && yearReached40 <= M3_YEARS;
}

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
  const land = foundLand(seed, world);
  const { ecology } = land;
  const samples: EcologySample[] = [];
  const months = years * MONTHS_PER_YEAR;
  for (let month = 0; month < months; month++) {
    for (let d = 0; d < DAYS_PER_MONTH; d++) liveDay(land);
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
  parts.push(
    `<text x="16" y="${T + ph / 2}" transform="rotate(-90 16 ${T + ph / 2})" text-anchor="middle">trees</text>`,
  );
  parts.push(
    `<text x="${W - 16}" y="${T + ph / 2}" transform="rotate(90 ${W - 16} ${T + ph / 2})" text-anchor="middle">animals</text>`,
  );
  parts.push(
    line(
      samples.map((s) => s.trees),
      treeMax,
      SERIES_COLOURS[0],
      2.5,
    ),
  );
  for (let s = 0; s < SPECIES_COUNT; s++) {
    parts.push(
      line(
        samples.map((x2) => x2.animals[s]),
        animalMax,
        SERIES_COLOURS[s + 1],
        1.5,
      ),
    );
  }
  names.forEach((name, i) => {
    const lx = L + 10 + i * 90;
    parts.push(
      `<line x1="${lx}" y1="${T + 12}" x2="${lx + 20}" y2="${T + 12}" stroke="${SERIES_COLOURS[i]}" stroke-width="3"/>`,
    );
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
    r.totalChronicleEntries === r.totalCouncilDecisions && r.totalDecisionsWithReason === r.totalCouncilDecisions;
  return [
    `M2 first winter: ${m2 ? 'PASS' : 'FAIL'} ${pct(r.firstWinterSurvivalRate)} of ${r.seeds} seeds survived (need >= ${pct(M2_FIRST_WINTER_SURVIVAL)})`,
    `M3 growth: ${m3 ? 'PASS' : 'FAIL'} ${pct(r.reached40Rate)} of ${r.seeds} seeds reached 40+ within ${M3_YEARS} years (need >= ${pct(M3_REACHED_40_RATE)})`,
    `M3 reasons: ${reasons ? 'PASS' : 'FAIL'} ${r.totalDecisionsWithReason}/${r.totalCouncilDecisions} decisions logged with a reason (${r.totalChronicleEntries} chronicle entries)`,
  ];
}

// ---------------------------------------------------------------------------
// M4: lifecycle and society
// ---------------------------------------------------------------------------

/** The year the brief asks about for family trees. */
export const M4_YEAR = 40;
/** "Family trees span 3+ generations": a living villager whose grandparent is on record. */
const M4_MIN_GENERATION_DEPTH = 2;
/** Plausible pre-industrial life expectancy at birth (mean age at death, infants included). */
const M4_LIFE_EXPECTANCY_RANGE: readonly [number, number] = [15, 60];
/** A growing frontier town: at least this share of the living are under 15. */
const M4_MIN_UNDER15_SHARE = 0.15;
/** Across seeds alive at year 40, at least this share must be plausible. */
const M4_MIN_PASS_SHARE = 0.9;

/** The M4 numbers for one seed at one year end, measured from the genealogy records. */
export interface M4Snapshot {
  year: number;
  population: number;
  /** Living villagers per 5-year bucket, 0-4 up to 80+ (genealogyAnalysis.agePyramid). */
  pyramid: number[];
  under15: number;
  over60: number;
  /** Age in whole years of the oldest living villager. */
  oldest: number;
  /** Life expectancy at birth from the town's age-specific death rates (lifeTableE0). */
  lifeExpectancy: number | null;
  /** Mean age at death of everyone who died (null when nobody has); biased young in a young town. */
  meanAgeAtDeath: number | null;
  /** Mean age at death of those who died aged 15 or older. */
  adultLifeExpectancy: number | null;
  deaths: number;
  /** Longest ancestry chain behind a living villager: 2 means 3 generations. */
  generationDepth: number;
}

const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;
const mean = (xs: readonly number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;

/** Width in years of the life table's age bands. */
const LIFE_TABLE_BAND = 5;

/**
 * Life expectancy at birth from the town's own age-specific death rates (a period
 * life table), or null when nobody was ever observed. Mean age at death is not
 * life expectancy in a young, growing town: by year 40 almost everyone who has
 * died is an infant, because the adults have not had time to die yet.
 *
 * Each band's rate is deaths / person-years lived in it. A villager is at risk
 * from the age they entered the record: birth for anyone born in town, and for a
 * founder (bornTick 0, no parents) their age at founding, `year` years before the
 * snapshot (for a dead founder, a lower bound, since the death tick is not
 * recorded), and for a migrant (no parents, bornTick = arrival > 0) their age on
 * arrival. A band nobody was observed in reuses the nearest observed band's
 * rate. Survivors to `lifecycle.maxAgeYears` die then (lifecycle.ts).
 */
export function lifeTableE0(records: readonly VillagerRecord[], year: number): number | null {
  const maxAge = simData.lifecycle.maxAgeYears;
  const bands = Math.ceil(maxAge / LIFE_TABLE_BAND);
  const exposure = new Array<number>(bands).fill(0);
  const deaths = new Array<number>(bands).fill(0);
  for (const r of records) {
    const end = r.dead && r.ageAtDeath !== null ? r.ageAtDeath : r.ageDays / DAYS_PER_YEAR;
    const parentless = r.mother === null && r.father === null;
    const founder = parentless && r.bornTick === 0;
    // A migrant (parentless, arrived at bornTick > 0) enters at its age on arrival.
    const migrant = parentless && r.bornTick > 0;
    const arrivedYearsAgo = (yearTick: number): number => (yearTick - r.bornTick) / TICKS_PER_YEAR;
    const until = r.dead && r.deathTick != null ? r.deathTick : year * TICKS_PER_YEAR;
    const entry = founder ? Math.max(0, end - year) : migrant ? Math.max(0, end - arrivedYearsAgo(until)) : 0;
    for (let b = 0; b < bands; b++) {
      const lo = b * LIFE_TABLE_BAND;
      exposure[b] += Math.max(0, Math.min(end, lo + LIFE_TABLE_BAND) - Math.max(entry, lo));
    }
    if (r.dead && end < maxAge) deaths[Math.floor(end / LIFE_TABLE_BAND)] += 1;
  }
  const rates = exposure.map((e, b) => (e > 0 ? deaths[b] / e : null));
  const firstObserved = rates.find((m) => m !== null);
  if (firstObserved === undefined) return null;
  let carried = firstObserved as number;
  let alive = 1;
  let e0 = 0;
  for (const m of rates) {
    if (m !== null) carried = m;
    const survive = Math.exp(-carried * LIFE_TABLE_BAND);
    e0 += carried > 0 ? (alive * (1 - survive)) / carried : alive * LIFE_TABLE_BAND;
    alive *= survive;
  }
  return e0;
}

export function m4Snapshot(records: readonly VillagerRecord[], year: number): M4Snapshot {
  const living = records.filter((r) => !r.dead);
  const ages = living.map((r) => r.ageDays / DAYS_PER_YEAR);
  const deathAges = records.flatMap((r) => (r.dead && r.ageAtDeath !== null ? [r.ageAtDeath] : []));
  return {
    year,
    population: living.length,
    pyramid: genealogyAnalysis.agePyramid(records).map((b) => b.count),
    under15: ages.filter((a) => a < 15).length,
    over60: ages.filter((a) => a >= 60).length,
    oldest: ages.length ? Math.floor(Math.max(...ages)) : 0,
    lifeExpectancy: lifeTableE0(records, year),
    meanAgeAtDeath: mean(deathAges),
    adultLifeExpectancy: mean(deathAges.filter((a) => a >= 15)),
    deaths: deathAges.length,
    generationDepth: genealogyAnalysis.maxGenerationDepth(records),
  };
}

const yrs = (v: number | null): string => (v === null ? 'n/a' : `${v.toFixed(1)} y`);

/** One seed's M4 verdict: three living generations, a plausible pyramid and life expectancy. */
export function judgeM4(s: M4Snapshot): { pass: boolean; reasons: string[] } {
  const gens = s.generationDepth >= M4_MIN_GENERATION_DEPTH;
  const pyramidProblems: string[] = [];
  if (s.population === 0) pyramidProblems.push('nobody alive');
  if ((s.pyramid[0] ?? 0) === 0) pyramidProblems.push('no child under 5');
  if (s.under15 < s.over60) pyramidProblems.push(`fewer under-15s (${s.under15}) than over-60s (${s.over60})`);
  if (s.population > 0 && s.under15 / s.population < M4_MIN_UNDER15_SHARE) {
    pyramidProblems.push(`under-15s only ${pct(s.under15 / s.population)} of the living`);
  }
  const [lo, hi] = M4_LIFE_EXPECTANCY_RANGE;
  const e0 = s.lifeExpectancy;
  const lifeOk = e0 !== null && e0 >= lo && e0 <= hi;
  const reasons = [
    `${gens ? 'PASS' : 'FAIL'} generations: ${s.generationDepth + 1} in the deepest living line (need >= ${M4_MIN_GENERATION_DEPTH + 1})`,
    `${pyramidProblems.length === 0 ? 'PASS' : 'FAIL'} age pyramid: ${s.population} alive, ${s.under15} under 15, ` +
      `${s.over60} aged 60+, oldest ${s.oldest}` +
      (pyramidProblems.length ? ` — ${pyramidProblems.join('; ')}` : ''),
    `${lifeOk ? 'PASS' : 'FAIL'} life expectancy: ${yrs(e0)} at birth over ${s.deaths} death(s) ` +
      `(need ${lo}-${hi}, life table); mean age at death ${yrs(s.meanAgeAtDeath ?? null)}, ` +
      `${yrs(s.adultLifeExpectancy)} for those who died at 15+`,
  ];
  return { pass: gens && pyramidProblems.length === 0 && lifeOk, reasons };
}

/**
 * Whether a seed's town is alive at the end of 1-indexed `year`: the population
 * sampled at the start of the next month, or the final population when `year`
 * is the run's last (or later). M4 and M5 judge only the seeds alive at their year.
 */
export function aliveAtYear(e: { monthlyPopulation: readonly number[]; population: number }, year: number): boolean {
  return (e.monthlyPopulation[year * MONTHS_PER_YEAR] ?? e.population) > 0;
}

/**
 * Human decision 2026-12-08: M4 and M5 judge only the towns still alive at the
 * judged year. A collapsed town counts for M6 only, and the line says which seeds
 * were left out and why.
 */
const leftOutClause = (seeds: ReadonlyArray<{ seed: number; alive: boolean }>, year: number): string => {
  const out = seeds.filter((s) => !s.alive).map((s) => s.seed);
  return `left out ${out.length} seed(s) whose town collapsed before year ${year} (counted for M6 only): [${out.join(' ')}]`;
};

/**
 * The across-seed M4 line over the seeds alive at `year`. A seed alive with no
 * snapshot (a run stopped before `year`) counts against the verdict.
 */
export function m4Summary(
  seeds: ReadonlyArray<{ seed: number; snapshot: M4Snapshot | null; alive: boolean }>,
  year: number,
): string {
  const judged = seeds.filter((s) => s.alive);
  const n = judged.length;
  const reached = judged.flatMap((s) => (s.snapshot === null ? [] : [s.snapshot]));
  const passed = reached.filter((s) => judgeM4(s).pass).length;
  const ok = n > 0 && passed / n >= M4_MIN_PASS_SHARE;
  const depth = mean(reached.map((s) => s.generationDepth + 1));
  const e0 = mean(reached.flatMap((s) => (s.lifeExpectancy === null ? [] : [s.lifeExpectancy])));
  return (
    `M4 lifecycle: ${ok ? 'PASS' : 'FAIL'} ${passed}/${n} surviving seeds plausible at year ${year} ` +
    `(need >= ${pct(M4_MIN_PASS_SHARE)}); ${leftOutClause(seeds, year)}; ` +
    `${n - reached.length} seed(s) alive but did not reach year ${year}; ` +
    `mean living generations ${depth === null ? 'n/a' : depth.toFixed(1)}, mean life expectancy ${yrs(e0)}`
  );
}

// ---------------------------------------------------------------------------
// M5: full economy
// ---------------------------------------------------------------------------

/** The years within which every chain must have run. */
export const M5_YEARS = 30;
/** A stock below this counts as empty (stocks are fractional kg). */
const M5_ZERO = 0.01;
/**
 * "Unbounded" (BRIEF M5, judge decision 2: runaway accumulation with no limit): over the final
 * third of the run BOTH the absolute stock AND the stock per head are still climbing, each of three
 * whole-year windows at least this share above the one before, and each peaks in the final year.
 * A plateau in either is bounded: a stock flat at a cap while the town shrinks, a stock held at a
 * per-head need target while the town grows, and a famine refill that levels off.
 */
const M5_UNBOUNDED_RISE = 0.05;

/** Each recipe's output and input ids, in data/sim.json order (the economy names chains the same way). */
const RECIPES: ReadonlyArray<{ outputId: string; inputs: string[] }> = simData.economy.recipes.map((r) => ({
  outputId: r.outputId,
  inputs: Object.keys(r.inputs),
}));

/** One chain per recipe in data/sim.json, named as EconomySystem's audit names it. */
export function requiredChains(): string[] {
  return RECIPES.map((r) => `chain: ${r.inputs.join('+')}→${r.outputId}`);
}

/** Every recipe input and output, plus the settlement's food pool. */
export function trackedResources(): string[] {
  const out = new Set<string>(['food']);
  for (const r of RECIPES) {
    for (const input of r.inputs) out.add(input);
    out.add(r.outputId);
  }
  return [...out];
}

export interface ResourceStats {
  resource: string;
  min: number;
  max: number;
  months: number;
  monthsAtZero: number;
  /** Empty in every month of the final third of the run. */
  permanentlyZero: boolean;
  /** Absolute and per-head stock both still climbing through the end of the run, with no plateau. */
  unbounded: boolean;
}

/**
 * One resource's stats over monthly stock samples. `population` (same months) adds the per-head
 * test; without it only the absolute stock is judged.
 */
export function resourceStats(
  resource: string,
  series: readonly number[],
  population?: readonly number[],
): ResourceStats {
  const n = series.length;
  const perHead = population && series.map((v, m) => v / Math.max(1, population[m] ?? 0));
  return {
    resource,
    min: n ? Math.min(...series) : 0,
    max: n ? Math.max(...series) : 0,
    months: n,
    monthsAtZero: series.filter((v) => v < M5_ZERO).length,
    permanentlyZero: n > 0 && series.slice(2 * Math.floor(n / 3)).every((v) => v < M5_ZERO),
    unbounded: runaway(series) && (!perHead || runaway(perHead)),
  };
}

/** Still climbing at the end of the run and peaking in its final year. */
function runaway(series: readonly number[]): boolean {
  return stillClimbing(series) && series.lastIndexOf(Math.max(...series)) >= series.length - MONTHS_PER_YEAR;
}

/** Whether the final third ends in three back-to-back whole-year windows, each mean M5_UNBOUNDED_RISE above the last. */
function stillClimbing(series: readonly number[]): boolean {
  const third = Math.floor(series.length / 3);
  const window = Math.floor(third / 3 / MONTHS_PER_YEAR) * MONTHS_PER_YEAR || Math.floor(third / 3);
  if (window === 0) return false;
  const end = series.length;
  const [a, b, c] = [3, 2, 1].map((k) => mean(series.slice(end - k * window, end - (k - 1) * window)) ?? 0);
  return a > M5_ZERO && b >= a * (1 + M5_UNBOUNDED_RISE) && c >= b * (1 + M5_UNBOUNDED_RISE);
}

export interface M5Verdict {
  pass: boolean;
  years: number;
  chainsFirstYear: Record<string, number>;
  missingChains: string[];
  zeroResources: string[];
  unboundedResources: string[];
  stats: ResourceStats[];
}

/** One seed's M5 verdict over its first `years` years of monthly samples. */
export function judgeM5(input: {
  chainsFirstYear: Record<string, number>;
  stocks: ReadonlyArray<Record<string, number>>;
  /** Population at the same monthly samples as `stocks`, for the per-head unbounded test. */
  population?: readonly number[];
  years: number;
}): M5Verdict {
  const months = input.years * MONTHS_PER_YEAR;
  const stocks = input.stocks.slice(0, months);
  const population = input.population?.slice(0, months);
  const missingChains = requiredChains().filter((c) => !(input.chainsFirstYear[c] <= input.years));
  const stats = trackedResources().map((r) =>
    resourceStats(
      r,
      stocks.map((s) => s[r] ?? 0),
      population,
    ),
  );
  const zeroResources = stats.filter((s) => s.permanentlyZero).map((s) => s.resource);
  const unboundedResources = stats.filter((s) => s.unbounded).map((s) => s.resource);
  return {
    pass: missingChains.length === 0 && zeroResources.length === 0 && unboundedResources.length === 0,
    years: input.years,
    chainsFirstYear: input.chainsFirstYear,
    missingChains,
    zeroResources,
    unboundedResources,
    stats,
  };
}

const num = (v: number): string => (v >= 100 ? v.toFixed(0) : v.toFixed(2).replace(/\.?0+$/, ''));

/** The across-seed M5 verdict over the seeds alive at `years`, then one line per chain and one per resource. */
export function m5Summary(
  seeds: ReadonlyArray<{ seed: number; verdict: M5Verdict; alive: boolean }>,
  years: number,
): string[] {
  const verdicts = seeds.filter((s) => s.alive).map((s) => s.verdict);
  const n = verdicts.length;
  const passed = verdicts.filter((v) => v.pass).length;
  const lines = [
    `M5 economy: ${passed === n && n > 0 ? 'PASS' : 'FAIL'} ${passed}/${n} surviving seeds exercised every chain within ${years} years ` +
      `with no resource stuck at zero or unbounded (need all); ${leftOutClause(seeds, years)}`,
  ];
  for (const chain of requiredChains()) {
    const firsts = verdicts.flatMap((v) => (v.chainsFirstYear[chain] <= years ? [v.chainsFirstYear[chain]] : []));
    lines.push(
      `  ${chain}: exercised in ${firsts.length}/${n} seeds` +
        (firsts.length ? `, first in year ${Math.min(...firsts)}-${Math.max(...firsts)}` : ''),
    );
  }
  for (const resource of trackedResources()) {
    const stats = verdicts.flatMap((v) => v.stats.filter((s) => s.resource === resource));
    if (stats.length === 0) continue;
    const months = stats.reduce((a, s) => a + s.months, 0);
    const zero = stats.reduce((a, s) => a + s.monthsAtZero, 0);
    lines.push(
      `  ${resource}: min ${num(Math.min(...stats.map((s) => s.min)))} max ${num(Math.max(...stats.map((s) => s.max)))}, ` +
        `at zero ${pct(months ? zero / months : 0)} of months, stuck at zero in ${stats.filter((s) => s.permanentlyZero).length}/${n}, ` +
        `unbounded in ${stats.filter((s) => s.unbounded).length}/${n}`,
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------
// M6: disasters and recovery
// ---------------------------------------------------------------------------

/** The brief's M6 scale. */
const M6_SEEDS = 50;
const M6_YEARS = 50;
/** A crash counts once the town falls to this share of its running peak... */
const CRASH_SHARE = 0.5;
/** ...from a peak of at least this many people (a camp of 8 losing 4 is not a town collapsing)... */
const CRASH_MIN_PEAK = 10;
/** ...and it has recovered once it climbs back to this share of that peak, alive at the end. */
const RECOVERED_SHARE = 0.75;

/** Collapsed: the population reached zero. Recovered: crashed below half its peak, then regrew. */
export function collapseAndRecovery(population: readonly number[]): { collapsed: boolean; recovered: boolean } {
  let peak = 0;
  let crashPeak: number | null = null;
  let regrew = false;
  for (const v of population) {
    if (crashPeak === null) {
      peak = Math.max(peak, v);
      if (peak >= CRASH_MIN_PEAK && v <= peak * CRASH_SHARE) crashPeak = peak;
    } else if (v >= crashPeak * RECOVERED_SHARE) {
      regrew = true;
    }
  }
  const last = population[population.length - 1] ?? 0;
  return { collapsed: population.some((v) => v === 0), recovered: regrew && last > 0 };
}

/** The M6 verdicts: every disaster type occurred, and towns both collapsed and recovered. */
export function m6Lines(r: {
  seeds: number;
  years: number;
  disasterCensus: Record<string, number>;
  collapsedSeeds: readonly number[];
  recoveredSeeds: readonly number[];
}): string[] {
  const types = Object.keys(r.disasterCensus);
  const missing = types.filter((t) => r.disasterCensus[t] <= 0);
  const scale =
    `${r.seeds} seeds x ${r.years} years` +
    (r.seeds < M6_SEEDS || r.years < M6_YEARS ? `, below the brief's ${M6_SEEDS} x ${M6_YEARS}` : '');
  const both = r.collapsedSeeds.length > 0 && r.recoveredSeeds.length > 0;
  return [
    `M6 disasters: ${missing.length === 0 ? 'PASS' : 'FAIL'} ${types.length - missing.length}/${types.length} types occurred across ${scale}` +
      (missing.length ? `; missing: ${missing.join(', ')}` : ''),
    `M6 collapse and recovery: ${both ? 'PASS' : 'FAIL'} ${r.collapsedSeeds.length} collapsed, ${r.recoveredSeeds.length} recovered ` +
      `(need >= 1 of each) — collapsed [${r.collapsedSeeds.join(' ')}], recovered [${r.recoveredSeeds.join(' ')}]`,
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
  // A seed missing the M4-M6 fields came from an older report shape; skip those verdicts.
  if (report.perSeed.every((e) => e.m5 !== undefined)) {
    const m4Year = Math.min(M4_YEAR, years);
    const m5Year = Math.min(M5_YEARS, years);
    lines.push(
      m4Summary(
        report.perSeed.map((e) => ({ seed: e.seed, snapshot: e.m4, alive: aliveAtYear(e, m4Year) })),
        m4Year,
      ),
      ...m5Summary(
        report.perSeed.map((e) => ({ seed: e.seed, verdict: e.m5, alive: aliveAtYear(e, m5Year) })),
        m5Year,
      ),
      ...m6Lines(report),
    );
  }
  lines.push(
    `alive at end of run: ${pct(report.survivalRate)} (${report.survivedSeeds.length}/${report.seeds}); ` +
      `median year reaching 40: ${median}; ${stoppedEarly} seed(s) stopped early once M2 and M3 were decided`,
    ...landLines(report.perSeed),
    `causes of death (all seeds): ${causes.map((c) => `${c}=${report.causesOfDeath[c]}`).join(', ')}`,
    `disaster census (all seeds): ${disasters.map((d) => `${d}=${report.disasterCensus[d]}`).join(', ')} | ` +
      `collapsed=${report.collapsedSeeds.length} recovered=${report.recoveredSeeds.length}`,
    'average population by year (seeds still running): ' +
      Array.from({ length: years }, (_, y) => {
        const pops = report.perSeed.flatMap((e) => (e.records[y] ? [e.records[y].population] : []));
        return pops.length ? `${y + 1}:${(pops.reduce((a, b) => a + b, 0) / pops.length).toFixed(1)}` : '';
      })
        .filter(Boolean)
        .join(' '),
    `seed,population,peak,yearReached40,survivedFirstWinter,yearsRun,${causes.join(',')},food,farms,houses,councilDecisions,` +
      'm4Generations,m4LifeExpectancy,m4Under15,m4Over60,m5Chains,m5Pass,collapsed,recovered',
  );
  for (const e of report.perSeed) {
    const m4 = e.m4;
    lines.push(
      `${e.seed},${e.population},${e.peakPopulation},${e.yearReached40 ?? ''},${e.survivedFirstWinter ? 1 : 0},` +
        `${e.yearsRun},${causes.map((c) => e.deathsByCause[c]).join(',')},` +
        `${Math.round(e.food)},${e.farms},${e.houses},${e.councilDecisions},` +
        `${m4 ? m4.generationDepth + 1 : ''},${m4?.lifeExpectancy?.toFixed(1) ?? ''},${m4?.under15 ?? ''},${m4?.over60 ?? ''},` +
        `${e.m5 ? requiredChains().length - e.m5.missingChains.length : ''},${e.m5?.pass ? 1 : 0},` +
        `${e.collapsed ? 1 : 0},${e.recovered ? 1 : 0}`,
    );
  }
  return lines;
}
