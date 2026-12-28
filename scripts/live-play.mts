/**
 * npm run -s live-play -- --until "Y1 M2 D6" [--url http://localhost:4173/] [--seed 42]
 *                         [--speed 100] [--shots "D1 16:30,D1 19:30"] [--out out/live-play]
 *                         [--max-minutes 10] [--report out/before.json]
 *
 * Plays the deployed game (or any served build, --url) in a headless browser
 * from its opening morning to --until, and prints one JSON report on stdout,
 * also written to --report:
 *   url        the page played, after any redirect
 *   errors    uncaught errors, console.error and failed requests, once each
 *   buildings  the HUD's building count at the opening and as each day begins
 *   hud        the HUD's other totals on the same days: people, food and firewood
 *              (kg), wild animals and herd; null for one the HUD does not show
 *   council    the Chronicle's council entries, newest first as it lists them
 *   shots      per --shots date, the PNG in --out and the date it shows
 *   reached / ended   whether --until was reached, and the date play stopped
 *
 * A date is "Y1 M2 D6 16:30" as the HUD counts it. Parts left out are the
 * first: "D5" is Y1 M1 D5 00:00, "16:30" is the first afternoon. The game
 * pauses on the very minute of each shot (window.Hollowmere.pauseAt), and says
 * when its frame, HUD and chronicle show it. A --until or --shots date before
 * the opening is an error.
 *
 * Exits 0 when --until was reached with no page error; 1 otherwise, on wrong
 * arguments too. --max-minutes is real time from opening the page.
 * scripts/live-play-compare.mts compares the reports of two runs.
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
// @ts-expect-error plain JS, no types
import { sleep } from 'wololo/src/features/verify/app/run.js';
// @ts-expect-error plain JS, no types
import { connect, findBrowser, openBrowser } from 'wololo/src/features/verify/app/web.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { tickDateLabel, tickDayLabel, tickOfDate } from '../src/ui/calendar.js';
import { SPEEDS, type Speed } from '../src/ui/types.js';
import { isMain } from './is-main.mjs';

export const PAGES_URL = 'https://sizzlorox.github.io/hollowmere/';

const FLAGS = ['url', 'seed', 'speed', 'until', 'shots', 'out', 'max-minutes', 'report'];
const RUNNING_SPEEDS = SPEEDS.filter((s) => s > 0);
const VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
/** How often a page still loading is asked whether the town is up. */
const OPEN_POLL_MS = 100;
/** A served game that shows no town by now is broken, whatever the cap. */
const OPEN_MS = 120_000;
/** A page that has not answered this long after the cap has hung. */
const ANSWER_MS = 30_000;
/** The longest delay a timer takes (32 bits); a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface PlayArgs {
  readonly url: string;
  readonly seed: number | null;
  readonly speed: Speed;
  /** Ticks. */
  readonly until: number;
  readonly shots: readonly number[];
  readonly out: string;
  readonly maxMinutes: number;
  /** Where to write the report besides stdout. */
  readonly report?: string;
}

export interface CouncilEntry {
  readonly date: string;
  readonly decision: string;
  readonly reasons: readonly string[];
}

/** The totals on the HUD; null for one it does not show. */
export interface HudTotals {
  readonly buildings: number | null;
  readonly people: number | null;
  readonly food: number | null;
  readonly firewood: number | null;
  readonly wildAnimals: number | null;
  readonly herd: number | null;
}

export interface PlayReport {
  url: string;
  seed: number | null;
  readonly speed: Speed;
  readonly until: string;
  reached: boolean;
  ended: string | null;
  errors: string[];
  readonly buildings: { day: string; buildings: number | null }[];
  readonly hud: ({ day: string } & Omit<HudTotals, 'buildings'>)[];
  council: readonly CouncilEntry[];
  readonly shots: { asked: string; shown: string; file: string }[];
}

/** What the game shows at one moment. */
interface Seen {
  readonly url: string;
  readonly seed: number;
  readonly tick: number;
  /** The HUD strip's text. */
  readonly hud: string;
  readonly council: readonly CouncilEntry[];
}

/** The DevTools client of wololo's connect(). */
export interface Cdp {
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  on(listener: (method: string, params: any) => void): void;
  close(): void;
}

