#!/usr/bin/env node
/**
 * npx tsx scripts/browser-checks.mjs fire flood
 * npx tsx scripts/browser-checks.mjs "npx tsx scripts/check-fire.mjs --out out/fire" ...
 *
 * Runs browser checks in one session: one dev server and one headless
 * Chromium, and for each check pages of its own (a new page has its own
 * storage and its own game). A check is given by the name scripts/checks.d
 * registers, or as the command that runs it alone: `npm run <script>` or
 * `npx tsx scripts/<file>.mjs [flags]`. A gate step gives commands, which the
 * gate's ratchet can follow to the check's script.
 *
 * This file names no check and knows nothing about any: a check's script
 * exports `run(argv, open)` and what it needs of the session (the README in
 * scripts/checks.d). One that exports `measuresRealTime = true` has the browser
 * to itself; the others run LANES at a time, started in the order given
 * (longest first ends soonest).
 *
 * A failed check does not stop the others; one that is not done after
 * CHECK_LIMIT_MS fails. Ends with the seconds each check took and why the
 * failed ones failed.
 *
 * Exits 0 when every check passed, 1 otherwise.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkLines, readCheck } from './check.mjs';
import { reasonOf, runAsScript } from './is-main.mjs';
import { openHarness } from './screenshot.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHECK_LIMIT_MS = 600_000;
/** Lines of a failed check's reason that the end of the output repeats. */
const PROBLEM_LINES = 3;
/** Checks running side by side. With the frame rate below, the session stays
 *  within the 4 cores a gate may use. */
const LANES = 2;
/** Frames a second a page draws at most, unless its check exports another `fps`. */
const PAGE_FPS = 4;

/** The command of an npm script. */
function npmScript(name, root) {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (!Object.hasOwn(scripts, name)) throw new Error(`no script ${name} in package.json`);
  return scripts[name];
}

/** The check a registered name or a command stands for: its script file and flags. */
function checkOf(given, root) {
  if (/^\S+$/.test(given)) {
    const { name, file, args } = readCheck(given, root);
    return { name, file, argv: args };
  }
  const script = /^npm run (?:-s )?(\S+)$/.exec(given)?.[1];
  const command = script ? npmScript(script, root) : given;
  const [, path, flags] = /^(?:npx )?(?:node|tsx) (scripts\/[\w-]+\.mjs)((?: [^\s&|;<>"']+)*)$/.exec(command) ?? [];
  if (!path) throw new Error(`"${given}" is not one script in scripts/ and its flags: ${command}`);
  const file = join(root, path);
  if (!existsSync(file)) throw new Error(`"${given}": ${path} does not exist`);
  return { name: script ?? basename(path, '.mjs') + flags, file, argv: flags.split(' ').filter(Boolean) };
}

/** That check with what its file exports. The file is read before it is
 *  imported: one without a `run` may start its check on import. */
async function loadCheck(given, root) {
  const check = checkOf(given, root);
  if (!/^export (?:async function|const) run\b/m.test(readFileSync(check.file, 'utf8')))
    throw new Error(`${check.name}: scripts/${basename(check.file)} exports no run(argv, open)`);
  const { run, measuresRealTime = false, fps = PAGE_FPS } = await import(pathToFileURL(check.file).href);
  return { ...check, run, measuresRealTime, fps };
}

/** The checks given, each a registered name or a command, ready for runSession. */
export async function loadChecks(given, root = ROOT) {
  const checks = [];
  for (const one of given) {
    const check = await loadCheck(one, root);
    const same = (c) => c.file === check.file && c.argv.join(' ') === check.argv.join(' ');
    if (checks.some(same)) throw new Error(`${check.name} is named twice`);
    checks.push(check);
  }
  return checks;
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

async function run(given) {
  if (given.length === 0)
    throw new Error(`name the checks: npx tsx scripts/browser-checks.mjs <name> ...\n${checkLines().join('\n')}`);
  const checks = await loadChecks(given);
  const started = Date.now();
  const results = await runSession(checks, openHarness);
  for (const r of results)
    console.log(`browser-checks: ${r.problem ? 'FAIL' : 'ok  '} ${r.name} ${r.seconds.toFixed(1)} s`);
  console.log(`browser-checks: ${results.length} checks in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const problems = sessionProblems(results);
  if (problems.length > 0) throw new Error(`${problems.length} failed\n${problems.join('\n')}`);
}

await runAsScript(import.meta.url, run);
