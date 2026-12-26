/**
 * npm run -s live-play-compare -- before.json after.json
 *
 * Compares the reports of two live-play runs of one seed (scripts/live-play.mts,
 * its stdout saved to a file) and prints what differs:
 *   page errors                "-" only before, "+" only after; by their first
 *                              line, without the address the game was served from
 *   buildings and HUD totals   each day both runs saw on which a figure differs,
 *                              as "before -> after"
 *   council orders             "-" and "+" again, by date and project, newest
 *                              first; deferrals and migrants are not orders
 * What only one report holds is counted as "not compared".
 *
 * Exits 1 when the later run has a page error the earlier one has not, when it
 * did not reach its date, and when the two cannot be compared; 0 otherwise,
 * also when buildings, totals or orders differ.
 */
import { readFileSync } from 'node:fs';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../src/sim/config.js';
import { monthIndexLabel, tickOfDate } from '../src/ui/calendar.js';
import { isMain } from './is-main.mjs';
import type { CouncilEntry, HudTotals, PlayReport } from './live-play.mjs';

/** A report; one made by an older live-play has no HUD totals. */
export type SavedReport = Omit<PlayReport, 'hud'> & Partial<Pick<PlayReport, 'hud'>>;

export interface Comparison {
  readonly lines: readonly string[];
  /** Why the later run is worse, whatever the game's design; empty when it is not. */
  readonly failures: readonly string[];
}

const HUD_FIGURES = ['people', 'food', 'firewood', 'wildAnimals', 'herd'] as const;
const TICKS_PER_MONTH = DAYS_PER_MONTH * TICKS_PER_DAY;

/** What a council entry orders ("build-house", "repair of house"), without why
 *  and where; null for an entry that orders nothing. */
export function orderedProject(decision: string): string | null {
  return /^Council orders (?:an? )?(.+?)(?=:| at \d+,\d+$|$)/.exec(decision)?.[1] ?? null;
}

/** The lines of `after` against `before`: "- " for one only before, "+ " for
 *  one only after, in order, around their longest common subsequence. */
function diffLines(before: readonly string[], after: readonly string[]): string[] {
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const out: string[] = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) [i, j] = [i + 1, j + 1];
    else if (j === after.length || (i < before.length && common[i + 1][j] >= common[i][j + 1])) out.push(`- ${before[i++]}`);
    else out.push(`+ ${after[j++]}`);
  }
  return out;
}

function summary(diff: readonly string[], before: number, after: number): string[] {
  return diff.length === 0 ? [`same (${after})`] : [`differ: ${diff.length} (before ${before}, after ${after})`, ...diff];
}

/** The page errors as two builds at two addresses would both word them. */
function pageErrors({ errors, url }: SavedReport): string[] {
  const page = new URL(url);
  // A server redirects a folder typed without its slash to the one with it.
  if (!/(\/|\.[^/]*)$/.test(page.pathname)) page.pathname += '/';
  const served = new URL('.', page).href;
  return [...new Set(errors.map((error) => error.split('\n')[0].replaceAll(served, '')))];
}

/** Every figure of each day, by day. */
function figuresByDay(report: SavedReport): Map<string, Partial<HudTotals>> {
  const hud = new Map(report.hud?.map(({ day, ...totals }) => [day, totals]));
  return new Map(report.buildings.map(({ day, buildings }) => [day, { buildings, ...hud.get(day) }]));
}

/** `rows` as text in columns. */
function table(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((row) => row[c].length)));
  return rows.map((row) => row.map((cell, c) => cell.padEnd(widths[c])).join('  ').trimEnd());
}

function compareDays(before: SavedReport, after: SavedReport): string[] {
  const bothHud = before.hud !== undefined && after.hud !== undefined;
  const figures: readonly (keyof HudTotals)[] = bothHud ? ['buildings', ...HUD_FIGURES] : ['buildings'];
  const [was, is] = [figuresByDay(before), figuresByDay(after)];
  const shared = [...was.keys()].filter((day) => is.has(day));
  const rows: string[][] = [];
  for (const day of shared) {
    const cells = figures.map((f) => {
      const [a, b] = [was, is].map((days) => String(days.get(day)![f] ?? 'none'));
      return a === b ? a : `${a} -> ${b}`;
    });
    if (cells.some((cell) => cell.includes('->'))) rows.push([day, ...cells]);
  }
  const out = [`days that differ: ${rows.length} of ${shared.length}`];
  if (rows.length > 0) out.push(...table([['day', ...figures], ...rows]));
  const [onlyBefore, onlyAfter] = [was.size - shared.length, is.size - shared.length];
  if (onlyBefore + onlyAfter > 0) out.push(`not compared: days in one report only (before ${onlyBefore}, after ${onlyAfter})`);
  if (!bothHud) out.push('not compared: HUD totals, which a report made by an older live-play lacks');
  return out;
}

