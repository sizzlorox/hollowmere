#!/usr/bin/env node
/**
 * npm run screenshot -- --day 200 [--seed 42] [--hour 12] --out docs/devlog/x.png
 *                       [--select villager:3] [--panel statistics] [--debug fertility,disease]
 *                       [--timeout 180] [--width 1280] [--height 720] [--zoom 3]
 *                       [--speed 3 --watch 30 [--frames 6]]
 * npm run screenshot -- --bench 500 --fps 30 [--gpu hardware] --out docs/devlog/23-bench.png
 * npm run screenshot -- --bench 500 --fps 20 --throttle 4 [--gpu hardware] --out out/bench-t4.png
 *
 * --bench N opens the dev-only N-villager bench world; --fps S then records
 * the fps counter's average over S seconds of live play before the capture.
 * A bare `--bench 500` measures 10 s and saves out/bench-500.png.
 * --gpu hardware uses the machine's GPU instead of software GL (swiftshader).
 * --throttle R (with --bench) slows the page main thread R times (DevTools CPU
 * throttling) for the measurement: the mid-range proxy. The sim worker is not slowed.
 * --zoom Z wheels the camera to integer zoom Z before the capture (the camera
 * centres on a --select'ed entity, so this is a close-up of it).
 * --speed N keeps the clock running at N× once the date is reached (a date
 * otherwise opens paused). --watch S then takes --frames frames (default 6)
 * spread over S seconds' worth of sim ticks at that speed (from --hour, and
 * never a whole number of game days apart) as out-t<N>s.png, and fails unless the sim tick
 * advanced and at least one villager changed tile between any two frames.
 * It also samples villager positions each second over the first 10 s: when
 * that spans a game day or more, a quarter of the villagers must have walked
 * 3+ tiles between places (walkProblems). Frames spanning a game day must
 * also show work: the stockpile's goods or a building's stage change between
 * two frames (progressProblems). Every watch also passes the pixel
 * acceptance of scripts/screenshot-frame-diff.mjs: the villager pixels must
 * not stay identical across the frames, and the work-progress/carry indicator
 * must change. `npm run check-watch` is that watch at 3x over 30 s.
 *
 * The capture prints window.Hollowmere.placeholderCount: how many entities the
 * frame drew as placeholders because their art is missing, and
 * window.Hollowmere.standInCount: how many it drew with stand-in art (made
 * without a paid generation; scripts/stand-ins.js).
 *
 * Other scripts reuse one dev server and browser for many frames with
 * openHarness() + captureShot() (scripts/season-shots.mjs).
 *
 * Repeatable evidence of the running game at any date. Starts the Vite dev
 * server, opens the page in headless Chromium with URL params (parsed by
 * src/renderer/url-params.ts: the worker fast-forwards to the date, every tick
 * simulated), waits until window.Hollowmere.status() reports the world ready
 * on the requested day and the game canvas has non-background pixels, then
 * saves a PNG of the page.
 *
 * Exits 0 on success; 1 on bad arguments, rejected URL params, page errors,
 * timeout, a blank canvas, or the sim being on a different day.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { decodePng } from './png-pixels.js';
import { diffFrame, frameDiffProblems, frameDiffSummary, watchDataPath } from './screenshot-frame-diff.mjs';
import { SPEEDS } from '../src/ui/types.ts';
import { runAsScript } from './is-main.mjs';

/** Same calendar as the sim (src/sim/config.ts reads it from here too). */
const TICKS_PER_DAY = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar
  .ticksPerDay;
const HOURS_PER_DAY = 24;
/** Renderer clear colour (Renderer.ts backgroundColor 0x1a1a1a). */
const BACKGROUND = [0x1a, 0x1a, 0x1a];
/** A channel this close to the background still counts as background (covers
 *  the translucent dark text box over the canvas). */
const BACKGROUND_TOLERANCE = 24;
/** Below this share of non-background pixels the canvas is blank. */
const MIN_FILLED_SHARE = 0.1;