/** The `--flag value` pairs as what to play; throws on anything it cannot play. */
export function parseArgs(argv: readonly string[]): PlayArgs {
  const given: Record<string, string | undefined> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!flag.startsWith('--') || !FLAGS.includes(flag.slice(2)))
      throw new Error(`unknown argument ${flag}; flags: ${FLAGS.map((f) => `--${f}`).join(' ')}`);
    if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    given[flag.slice(2)] = value;
  }
  const {
    url = PAGES_URL,
    seed,
    speed: speedText = '100',
    until,
    shots,
    out = 'out/live-play',
    'max-minutes': maxMinutes = '10',
    report,
  } = given;
  if (until === undefined) throw new Error('--until <game date> is required, like --until "Y1 M2 D6"');
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new Error(`--url must be an http(s) address, got ${url}`);
  if (seed !== undefined && !(/^\d+$/.test(seed) && Number.isSafeInteger(Number(seed))))
    throw new Error(`--seed must be a non-negative integer, got ${seed}`);
  const speed = RUNNING_SPEEDS.find((s) => String(s) === speedText);
  if (speed === undefined) throw new Error(`--speed must be one of ${RUNNING_SPEEDS.join(', ')}, got ${speedText}`);
  if (!(/^\d*\.?\d+$/.test(maxMinutes) && Number(maxMinutes) > 0))
    throw new Error(`--max-minutes must be a number above 0, got ${maxMinutes}`);
  const end = tickOfDate(until);
  const stops = [...new Set((shots?.split(',') ?? []).map(tickOfDate))].sort((a, b) => a - b);
  const late = stops.find((tick) => tick > end);
  if (late !== undefined) throw new Error(`the shot at ${tickDateLabel(late)} is after --until ${tickDateLabel(end)}`);
  return {
    url,
    seed: seed === undefined ? null : Number(seed),
    speed,
    until: end,
    shots: stops,
    out,
    maxMinutes: Number(maxMinutes),
    report,
  };
}

/** The page to open: paused, so that play starts from the opening moment. */
export function gameUrl(url: string, seed: number | null): string {
  const page = new URL(url);
  page.searchParams.set('speed', '0');
  if (seed !== null) page.searchParams.set('seed', String(seed));
  return page.href;
}

/** Council entries seen so far with what the panel lists now, both newest
 *  first. The panel drops its oldest entries, so its list is laid over the
 *  known ones where the two agree. */
export function mergeCouncil(known: readonly CouncilEntry[], listed: readonly CouncilEntry[]): CouncilEntry[] {
  const same = (a: CouncilEntry, b: CouncilEntry): boolean => a.date === b.date && a.decision === b.decision;
  let fresh = 0;
  while (!listed.slice(fresh).every((entry, i) => i >= known.length || same(entry, known[i]))) fresh++;
  return [...listed, ...known.slice(listed.length - fresh)];
}

/** The totals in the HUD strip's text (hudStatus and hudStocks in
 *  src/renderer/hud.ts write it). */
export function hudTotals(hud: string): HudTotals {
  const figure = (pattern: RegExp): number | null => {
    const found = pattern.exec(hud);
    return found && Number(found[1]);
  };
  const wildAnimals = figure(/\bmap: (\d+) animals\b/);
  return {
    buildings: figure(/(\d+) buildings?\b/),
    people: figure(/(\d+) people\b/),
    food: figure(/\bfood (\d+) kg\b/),
    firewood: figure(/\bfirewood (\d+) kg\b/),
    wildAnimals,
    // The HUD names the herd after the wild animals, and only when there is one.
    herd: figure(/\banimals, (\d+) herd\b/) ?? (wildAnimals === null ? null : 0),
  };
}

/** Read in the page: what the game shows now, or null before the town is up.
 *  Text, not a function: tsx rewrites functions with helpers no page has. */
const READ_GAME = `(() => {
  const game = window.Hollowmere;
  const status = game?.status?.();
  if (!status?.ready) return null;
  const text = (el) => el?.textContent.trim() ?? '';
  return {
    url: location.href,
    seed: game.urlParams.seed,
    tick: status.tickCount,
    hud: text(document.getElementById('hud')),
    council: [...document.querySelectorAll('.chronicle-entry[data-category="council"]')].map((entry) => ({
      date: text(entry.querySelector('.chronicle-date')),
      decision: text(entry.querySelector('.chronicle-decision')),
      reasons: [...entry.querySelectorAll('.chronicle-reason')].map(text),
    })),
  };
})()`;

/** Run in the page: play at `speed` until the game shows `tick` (true), or for
 *  `ms` (false). */
const playTo = (tick: number, speed: Speed, ms: number): string => `(() => {
  const shown = window.Hollowmere.pauseAt(${tick}).then(() => true);
  document.querySelector('button[data-speed="${speed}"]').click();
  return Promise.race([shown, new Promise((ok) => setTimeout(ok, ${ms}, false))]);
})()`;