function compareOrders(before: SavedReport, after: SavedReport): string[] {
  const sameEnd = before.ended === after.ended;
  // The chronicle dates an order by its month, so the month in which the
  // shorter run stops holds orders that run had no time to make.
  const months = Math.floor(Math.min(...[before, after].map((r) => (r.ended === null ? 0 : tickOfDate(r.ended)))) / TICKS_PER_MONTH);
  const compared = ({ date }: CouncilEntry): boolean => sameEnd || tickOfDate(date) < months * TICKS_PER_MONTH;
  const orders = (report: SavedReport): string[] =>
    report.council.filter(compared).flatMap(({ date, decision }) => {
      const project = orderedProject(decision);
      return project === null ? [] : [`${date} ${project}`];
    });
  const [was, is] = [orders(before), orders(after)];
  const out = summary(diffLines(was, is), was.length, is.length);
  if (!sameEnd) out.push(`not compared: orders from ${monthIndexLabel(months)} on, as the runs end on different dates`);
  return out;
}

/** Compare the report of an earlier run with a later one; throws when they
 *  played two different worlds. */
export function compareReports(before: SavedReport, after: SavedReport): Comparison {
  if (before.seed !== null && after.seed !== null && before.seed !== after.seed) {
    throw new Error(`these runs played different worlds: seed ${before.seed} before, seed ${after.seed} after`);
  }
  const [was, is] = [pageErrors(before), pageErrors(after)];
  const gone = was.filter((error) => !is.includes(error));
  const fresh = is.filter((error) => !was.includes(error));
  const failures: string[] = [];
  if (fresh.length > 0) failures.push(`new page errors: ${fresh.length}`);
  if (!after.reached) failures.push(`after did not reach ${after.until}; it ended at ${after.ended ?? 'the loading screen'}`);

  const run = (name: string, r: SavedReport): string => `${name} ${r.url}, seed ${r.seed ?? 'unknown'} at ${r.speed}x, ended ${r.ended ?? 'at the loading screen'}${r.reached ? '' : ` (${r.until} not reached)`}`;
  const section = (title: string, body: readonly string[]): string[] => [title, ...body.map((line) => `  ${line}`)];
  return {
    lines: [
      run('before:', before),
      run('after: ', after),
      ...section('page errors', summary([...gone.map((e) => `- ${e}`), ...fresh.map((e) => `+ ${e}`)], was.length, is.length)),
      ...section('buildings and HUD totals', compareDays(before, after)),
      ...section('council orders', compareOrders(before, after)),
    ],
    failures,
  };
}

/** The report in `file`. */
function readReport(file: string): SavedReport {
  const bytes = readFileSync(file);
  // Windows PowerShell's > writes UTF-16.
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  const text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes);
  let report: Partial<SavedReport> | null = null;
  try {
    report = JSON.parse(text);
  } catch {
    // Not JSON: refused below with everything else that is no report.
  }
  const lists = [report?.errors, report?.buildings, report?.council, report?.hud ?? []];
  if (!report || !URL.canParse(String(report.url)) || !lists.every(Array.isArray)) {
    throw new Error(`${file} is not a live-play report: save one with npm run -s live-play -- ... > file.json`);
  }
  return report as SavedReport;
}

function main(): void {
  const files = process.argv.slice(2);
  if (files.length !== 2) throw new Error('give two reports: npm run -s live-play-compare -- before.json after.json');
  const { lines, failures } = compareReports(readReport(files[0]), readReport(files[1]));
  console.log(lines.join('\n'));
  for (const failure of failures) console.error(`live-play-compare: FAIL ${failure}`);
  if (failures.length > 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`live-play-compare: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
