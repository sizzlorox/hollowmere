#!/usr/bin/env node
/**
 * npm run -s live-play -- --until "Y1 M2 D6" [--url http://localhost:4173/] [--seed 42]
 *                         [--speed 100] [--shots "D1 16:30,D1 19:30"] [--out out/live-play]
 *                         [--max-minutes 10]
 *
 * Plays the deployed game (or any served build, --url) in a headless browser
 * from its opening morning to --until, and prints one JSON report on stdout:
 *   errors     uncaught errors, console.error and failed requests, once each
 *   buildings  the HUD's building count when each game day is first seen
 *   council    the Chronicle's council entries, newest first as it lists them
 *   shots      per --shots date, the PNG in --out and the date it shows
 *   reached / ended   whether --until was reached, and the date play stopped
 *
 * A date is "Y1 M2 D6 16:30" as the HUD counts it. Parts left out are the
 * first: "D5" is Y1 M1 D5 00:00, "16:30" is the first afternoon. Play slows
 * down close to a shot and pauses while it is taken. A --until or --shots date
 * before the opening is an error.
 *
 * Exits 0 when --until was reached with no page error; 1 otherwise, on wrong
 * arguments too. --max-minutes is real time from opening the page.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, findBrowser, openBrowser } from 'wololo/src/features/verify/app/web.js';
import { isMain } from './is-main.mjs';
import { BASE_TICKS_PER_SECOND } from './screenshot.mjs';

export const PAGES_URL = 'https://sizzlorox.github.io/hollowmere/';

const { ticksPerDay, daysPerMonth, monthsPerYear } = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar;
const MINUTES_PER_DAY = 1440;
/** The game's running speeds (src/ui/types.ts SPEEDS). */
const SPEEDS = [1, 3, 10, 30, 100];
const FLAGS = ['url', 'seed', 'speed', 'until', 'shots', 'out', 'max-minutes'];
const VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
const POLL_MS = 100;
/** Play this close (real seconds) to a stop runs at a slower speed. */
const APPROACH_SECONDS = 0.5;
/** A served game that shows no town by now is broken, whatever the cap. */
const OPEN_MS = 120_000;
/** After a pause: the last packets land, the HUD and the frame redraw. */
const FRAME_SETTLE_MS = 600;
/** After the last pause: the chronicle re-reads the sim once a second. */
const CHRONICLE_SETTLE_MS = 2000;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The sim tick a game date names. */
export function parseDate(text) {
  const parts = /^(?:Y(\d+))?\s*(?:M(\d+))?\s*(?:D(\d+))?\s*(?:(\d{1,2}):(\d{2}))?$/i.exec(text.trim());
  const [year, month, day, hour, minute] = (parts ?? []).slice(1).map((p, i) => Number(p ?? (i < 3 ? 1 : 0)));
  const inCalendar = year >= 1 && month >= 1 && month <= monthsPerYear && day >= 1 && day <= daysPerMonth && hour < 24 && minute < 60;
  if (text.trim() === '' || !inCalendar) throw new Error(`"${text}" is not a game date like "Y1 M2 D6 16:30"`);
  const days = ((year - 1) * monthsPerYear + month - 1) * daysPerMonth + day - 1;
  return days * ticksPerDay + ((hour * 60 + minute) * ticksPerDay) / MINUTES_PER_DAY;
}

/** The game day of a tick, "Y1 M2 D6". */
function dayOf(tick) {
  const days = Math.floor(tick / ticksPerDay);
  const months = Math.floor(days / daysPerMonth);
  return `Y${Math.floor(months / monthsPerYear) + 1} M${(months % monthsPerYear) + 1} D${(days % daysPerMonth) + 1}`;
}