/** Call `report` with every error the page has from here on. */
export async function watchErrors(cdp: Cdp, report: (error: string) => void): Promise<void> {
  const urls = new Map<string, string>();
  cdp.on((method, p) => {
    if (method === 'Network.requestWillBeSent') urls.set(p.requestId, p.request.url);
    else if (method === 'Inspector.targetCrashed') report('the page crashed (the browser killed its renderer)');
    else if (method === 'Runtime.exceptionThrown')
      report(`uncaught: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
    else if (method === 'Runtime.consoleAPICalled' && p.type === 'error')
      report(
        `console.error: ${p.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description ?? '').join(' ')}`,
      );
    // The browser asks for /favicon.ico by itself.
    else if (
      method === 'Network.responseReceived' &&
      p.response.status >= 400 &&
      !p.response.url.endsWith('/favicon.ico')
    )
      report(`${p.response.status} ${p.response.url}`);
    else if (method === 'Network.loadingFailed' && !p.canceled)
      report(`failed to load (${p.errorText}): ${urls.get(p.requestId) ?? p.requestId}`);
  });
  for (const domain of ['Runtime', 'Network', 'Page']) await cdp.send(`${domain}.enable`);
}

/** Play the game on the page behind `cdp`, filling in `report` as it goes. */
async function play(cdp: Cdp, args: PlayArgs, report: PlayReport): Promise<void> {
  const evaluate = async (expression: string): Promise<unknown> => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      awaitPromise: true,
      expression,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const click = (selector: string): Promise<unknown> =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const look = async (): Promise<Seen | null> => {
    const seen = (await evaluate(READ_GAME)) as Seen | null;
    if (!seen) return null;
    report.url = seen.url;
    report.seed = seen.seed;
    report.ended = tickDateLabel(seen.tick);
    report.council = mergeCouncil(report.council, seen.council);
    const day = tickDayLabel(seen.tick);
    if (report.buildings.at(-1)?.day !== day) {
      const { buildings, ...totals } = hudTotals(seen.hud);
      report.buildings.push({ day, buildings });
      report.hud.push({ day, ...totals });
      console.error(`live-play: ${day}, ${buildings} buildings`);
    }
    return seen;
  };

  const opened = Date.now();
  const deadline = opened + args.maxMinutes * 60_000;
  const { errorText } = await cdp.send('Page.navigate', { url: report.url });
  if (errorText) throw new Error(`cannot open ${report.url}: ${errorText}`);
  let now = await look();
  while (!now) {
    if (Date.now() > Math.min(deadline, opened + OPEN_MS)) return;
    await sleep(OPEN_POLL_MS);
    now = await look();
  }
  const opening = now.tick;
  const early = [...args.shots, args.until].find((tick) => tick < opening);
  if (early !== undefined)
    throw new Error(`${tickDateLabel(early)} is before the game opens, at ${tickDateLabel(opening)}`);
  if (!(await evaluate(`typeof window.Hollowmere.pauseAt === 'function'`))) {
    throw new Error(
      `the game at ${args.url} cannot pause at a date (no Hollowmere.pauseAt): it was built before this script`,
    );
  }
  await click('[data-chronicle-filter="council"]');

  const shots = [...args.shots];
  let tick = opening;
  for (;;) {
    if (tick === shots[0]) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const asked = tickDateLabel(shots.shift()!);
      const file = join(args.out, `${asked.toLowerCase().replace(':', '').replaceAll(' ', '-')}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      report.shots.push({ asked, shown: tickDateLabel(tick), file });
    }
    report.reached = tick >= args.until;
    if (report.reached) break;
    const tomorrow = (Math.floor(tick / TICKS_PER_DAY) + 1) * TICKS_PER_DAY;
    const stop = Math.min(tomorrow, shots[0] ?? Infinity, args.until);
    const left = Math.min(MAX_TIMER_MS, Math.max(0, deadline - Date.now()));
    const there = await evaluate(playTo(stop, args.speed, left));
    if (!there) await click('button[data-speed="0"]');
    tick = (await look())!.tick;
    if (!there) break;
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!findBrowser())
    throw new Error('no Chrome, Chromium or Edge found; install one or set WOLOLO_BROWSER to its path');
  mkdirSync(args.out, { recursive: true });
  if (args.report !== undefined) {
    mkdirSync(dirname(args.report), { recursive: true });
    if (/[\\/]$/.test(args.report) || statSync(args.report, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`--report must name a file, got the folder ${args.report}`);
    }
  }
  const errors = new Set<string>();
  const report: PlayReport = {
    url: gameUrl(args.url, args.seed),
    seed: args.seed,
    speed: args.speed,
    until: tickDateLabel(args.until),
    reached: false,
    ended: null,
    errors: [],
    buildings: [],
    hud: [],
    council: [],
    shots: [],
  };
  const browser = await openBrowser();
  try {
    const cdp: Cdp = await connect(browser.ws, Math.min(MAX_TIMER_MS, args.maxMinutes * 60_000 + ANSWER_MS));
    await watchErrors(cdp, (error) => errors.add(error.slice(0, 500)));
    await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
    await play(cdp, args, report);
    cdp.close();
  } catch (err) {
    errors.add((err as Error).message);
  } finally {
    await browser.stop();
  }
  report.errors = [...errors];
  const json = `${JSON.stringify(report, null, 2)}\n`;
  process.stdout.write(json);
  if (args.report !== undefined) writeFileSync(args.report, json);
  for (const error of report.errors) console.error(`live-play: FAIL ${error}`);
  if (!report.reached)
    console.error(`live-play: FAIL ${report.until} not reached; play ended at ${report.ended ?? 'the loading screen'}`);
  if (report.errors.length > 0 || !report.reached) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  await main().catch((err: Error) => {
    console.error(`live-play: ${err.message}`);
    process.exitCode = 1;
  });
}