/** Flags passed straight through to the page as URL params. */
const URL_FLAGS = ['seed', 'day', 'hour', 'select', 'panel', 'debug', 'bench', 'speed'];
const SCRIPT_FLAGS = ['out', 'timeout', 'width', 'height', 'fps', 'gpu', 'zoom', 'watch', 'frames', 'throttle'];
/** Seconds a bench measures fps for when --fps is not given. */
export const DEFAULT_BENCH_FPS_SECONDS = 10;
/** Frames a --watch takes by default (the wololo app step takes 6 too). */
const DEFAULT_WATCH_FRAMES = 6;
/** How often a watch polls the sim tick while it waits for the next frame. */
const WATCH_POLL_MS = 50;

/** `--key value` pairs; throws on an unknown flag or a missing value. */
export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    const key = flag.startsWith('--') ? flag.slice(2) : '';
    if (![...URL_FLAGS, ...SCRIPT_FLAGS].includes(key)) {
      throw new Error(
        `unknown argument ${flag}; flags: ${[...URL_FLAGS, ...SCRIPT_FLAGS].map((f) => `--${f}`).join(' ')}`,
      );
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} needs a value`);
    }
    args[key] = value;
  }
  // A bench run exists to measure fps: bare `--bench N` measures for
  // DEFAULT_BENCH_FPS_SECONDS and saves under out/.
  if (args.bench !== undefined) {
    args.fps ??= String(DEFAULT_BENCH_FPS_SECONDS);
    args.out ??= `out/bench-${args.bench}.png`;
  }
  if (!args.out) throw new Error('--out <file.png> is required');
  if (args.fps !== undefined && args.bench === undefined)
    throw new Error('--fps needs --bench <villagers> (the fps counter runs in the bench world)');
  if (args.gpu !== undefined && !['software', 'hardware'].includes(args.gpu)) {
    throw new Error(`--gpu must be software or hardware, got ${args.gpu}`);
  }
  for (const key of [
    'timeout',
    'width',
    'height',
    'day',
    'hour',
    'fps',
    'bench',
    'zoom',
    'watch',
    'frames',
    'throttle',
  ]) {
    if (args[key] !== undefined && !/^\d+$/.test(args[key])) {
      throw new Error(`--${key} must be a non-negative integer, got ${args[key]}`);
    }
  }
  if (args.throttle !== undefined) {
    if (args.fps === undefined)
      throw new Error('--throttle needs --bench <villagers> (it slows the page for a measured fps run)');
    if (Number(args.throttle) < 1)
      throw new Error(`--throttle must be a slow-down rate of at least 1, got ${args.throttle}`);
  }
  if (args.speed !== undefined && !SPEEDS.map(String).includes(args.speed)) {
    throw new Error(`--speed must be one of ${SPEEDS.join(', ')}, got ${args.speed}`);
  }
  if (args.watch !== undefined && (args.speed === undefined || args.speed === '0')) {
    throw new Error('--watch needs --speed 1|3|10|30|100: a paused clock captures the same frame every time');
  }
  if (args.frames !== undefined) {
    if (args.watch === undefined) throw new Error('--frames needs --watch <seconds>');
    if (Number(args.frames) < 2)
      throw new Error(`--frames must be at least 2 (first and last are compared), got ${args.frames}`);
  }
  return args;
}

/** A check's --timeout value in seconds; throws unless it is a number above 0. */
export function timeoutSeconds(value) {
  const seconds = Number(value);
  if (!(seconds > 0 && Number.isFinite(seconds)))
    throw new Error(`--timeout must be a number of seconds above 0, got ${value ?? 'nothing'}`);
  return seconds;
}

/** How many villagers stood on two or more tiles over a watch's frames. */
function movedCount(frames) {
  const tiles = new Map();
  for (const { villagers } of frames) {
    for (const v of villagers) {
      if (!tiles.has(v.id)) tiles.set(v.id, new Set());
      tiles.get(v.id).add(`${Math.floor(v.x)},${Math.floor(v.y)}`);
    }
  }
  return [...tiles.values()].filter((seen) => seen.size > 1).length;
}

/**
 * What is wrong with a watched sequence (its frames in tick order): the sim
 * tick must advance (the clock is not paused) and at least one villager must
 * stand on a different tile in some two frames. The first and last alone can
 * miss it: a worker is back on its tile after each work cycle. [] when live.
 * @param {{ tickCount: number, villagers: { id: number, x: number, y: number }[] }[]} frames
 * @returns {string[]}
 */
export function watchProblems(frames) {
  const problems = [];
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (last.tickCount <= first.tickCount) {
    problems.push(`sim tick did not advance (${first.tickCount} -> ${last.tickCount}): the clock is paused`);
  }
  if (movedCount(frames) === 0) {
    problems.push(`no villager changed tile in ${frames.length} frames (${last.villagers.length} in the last)`);
  }
  return problems;
}

/** Seconds at the start of a --watch whose villager positions walkProblems compares. */
export const WALK_WINDOW_SECONDS = 10;
/** Tiles (Chebyshev) between two places a villager stood that make a walk,
 *  not a wobble beside one building. */
const WALK_TILES = 3;
/** Share of villagers that must walk in a window of a game day or more. */
const WALK_SHARE = 0.25;

/**
 * Problems with villager movement over the samples (in tick order) taken in
 * the first WALK_WINDOW_SECONDS of a watch. A villager walked when two of its
 * sampled tiles are WALK_TILES apart. Two instants alone can miss a walk (a
 * worker is back on its job tile a day later), so every sample counts.
 * Once a game day passes in the window, every worker has slept at home and
 * stood at work, so a quarter of the villagers (at least 2) must have walked;
 * a shorter window (a slow clock) asks nothing.
 * @param {{ tickCount: number, villagers: { id: number, x: number, y: number }[] }[]} samples
 * @param {number} ticksPerDay
 * @returns {string[]}
 */
export function walkProblems(samples, ticksPerDay) {
  if (samples.length < 2) return [];
  const first = samples[0];
  const last = samples[samples.length - 1];
  const ticks = last.tickCount - first.tickCount;
  if (ticks < ticksPerDay) return [];
  const lastIds = new Set(last.villagers.map((v) => v.id));
  const ids = first.villagers.map((v) => v.id).filter((id) => lastIds.has(id));
  const tiles = new Map(ids.map((id) => [id, []]));
  for (const sample of samples) {
    for (const v of sample.villagers) tiles.get(v.id)?.push([Math.floor(v.x), Math.floor(v.y)]);
  }
  const walked = ids.filter((id) => {
    const seen = tiles.get(id);
    return seen.some((a) => seen.some((b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) >= WALK_TILES));
  }).length;
  const need = Math.max(2, Math.ceil(ids.length * WALK_SHARE));
  if (walked >= need) return [];
  return [
    `only ${walked}/${ids.length} villagers walked ${WALK_TILES}+ tiles in ${samples.length} samples over ` +
      `ticks ${first.tickCount} -> ${last.tickCount} (+${ticks}, a game day or more); need ${need}`,
  ];
}

/**
 * Problems with work progress over a watch's frames (in tick order): once the
 * frames span a game day, work must show, so between some two consecutive
 * frames the town stockpile's goods changed (a load hauled in, or the town
 * using its stock) or a building changed stage (or a site appeared). A
 * shorter window (night, a slow clock) or an empty town asks nothing.
 * @param {{ tickCount: number, villagers: unknown[], progress: { stockpileGoods: number, stages: Record<string, string> } }[]} frames
 * @param {number} ticksPerDay
 * @returns {string[]}
 */
export function progressProblems(frames, ticksPerDay) {
  if (frames.length < 2) return [];
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (last.tickCount - first.tickCount < ticksPerDay || last.villagers.length === 0) return [];
  const stagesKey = (p) => JSON.stringify(Object.entries(p.stages).sort(([a], [b]) => Number(a) - Number(b)));
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].progress;
    const b = frames[i].progress;
    if (a.stockpileGoods !== b.stockpileGoods || stagesKey(a) !== stagesKey(b)) return [];
  }
  return [
    `no work progress over ticks ${first.tickCount} -> ${last.tickCount} (a game day or more): the stockpile stock ` +
      `stayed ${first.progress.stockpileGoods} and no building changed stage in ${frames.length} frames`,
  ];
}

/** Sim ticks a real second at 1x (src/worker/pacing.ts BASE_TICKS_PER_SECOND;
 *  tests/screenshot-args.test.ts keeps the two equal). */
export const BASE_TICKS_PER_SECOND = 4;

/**
 * The tick a watch's first frame waits for. Loading at a fast clock can run
 * it far past the requested time (asked for noon at 100x, it was 20:39 by
 * the first frame), so beyond an hour late the watch waits for the same time
 * of day on a later day; within the hour it starts now.
 * @param {number} nowTick
 * @param {number} wantTick the requested --day/--hour
 * @param {number} ticksPerDay
 */
export function watchStartTick(nowTick, wantTick, ticksPerDay) {
  const late = nowTick - wantTick;
  if (late <= ticksPerDay / HOURS_PER_DAY) return nowTick;
  return wantTick + Math.ceil(late / ticksPerDay) * ticksPerDay;
}

/**
 * Sim ticks between two watched frames. Frames are locked to ticks, not wall
 * time, so a loaded machine's slower clock does not change what they show.
 * Under a game day apart it is the nominal spacing (speed x 1x rate x
 * seconds / gaps). A day or more apart, a nominal spacing near a whole number
 * of days shows every frame at the same hour (7 s at 100x is 1.94 days: all
 * night, everyone asleep), so it rounds to the nearest whole-and-a-half days:
 * the frames alternate between the start hour and 12 hours later (work and
 * home), whatever the speed.
 * @param {number} speed clock multiple (1, 3, 10, 30, 100)
 * @param {number} seconds the --watch length
 * @param {number} frames the --frames count (2 or more)
 * @param {number} ticksPerDay
 */
export function watchFrameStep(speed, seconds, frames, ticksPerDay) {
  const nominal = Math.max(1, Math.round((speed * BASE_TICKS_PER_SECOND * seconds) / (frames - 1)));
  if (nominal < ticksPerDay) return nominal;
  const days = Math.max(1, Math.round(nominal / ticksPerDay - 0.5)) + 0.5;
  return Math.round(days * ticksPerDay);
}

/** `out.png` -> `out-t5s.png`: a watched frame's file, named like wololo's. */
export function watchFramePath(out, seconds) {
  return out.replace(/(\.png)?$/i, `-t${seconds}s.png`);
}

/** The one-line result of a measured bench run: average and p1 ("1% low") fps,
 * from the page's `window.Hollowmere.fps()` snapshot (src/renderer/systems/fps.ts). */
export function benchLine(args, fps, tick) {
  return (
    `screenshot: bench ${args.bench} villagers, ${args.gpu ?? 'software'} GL, CPU throttle ${Number(args.throttle ?? 1)}x, ` +
    `${fps.seconds.toFixed(1)} s: average ${fps.average.toFixed(1)} fps, p1 ${fps.p1.toFixed(1)} fps ` +
    `(99th-percentile frame ${fps.p99FrameMs.toFixed(1)} ms; ${fps.frames} frames, ` +
    `last second ${fps.current.toFixed(1)} fps, worst frame ${fps.worstFrameMs.toFixed(0)} ms, sim tick ${tick})`
  );
}

/** The page's query string: only the URL flags (script flags such as
 *  --throttle never reach the page). */
export function benchQuery(args) {
  const query = new URLSearchParams();
  for (const key of URL_FLAGS) {
    if (args[key] !== undefined) query.set(key, args[key]);
  }
  return query.toString();
}

/** Share of pixels that differ from the background in a PNG. */
export function filledShare(png) {
  const { width, height, rgba } = decodePng(png); // a Buffer from Playwright
  let filled = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (
      Math.abs(rgba[i] - BACKGROUND[0]) > BACKGROUND_TOLERANCE ||
      Math.abs(rgba[i + 1] - BACKGROUND[1]) > BACKGROUND_TOLERANCE ||
      Math.abs(rgba[i + 2] - BACKGROUND[2]) > BACKGROUND_TOLERANCE
    ) {
      filled++;
    }
  }
  return filled / (width * height);
}

const UNCAPPED = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];

/** Chromium flags for a GL backend; hardware is always uncapped (fps headroom). */
export function chromiumArgs({ gpu = 'software', uncapped = false } = {}) {
  if (gpu === 'hardware') return ['--enable-gpu', '--ignore-gpu-blocklist', ...UNCAPPED];
  return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(uncapped ? UNCAPPED : ['--in-process-gpu'])];
}

/**
 * Start the Vite dev server and a headless Chromium once; capture many frames
 * with captureShot(). Software GL by default (works anywhere, deterministic
 * pixels); gpu 'hardware' renders on the machine's GPU, for fps measurements.
 * uncapped turns off vsync and the frame-rate cap (always on for hardware),
 * so an fps measurement shows headroom rather than the 60 Hz ceiling.
 * @param {{ gpu?: 'software' | 'hardware', uncapped?: boolean }} [options]
 */
export async function openHarness({ gpu = 'software', uncapped = false } = {}) {
  const server = await createServer({ server: { port: 5173, strictPort: false }, logLevel: 'error' });
  let browser;
  try {
    await server.listen();
    const base = server.resolvedUrls?.local[0];
    if (!base) throw new Error('vite dev server did not report a local URL');
    browser = await chromium.launch({ args: chromiumArgs({ gpu, uncapped }) });
    return {
      base,
      browser,
      async close() {
        await browser.close();
        await server.close();
      },
    };
  } catch (err) {
    await browser?.close();
    await server.close();
    throw err;
  }
}

/**
 * Open one page at the args' date, wait for the live world, capture it to
 * args.out. Throws on any failure (see the header for the checks).
 * @param {{ base: string, browser: import('playwright').Browser }} harness
 * @param {Record<string, string>} args parsed flags, as from parseArgs()
 * @returns {Promise<{ out: string, day: number, tickCount: number, share: number,
 *   placeholderCount: number | undefined, standInCount: number | undefined,
 *   placeholderKeys: Record<string, number> | null, standInKeys: Record<string, number> | null,
 *   fps: object | null }>} the keys are draws per manifest key in the saved frame
 *   (window.Hollowmere.placeholderKeys() / standInKeys()).
 */
export async function captureShot({ base, browser }, args) {
  const timeoutMs = Number(args.timeout ?? 180) * 1000;
  const deadline = Date.now() + timeoutMs;
  const remaining = () => Math.max(1, deadline - Date.now());
  const wantDay = args.day === undefined ? (args.hour === undefined ? null : 0) : Number(args.day);
  const wantTick =
    wantDay === null ? 0 : wantDay * TICKS_PER_DAY + (Number(args.hour ?? 0) * TICKS_PER_DAY) / HOURS_PER_DAY;

  const url = `${base}?${benchQuery(args)}`;
  console.log(`screenshot: opening ${url}`);
  const page = await browser.newPage({
    viewport: { width: Number(args.width ?? 1280), height: Number(args.height ?? 720) },
  });
  try {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(msg.text());
    });
    await page.goto(url, { timeout: remaining() });

    // 1. The sim is live at the requested date (fast-forward done).
    const status = await page
      .waitForFunction(
        (tick) => {
          const s = window.Hollowmere?.status?.();
          if (s && s.errors.length > 0) return s;
          return s && s.ready && s.tickCount >= tick ? s : false;
        },
        wantTick,
        { timeout: remaining(), polling: 250 },
      )
      .then((h) => h.jsonValue())
      .catch(async (err) => {
        if (err?.name !== 'TimeoutError') throw err;
        const last = await page.evaluate(() => window.Hollowmere?.status?.() ?? null).catch(() => null);
        const where = last
          ? `sim ${last.ready ? 'live' : 'not ready'} at day ${last.day}, tick ${last.tickCount}`
          : 'page never reported status';
        throw new Error(`timed out after ${timeoutMs / 1000}s waiting for tick ${wantTick} (${where})`);
      });
    if (status.errors.length > 0) throw new Error(`page rejected URL params:\n  ${status.errors.join('\n  ')}`);
    // A running clock (--speed) may already be past the requested day's end.
    const running = args.speed !== undefined && args.speed !== '0';
    if (wantDay !== null && (running ? status.day < wantDay : status.day !== wantDay)) {
      throw new Error(`sim reports day ${status.day}, wanted day ${wantDay}`);
    }

    // 2. The game canvas shows the world, not just the clear colour.
    const canvas = page.locator('#app canvas').first();
    let share = 0;
    for (;;) {
      share = filledShare(await canvas.screenshot({ timeout: remaining() }));
      if (share >= MIN_FILLED_SHARE) break;
      if (Date.now() >= deadline) {
        throw new Error(
          `canvas is blank: ${(share * 100).toFixed(1)}% non-background pixels (need ${MIN_FILLED_SHARE * 100}%)`,
        );
      }
      await page.waitForTimeout(250);
    }
    if (pageErrors.length > 0) throw new Error(`page reported errors:\n  ${pageErrors.join('\n  ')}`);

    // 2a. --zoom Z: wheel up to integer zoom Z over the canvas centre (one notch
    // is one zoom step; the camera starts at 1x), then let a frame draw.
    if (args.zoom !== undefined) {
      const box = await canvas.boundingBox();
      if (!box) throw new Error('--zoom: the game canvas has no bounding box');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let z = 1; z < Number(args.zoom); z++) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(500);
    }

    // 2b. --fps S: the bench's average frame rate over S seconds of live play.
    let fps = null;
    if (args.fps !== undefined) {
      const seconds = Number(args.fps);
      if (Date.now() + seconds * 1000 > deadline)
        throw new Error(`--fps ${seconds} does not fit in the --timeout budget`);
      const hasMeter = await page.evaluate(() => typeof window.Hollowmere?.fpsReset === 'function');
      if (!hasMeter) throw new Error('page has no fps counter: is this a dev build with ?bench=?');
      // --throttle R: Chrome DevTools CPU throttling (R x slower) on the page's
      // main thread, where the renderer runs; the sim worker is not slowed.
      const throttle = Number(args.throttle ?? 1);
      let cdp = null;
      if (throttle > 1) {
        cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
        await page.waitForTimeout(1000); // settle into the slowed pace before measuring
      }
      await page.evaluate(() => window.Hollowmere.fpsReset());
      await page.waitForTimeout(seconds * 1000);
      fps = await page.evaluate(() => window.Hollowmere.fps());
      const tick = await page.evaluate(() => window.Hollowmere.status().tickCount);
      if (cdp) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await cdp.detach();
      }
      console.log(benchLine(args, fps, tick));
      if (pageErrors.length > 0) throw new Error(`page reported errors:\n  ${pageErrors.join('\n  ')}`);
    }

    // 3. Save the page as seen (re-open the panel: the canvas capture scrolled to the canvas).
    if (args.panel) {
      await page.evaluate((id) => document.getElementById(id)?.scrollIntoView(), args.panel);
    }
    const final = await page.evaluate(() => window.Hollowmere.status());
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, await page.screenshot());
    // Read right after the capture: the count of the frame just saved (or of a
    // frame drawn since; the world on screen is the same).
    const { placeholderCount, standInCount, placeholderKeys, standInKeys } = await page.evaluate(() => ({
      placeholderCount: window.Hollowmere.placeholderCount,
      standInCount: window.Hollowmere.standInCount,
      placeholderKeys: window.Hollowmere.placeholderKeys?.() ?? null,
      standInKeys: window.Hollowmere.standInKeys?.() ?? null,
    }));
    if (pageErrors.length > 0) throw new Error(`page reported errors:\n  ${pageErrors.join('\n  ')}`);
    console.log(
      `screenshot: saved ${args.out} (day ${final.day}, tick ${final.tickCount}, ${(share * 100).toFixed(1)}% of canvas drawn, ` +
        `${placeholderCount ?? 'unreported'} placeholders, ${standInCount ?? 'unreported'} stand-in frames)`,
    );

    // 4. --watch S: keep the clock running and take frames spread over S
    // seconds (out-t<N>s.png); they must show the tick advance and a villager
    // on a different tile.
    let watched = null;
    if (args.watch !== undefined) {
      watched = await watchSequence(page, args, out, remaining, wantTick);
      if (pageErrors.length > 0) throw new Error(`page reported errors:\n  ${pageErrors.join('\n  ')}`);
    }
    return {
      out: args.out,
      day: final.day,
      tickCount: final.tickCount,
      share,
      placeholderCount,
      standInCount,
      placeholderKeys,
      standInKeys,
      fps,
      watched,
    };
  } finally {
    await page.close();
  }
}

/** The sim tick and every villager's position and activity, from the page. */
function snapshot(page) {
  return page.evaluate(() => ({
    tickCount: window.Hollowmere.status().tickCount,
    villagers: window.Hollowmere.villagers?.() ?? [],
    progress: window.Hollowmere.progress?.() ?? { stockpileGoods: 0, stages: {} },
  }));
}

/** "stockpile 42 goods, 3/5 buildings active" for one frame. */
function progressSummary(progress) {
  const stages = Object.values(progress.stages);
  return `stockpile ${progress.stockpileGoods} goods, ${stages.filter((s) => s === 'active').length}/${stages.length} buildings active`;
}

/** "walk to 3, work at job 2 (bake 1, chop 1), carrying 1" for one frame. */
function activitySummary(villagers) {
  const count = (keyOf) => {
    const counts = new Map();
    for (const v of villagers) {
      const k = keyOf(v);
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
  };
  const carrying = villagers.filter((v) => v.carrying).length;
  return `${count((v) => v.action)}; work poses: ${count((v) => (v.action === 'work at job' ? v.work : null)) || 'none'}; carrying ${carrying}`;
}

/**
 * Watch the running page for args.watch seconds of game time at its speed:
 * args.frames frames, locked to sim ticks (watchStartTick, watchFrameStep),
 * each kept as out-t<N>s.png (N: its nominal second).
 * Throws when the first and last frames show a paused or frozen world.
 */
async function watchSequence(page, args, out, remaining, wantTick) {
  const seconds = Number(args.watch);
  const frames = Number(args.frames ?? DEFAULT_WATCH_FRAMES);
  if (seconds * 1000 > remaining()) throw new Error(`--watch ${seconds} does not fit in the --timeout budget`);
  const canvas = page.locator('#app canvas').first();
  // Each frame is kept as out-t<N>s.png with the data read right after it in
  // out-t<N>s.json (the canvas box, villagers, progress), for the pixel
  // acceptance (frameDiffProblems; rerun on saved frames with
  // `node scripts/screenshot-frame-diff.mjs <out.png>`). t0 is re-shot here
  // so its pixels and data are of the same moment.
  const diffFrames = [];
  const shoot = async (at) => {
    const file = watchFramePath(out, at);
    const png = await page.screenshot({ timeout: remaining() });
    const data = await snapshot(page);
    const record = { ...data, canvas: await canvas.boundingBox() };
    writeFileSync(file, png);
    writeFileSync(watchDataPath(file), JSON.stringify(record));
    diffFrames.push(diffFrame(png, record));
    return { file, data };
  };
  // Frames are locked to sim ticks (watchStartTick, watchFrameStep), so the
  // hours they show do not drift with how fast a loaded machine runs the clock.
  const tickNow = () => page.evaluate(() => window.Hollowmere.status().tickCount);
  const waitTick = async (target, onPoll = async () => {}) => {
    for (;;) {
      await onPoll();
      if ((await tickNow()) >= target) return;
      if (remaining() <= 1) throw new Error(`sim did not reach tick ${target} within the --timeout budget`);
      await page.waitForTimeout(WATCH_POLL_MS);
    }
  };
  if (args.day !== undefined || args.hour !== undefined) {
    await waitTick(watchStartTick(await tickNow(), wantTick, TICKS_PER_DAY));
  }
  const first = (await shoot(0)).data;
  const start = Date.now();
  const step = watchFrameStep(Number(args.speed), seconds, frames, TICKS_PER_DAY);
  console.log(
    `screenshot: watch t0s tick ${first.tickCount} (frames every ${step} ticks): ` +
      `${activitySummary(first.villagers)}; ${progressSummary(first.progress)}`,
  );
  const frameSnapshots = [first];
  // Villager positions once a second over the first WALK_WINDOW_SECONDS
  // (the page refreshes its villager list each second), for walkProblems.
  const walkSamples = [first];
  const walkEnd = start + Math.min(seconds, WALK_WINDOW_SECONDS) * 1000;
  let nextWalkSample = start + 1000;
  const sampleWalk = async () => {
    if (Date.now() < nextWalkSample || nextWalkSample > walkEnd) return;
    walkSamples.push(await snapshot(page));
    nextWalkSample += 1000;
  };
  let last = first;
  for (let i = 1; i < frames; i++) {
    const at = Math.round((seconds * i) / (frames - 1));
    await waitTick(first.tickCount + i * step, sampleWalk);
    const { file, data } = await shoot(at);
    last = data;
    frameSnapshots.push(last);
    console.log(
      `screenshot: watch t${at}s tick ${last.tickCount} saved ${file}: ${activitySummary(last.villagers)}; ${progressSummary(last.progress)}`,
    );
  }
  if (Date.now() <= walkEnd) walkSamples.push(last);
  const problems = [
    ...watchProblems(frameSnapshots),
    ...walkProblems(walkSamples, TICKS_PER_DAY),
    ...progressProblems(frameSnapshots, TICKS_PER_DAY),
    ...frameDiffProblems(diffFrames),
  ];
  console.log(`screenshot: ${frameDiffSummary(diffFrames)}`);
  if (problems.length > 0) throw new Error(`watched sequence is not live:\n  ${problems.join('\n  ')}`);
  const walkTicks = walkSamples[walkSamples.length - 1].tickCount - first.tickCount;
  console.log(
    `screenshot: walk check over the first ${WALK_WINDOW_SECONDS} s: ${walkSamples.length} samples, +${walkTicks} ticks` +
      (walkTicks < TICKS_PER_DAY ? ' (under a game day: not enforced)' : ' ok'),
  );
  const moved = movedCount(frameSnapshots);
  console.log(
    `screenshot: watch ok: tick ${first.tickCount} -> ${last.tickCount} (+${last.tickCount - first.tickCount}), ` +
      `${moved}/${last.villagers.length} villagers changed tile`,
  );
  return { first, last, moved };
}

/** A --watch samples villagers each real second, and --fps counts frames. */
export const measuresRealTime = true;

export async function run(argv, open = openHarness) {
  const args = parseArgs(argv);
  // An fps run measures headroom: no vsync or frame cap on either backend.
  const harness = await open({ gpu: args.gpu, uncapped: args.fps !== undefined });
  try {
    await captureShot(harness, args);
  } finally {
    await harness.close();
  }
}

await runAsScript(import.meta.url, run);