/** The game date of a tick, "Y1 M2 D6 16:30". */
export function dateOf(tick) {
  const minute = Math.floor(((tick % ticksPerDay) * MINUTES_PER_DAY) / ticksPerDay);
  const two = (n) => String(n).padStart(2, '0');
  return `${dayOf(tick)} ${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

/** The `--flag value` pairs as what to play; throws on anything it cannot play. */
export function parseArgs(argv) {
  const given = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!flag.startsWith('--') || !FLAGS.includes(flag.slice(2))) throw new Error(`unknown argument ${flag}; flags: ${FLAGS.map((f) => `--${f}`).join(' ')}`);
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    given[flag.slice(2)] = value;
  }
  const { url = PAGES_URL, seed, speed = '100', until, shots, out = 'out/live-play', 'max-minutes': maxMinutes = '10' } = given;
  if (until === undefined) throw new Error('--until <game date> is required, like --until "Y1 M2 D6"');
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new Error(`--url must be an http(s) address, got ${url}`);
  if (seed !== undefined && !(/^\d+$/.test(seed) && Number.isSafeInteger(Number(seed)))) throw new Error(`--seed must be a non-negative integer, got ${seed}`);
  if (!SPEEDS.map(String).includes(speed)) throw new Error(`--speed must be one of ${SPEEDS.join(', ')}, got ${speed}`);
  if (!(/^\d*\.?\d+$/.test(maxMinutes) && Number(maxMinutes) > 0)) throw new Error(`--max-minutes must be a number above 0, got ${maxMinutes}`);
  const end = parseDate(until);
  const stops = [...new Set((shots?.split(',') ?? []).map(parseDate))].sort((a, b) => a - b);
  const late = stops.find((tick) => tick > end);
  if (late !== undefined) throw new Error(`the shot at ${dateOf(late)} is after --until ${dateOf(end)}`);
  return { url, seed: seed === undefined ? null : Number(seed), speed: Number(speed), until: end, shots: stops, out, maxMinutes: Number(maxMinutes) };
}

/** The page to open: paused, so that play starts from the opening moment. */
export function gameUrl(url, seed) {
  const page = new URL(url);
  page.searchParams.set('speed', '0');
  if (seed !== null) page.searchParams.set('seed', String(seed));
  return page.href;
}

/** The fastest speed up to `speed` that does not run past a stop `ticks` ahead. */
export function speedToward(ticks, speed) {
  return SPEEDS.findLast((s) => s <= speed && s * BASE_TICKS_PER_SECOND * APPROACH_SECONDS <= ticks) ?? SPEEDS[0];
}

/** Council entries seen so far with what the panel lists now, both newest
 *  first. The panel drops its oldest entries, so its list is laid over the
 *  known ones where the two agree. */
export function mergeCouncil(known, listed) {
  const same = (a, b) => a.date === b.date && a.decision === b.decision;
  let fresh = 0;
  while (!listed.slice(fresh).every((entry, i) => i >= known.length || same(entry, known[i]))) fresh++;
  return [...listed, ...known.slice(listed.length - fresh)];
}

/** Runs in the page: what the game shows now, or null before the town is up. */
function readGame() {
  const game = window.Hollowmere;
  const status = game?.status?.();
  if (!status?.ready) return null;
  const count = /(\d+) buildings?\b/.exec(document.getElementById('hud')?.textContent ?? '')?.[1];
  const text = (el) => el?.textContent.trim() ?? '';
  return {
    seed: game.urlParams.seed,
    tick: status.tickCount,
    buildings: count === undefined ? null : Number(count),
    council: [...document.querySelectorAll('.chronicle-entry[data-category="council"]')].map((entry) => ({
      date: text(entry.querySelector('.chronicle-date')),
      decision: text(entry.querySelector('.chronicle-decision')),
      reasons: [...entry.querySelectorAll('.chronicle-reason')].map(text),
    })),
  };
}

/** Call `report` with every error the page has from here on. */
async function watchErrors(cdp, report) {
  const urls = new Map();
  cdp.on((method, p) => {
    if (method === 'Network.requestWillBeSent') urls.set(p.requestId, p.request.url);
    else if (method === 'Runtime.exceptionThrown') report(`uncaught: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
    else if (method === 'Runtime.consoleAPICalled' && p.type === 'error') report(`console.error: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    // The browser asks for /favicon.ico by itself.
    else if (method === 'Network.responseReceived' && p.response.status >= 400 && !p.response.url.endsWith('/favicon.ico')) report(`${p.response.status} ${p.response.url}`);
    else if (method === 'Network.loadingFailed' && !p.canceled) report(`failed to load (${p.errorText}): ${urls.get(p.requestId) ?? p.requestId}`);
  });
  for (const domain of ['Runtime', 'Network', 'Page']) await cdp.send(`${domain}.enable`);
}

/** Play the game on the page behind `cdp`, filling in `report` as it goes. */
async function play(cdp, args, report) {
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { returnByValue: true, expression });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const look = async () => {
    const seen = await evaluate(`(${readGame})()`);
    if (!seen) return null;
    report.seed = seen.seed;
    report.ended = dateOf(seen.tick);
    report.council = mergeCouncil(report.council, seen.council);
    const day = dayOf(seen.tick);
    if (report.buildings.at(-1)?.day !== day) {
      report.buildings.push({ day, buildings: seen.buildings });
      console.error(`live-play: ${day}, ${seen.buildings} buildings`);
    }
    return seen;
  };
  let speed = 0;
  const setSpeed = async (wanted) => {
    if (wanted !== speed) await click(`button[data-speed="${wanted}"]`);
    speed = wanted;
  };

  const opened = Date.now();
  const deadline = opened + args.maxMinutes * 60_000;
  const { errorText } = await cdp.send('Page.navigate', { url: report.url });
  if (errorText) throw new Error(`cannot open ${report.url}: ${errorText}`);
  let now = await look();
  while (!now) {
    if (Date.now() > Math.min(deadline, opened + OPEN_MS)) return;
    await sleep(POLL_MS);
    now = await look();
  }
  const early = [...args.shots, args.until].find((tick) => tick < now.tick);
  if (early !== undefined) throw new Error(`${dateOf(early)} is before the game opens, at ${dateOf(now.tick)}`);
  await click('[data-chronicle-filter="council"]');

  const shots = [...args.shots];
  for (;;) {
    if (now.tick >= (shots[0] ?? Infinity)) {
      await setSpeed(0);
      await sleep(FRAME_SETTLE_MS);
      now = await look();
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const asked = dateOf(shots.shift());
      const file = join(args.out, `${asked.toLowerCase().replace(':', '').replaceAll(' ', '-')}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      report.shots.push({ asked, shown: dateOf(now.tick), file });
      continue;
    }
    if (now.tick >= args.until) break;
    if (Date.now() > deadline) break;
    await setSpeed(speedToward((shots[0] ?? args.until) - now.tick, args.speed));
    await sleep(POLL_MS);
    now = await look();
  }
  report.reached = now.tick >= args.until;
  await setSpeed(0);
  await sleep(CHRONICLE_SETTLE_MS);
  await look();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!findBrowser()) throw new Error('no Chrome, Chromium or Edge found; install one or set WOLOLO_BROWSER to its path');
  mkdirSync(args.out, { recursive: true });
  const errors = new Set();
  const report = { url: gameUrl(args.url, args.seed), seed: args.seed, speed: args.speed, until: dateOf(args.until), reached: false, ended: null, errors: [], buildings: [], council: [], shots: [] };
  const browser = await openBrowser();
  try {
    const cdp = await connect(browser.ws);
    await watchErrors(cdp, (error) => errors.add(error.slice(0, 500)));
    await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT);
    await play(cdp, args, report);
    cdp.close();
  } catch (err) {
    errors.add(err.message);
  } finally {
    await browser.stop();
  }
  report.errors = [...errors];
  console.log(JSON.stringify(report, null, 2));
  for (const error of report.errors) console.error(`live-play: FAIL ${error}`);
  if (!report.reached) console.error(`live-play: FAIL ${report.until} not reached; play ended at ${report.ended ?? 'the loading screen'}`);
  if (report.errors.length > 0 || !report.reached) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  await main().catch((err) => {
    console.error(`live-play: ${err.message}`);
    process.exitCode = 1;
  });
}
