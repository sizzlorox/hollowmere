#!/usr/bin/env node
/**
 * npm run browser-checks
 * tsx scripts/browser-checks.mjs "npm run check-well" "npm run check-save"
 *
 * Runs the gate's browser checks in one session: one dev server and one
 * headless Chromium, and for each check pages of its own (a new page has its
 * own storage and its own game). Each check is named by the npm script that
 * runs it alone; the session takes the script's file and flags from
 * package.json and calls the `run(argv, open)` that file exports. A file that
 * exports `measuresRealTime = true` has the browser to itself; the others wait
 * for game ticks and run LANES at a time, started in the order named (longest
 * first ends soonest).
 *
 * A failed check does not stop the others; one that is not done after
 * CHECK_LIMIT_MS fails. Ends with the seconds each check took and why the
 * failed ones failed.
 *
 * Exits 0 when every check passed, 1 otherwise.
 */
import { readFileSync } from 'node:fs';
import { reasonOf, runAsScript } from './is-main.mjs';
import { openHarness } from './screenshot.mjs';

const CHECK_LIMIT_MS = 600_000;
/** Lines of a failed check's reason that the end of the output repeats. */
const PROBLEM_LINES = 3;
/** Checks running side by side. With the frame rate below, the session stays
 *  within the 4 cores a gate may use. */
const LANES = 2;
/** Frames a second a page draws at most, unless its check exports another `fps`. */
const PAGE_FPS = 4;

/** The check an "npm run <script>" names: its script file and flags. */
export function checkOf(command, scripts) {
  const name = /^npm run ([\w-]+)$/.exec(command)?.[1];
  if (!name) throw new Error(`"${command}" is not "npm run <script>"`);
  if (!Object.hasOwn(scripts, name)) throw new Error(`no script ${name} in package.json`);
  const [, file, flags] = /^(?:node|tsx) scripts\/([\w-]+\.mjs)((?: [^\s&|;<>"']+)*)$/.exec(scripts[name]) ?? [];
  if (!file) throw new Error(`${name} is not one script in scripts/ and its flags: ${scripts[name]}`);
  return { name, file, argv: flags.split(' ').filter(Boolean) };
}

/** That check with the `run` its file exports. */
export async function loadCheck(command, scripts) {
  const check = checkOf(command, scripts);
  const { run, measuresRealTime = false, fps = PAGE_FPS } = await import(`./${check.file}`);
  if (typeof run !== 'function') throw new Error(`${check.name}: scripts/${check.file} exports no run(argv, open)`);
  return { ...check, run, measuresRealTime, fps };
}

/** Settle as `work` does, or fail once `ms` have passed. */
async function within(ms, work) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`not done after ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The one browser of a session, started by `open` when first asked for, and
 *  again when it has crashed. */
function sharedBrowser(open) {
  const started = [];
  const start = async () => {
    const harness = await open();
    started.push(harness);
    return harness;
  };
  let current = Promise.resolve(null);
  const harness = () => {
    current = current.catch(() => null).then((now) => (now?.browser.isConnected() ? now : start()));
    return current;
  };
  const close = async () => {
    for (const h of started) await h.close();
  };
  return { harness, close };
}

/** Page init script: call requestAnimationFrame callbacks at most `fps` times a
 *  second. Software GL draws on every core there is, whatever cores the browser
 *  was given: only fewer frames make it take less. */
export function capFrameRate(fps) {
  const nextFrame = window.requestAnimationFrame.bind(window);
  const gap = 1000 / fps;
  const waiting = new Map();
  let ids = 0;
  let shownAt = -Infinity;
  const onFrame = (now) => {
    if (now - shownAt < gap) return void nextFrame(onFrame);
    shownAt = now;
    const due = [...waiting.values()];
    waiting.clear();
    for (const callback of due) callback(now);
  };
  window.requestAnimationFrame = (callback) => {
    if (waiting.size === 0) nextFrame(onFrame);
    waiting.set(++ids, callback);
    return ids;
  };
  window.cancelAnimationFrame = (id) => void waiting.delete(id);
}

/** What a check gets for openHarness: the session's browser, of which it sees
 *  and closes its own pages only. */
function pagesOf(shared, fps) {
  const pages = [];
  let over = false;
  const close = async () => void (await Promise.all(pages.splice(0).map((page) => page.close())));
  const open = async ({ gpu, uncapped } = {}) => {
    if (gpu === 'hardware' || uncapped)
      throw new Error('this check needs its own browser (GPU or uncapped frame rate): run it alone');
    const stillOn = () => {
      if (over) throw new Error('this check is over');
    };
    stillOn();
    const { base, browser } = await shared.harness();
    const newPage = async (options) => {
      stillOn();
      const page = await browser.newPage(options);
      pages.push(page);
      await page.addInitScript(capFrameRate, fps);
      return page;
    };
    return { base, browser: { newPage }, close };
  };
  const end = () => {
    over = true;
    return close();
  };
  return { open, end };
}

/** Run the checks in the browser `open` starts, those that measure real time
 *  one by one, then the rest `lanes` at a time; how each went. */
export async function runSession(checks, open, options = {}) {
  const { limitMs = CHECK_LIMIT_MS, lanes = LANES, log = console.log } = options;
  const shared = sharedBrowser(open);
  const results = new Map();
  const runOne = async (check) => {
    log(`browser-checks: ${check.name}`);
    const started = Date.now();
    const pages = pagesOf(shared, check.fps);
    let problem = null;
    try {
      await within(limitMs, check.run(check.argv, pages.open));
    } catch (err) {
      problem = reasonOf(err);
    }
    await within(limitMs, pages.end()).catch((err) => (problem ??= reasonOf(err)));
    if (problem) log(`browser-checks: ${check.name} FAILED: ${problem}`);
    results.set(check, { name: check.name, problem, seconds: (Date.now() - started) / 1000 });
  };
  const lane = async (queue) => {
    for (let check = queue.shift(); check; check = queue.shift()) await runOne(check);
  };
  try {
    await lane(checks.filter((c) => c.measuresRealTime));
    const rest = checks.filter((c) => !c.measuresRealTime);
    await Promise.all(Array.from({ length: lanes }, () => lane(rest)));
  } finally {
    await shared.close();
  }
  return checks.map((c) => results.get(c));
}

/** Why each failed check failed: the first lines of it, as the gate shows only
 *  the end of a step's output and all of them must fit there. */
export function sessionProblems(results) {
  return results
    .filter((r) => r.problem)
    .map((r) => {
      const lines = r.problem.split('\n');
      const more = lines.length - PROBLEM_LINES;
      return `${r.name}: ${lines.slice(0, PROBLEM_LINES).join('\n')}${more > 0 ? `\n  and ${more} more lines, above` : ''}`;
    });
}

async function run(commands) {
  if (commands.length === 0) throw new Error('name the checks to run: "npm run check-well" ...');
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const checks = [];
  for (const command of commands) checks.push(await loadCheck(command, scripts));
  const started = Date.now();
  const results = await runSession(checks, openHarness);
  for (const r of results)
    console.log(`browser-checks: ${r.problem ? 'FAIL' : 'ok  '} ${r.name} ${r.seconds.toFixed(1)} s`);
  console.log(`browser-checks: ${results.length} checks in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const problems = sessionProblems(results);
  if (problems.length > 0) throw new Error(`${problems.length} failed\n${problems.join('\n')}`);
}

await runAsScript(import.meta.url, run);
