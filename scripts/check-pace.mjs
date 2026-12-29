#!/usr/bin/env node
/**
 * npm run check-pace [-- --seconds 20] [--at 0:8,200:10] [--speed 1] [--out out/check-pace]
 *
 * Opens the game in headless Chromium at 1x and watches it as a person would,
 * once per start date (`--at day:hour,...`, seed 42). After a short warm-up it
 * measures, over `--seconds` of real time:
 *   - game minutes that pass per real second (the HUD clock: tickCount, one
 *     tick per game minute);
 *   - the largest distance any drawn villager moves between two consecutive
 *     rendered frames, in tiles (window.Hollowmere.motion(), fed by the frame
 *     renderer from the very positions it draws), and how far they walked.
 * scripts/pace-check.js gives the verdict: game time no faster than the
 * chosen 1x pace (docs/notes/pace.md), no villager jumping more than a tile a
 * frame, and the clock, the frames and the villagers all actually moving.
 * A frame per date lands in --out.
 *
 * --speed only exists to measure other speeds by hand; the verdict is the 1x one.
 *
 * Exits 0 when every date passes, 1 otherwise.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runAsScript } from './is-main.mjs';
import { openHarness, timeoutSeconds } from './screenshot.mjs';
import { paceProblems } from './pace-check.js';

const calendar = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar;
/** Game minutes in one sim tick (1440 ticks a day: one minute). */
const MINUTES_PER_TICK = 1440 / calendar.ticksPerDay;
const SEED = 42;
/** Real time the page runs before the window opens: the camera frames the
 *  town and the first stream packets land. */
const WARMUP_MS = 3000;

function parseArgs(argv) {
  const args = { seconds: 20, at: '0:8,200:10', speed: 1, out: 'out/check-pace', timeout: 300 };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--seconds') args.seconds = Number(value);
    else if (flag === '--at') args.at = value;
    else if (flag === '--speed') args.speed = Number(value);
    else if (flag === '--out') args.out = value;
    else if (flag === '--timeout') args.timeout = timeoutSeconds(value);
    else
      throw new Error(
        `unknown flag ${flag}; flags: --seconds <s> --at <day:hour,...> --speed <n> --out <dir> --timeout <s>`,
      );
  }
  args.dates = args.at.split(',').map((d) => {
    const [day, hour] = d.split(':').map(Number);
    if (!Number.isInteger(day) || !Number.isInteger(hour)) throw new Error(`--at wants day:hour, got ${d}`);
    return { day, hour };
  });
  return args;
}

/** One date: open, wait for the live world, measure a window. */
async function measure(harness, args, { day, hour }) {
  const page = await harness.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    const url = `${harness.base}?seed=${SEED}&day=${day}&hour=${hour}&speed=${args.speed}`;
    console.log(`check-pace: opening ${url}`);
    await page.goto(url, { timeout: args.timeout * 1000 });
    await page.waitForFunction(
      () => {
        const s = window.Hollowmere?.status?.();
        return s && (s.errors.length > 0 || s.ready) && typeof window.Hollowmere.motion === 'function';
      },
      null,
      { timeout: args.timeout * 1000, polling: 500 },
    );
    await page.waitForTimeout(WARMUP_MS);
    const start = await page.evaluate(() => {
      window.Hollowmere.motionReset();
      return { t: performance.now(), tick: window.Hollowmere.status().tickCount };
    });
    await page.waitForTimeout(args.seconds * 1000);
    const end = await page.evaluate(() => ({
      t: performance.now(),
      tick: window.Hollowmere.status().tickCount,
      motion: window.Hollowmere.motion(),
      zoom: window.Hollowmere.villagers?.()[0]?.zoom ?? null,
      drawn: (window.Hollowmere.villagers?.() ?? []).filter((v) => v.drawn).length,
    }));
    const file = join(args.out, `day${day}-h${hour}.png`);
    writeFileSync(resolve(file), await page.screenshot());
    const seconds = (end.t - start.t) / 1000;
    const window_ = {
      seconds,
      gameMinutes: (end.tick - start.tick) * MINUTES_PER_TICK,
      frames: end.motion.frames,
      maxJump: end.motion.maxJump,
      maxJumpKey: end.motion.maxJumpKey,
      walked: end.motion.walked,
    };
    const problems = [...errors.map((e) => `page error: ${e}`), ...paceProblems(window_)];
    console.log(
      `check-pace: day ${day} h${hour} @${args.speed}x: ${(window_.gameMinutes / seconds).toFixed(2)} game min/s, ` +
        `${(window_.frames / seconds).toFixed(1)} fps, max jump ${window_.maxJump.toFixed(3)} tiles (${window_.maxJumpKey}), ` +
        `walked ${window_.walked.toFixed(1)} tiles by ${end.drawn} drawn villagers, zoom ${end.zoom} -> ${file}`,
    );
    return problems.map((p) => `day ${day} h${hour}: ${p}`);
  } finally {
    await page.close();
  }
}

/** Game minutes and frames per real second. */
export const measuresRealTime = true;
/** Enough frames to tell a villager's jump from a step. */
export const fps = 18;

export async function run(argv, open = openHarness) {
  const args = parseArgs(argv);
  mkdirSync(resolve(args.out), { recursive: true });
  const harness = await open();
  const problems = [];
  try {
    for (const date of args.dates) problems.push(...(await measure(harness, args, date)));
  } finally {
    await harness.close();
  }
  if (problems.length > 0) throw new Error(problems.join('\n  '));
  console.log(`check-pace: all ${args.dates.length} dates pass`);
}

await runAsScript(import.meta.url, run);
