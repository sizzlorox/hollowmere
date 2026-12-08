#!/usr/bin/env node
/**
 * npm run screenshot -- --day 200 [--seed 42] [--hour 12] --out docs/devlog/x.png
 *                       [--select villager:3] [--panel statistics] [--debug fertility,disease]
 *                       [--timeout 180] [--width 1280] [--height 720] [--zoom 3]
 * npm run screenshot -- --bench 500 --fps 30 [--gpu hardware] --out docs/devlog/23-bench.png
 *
 * --bench N opens the dev-only N-villager bench world; --fps S then records
 * the fps counter's average over S seconds of live play before the capture.
 * --gpu hardware uses the machine's GPU instead of software GL (swiftshader).
 * --zoom Z wheels the camera to integer zoom Z before the capture (the camera
 * centres on a --select'ed entity, so this is a close-up of it).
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
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { decodePng } from './png-pixels.js';

/** Same calendar as the sim (src/sim/config.ts reads it from here too). */
const TICKS_PER_DAY = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar.ticksPerDay;
const HOURS_PER_DAY = 24;
/** Renderer clear colour (Renderer.ts backgroundColor 0x1a1a1a). */
const BACKGROUND = [0x1a, 0x1a, 0x1a];
/** A channel this close to the background still counts as background (covers
 *  the translucent dark text box over the canvas). */
const BACKGROUND_TOLERANCE = 24;
/** Below this share of non-background pixels the canvas is blank. */
const MIN_FILLED_SHARE = 0.1;

/** Flags passed straight through to the page as URL params. */
const URL_FLAGS = ['seed', 'day', 'hour', 'select', 'panel', 'debug', 'bench'];
const SCRIPT_FLAGS = ['out', 'timeout', 'width', 'height', 'fps', 'gpu', 'zoom'];

function fail(message) {
  console.error(`screenshot: ${message}`);
  process.exitCode = 1;
}

/** `--key value` pairs; throws on an unknown flag or a missing value. */
export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    const key = flag.startsWith('--') ? flag.slice(2) : '';
    if (![...URL_FLAGS, ...SCRIPT_FLAGS].includes(key)) {
      throw new Error(`unknown argument ${flag}; flags: ${[...URL_FLAGS, ...SCRIPT_FLAGS].map((f) => `--${f}`).join(' ')}`);
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} needs a value`);
    }
    args[key] = value;
  }
  if (!args.out) throw new Error('--out <file.png> is required');
  if (args.fps !== undefined && args.bench === undefined) throw new Error('--fps needs --bench <villagers> (the fps counter runs in the bench world)');
  if (args.gpu !== undefined && !['software', 'hardware'].includes(args.gpu)) {
    throw new Error(`--gpu must be software or hardware, got ${args.gpu}`);
  }
  for (const key of ['timeout', 'width', 'height', 'day', 'hour', 'fps', 'bench', 'zoom']) {
    if (args[key] !== undefined && !/^\d+$/.test(args[key])) {
      throw new Error(`--${key} must be a non-negative integer, got ${args[key]}`);
    }
  }
  return args;
}

/** Share of pixels that differ from the background in a PNG. */
function filledShare(png) {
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
  return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(uncapped ? UNCAPPED : [])];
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
 *   placeholderCount: number | undefined, standInCount: number | undefined, fps: object | null }>}
 */
export async function captureShot({ base, browser }, args) {
  const timeoutMs = Number(args.timeout ?? 180) * 1000;
  const deadline = Date.now() + timeoutMs;
  const remaining = () => Math.max(1, deadline - Date.now());
  const query = new URLSearchParams();
  for (const key of URL_FLAGS) {
    if (args[key] !== undefined) query.set(key, args[key]);
  }
  const wantDay = args.day === undefined ? (args.hour === undefined ? null : 0) : Number(args.day);
  const wantTick =
    wantDay === null ? 0 : wantDay * TICKS_PER_DAY + (Number(args.hour ?? 0) * TICKS_PER_DAY) / HOURS_PER_DAY;

  const url = `${base}?${query.toString()}`;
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
        const where = last ? `sim ${last.ready ? 'live' : 'not ready'} at day ${last.day}, tick ${last.tickCount}` : 'page never reported status';
        throw new Error(`timed out after ${timeoutMs / 1000}s waiting for tick ${wantTick} (${where})`);
      });
    if (status.errors.length > 0) throw new Error(`page rejected URL params:\n  ${status.errors.join('\n  ')}`);
    if (wantDay !== null && status.day !== wantDay) {
      throw new Error(`sim reports day ${status.day}, wanted day ${wantDay}`);
    }

    // 2. The game canvas shows the world, not just the clear colour.
    const canvas = page.locator('#app canvas').first();
    let share = 0;
    for (;;) {
      share = filledShare(await canvas.screenshot({ timeout: remaining() }));
      if (share >= MIN_FILLED_SHARE) break;
      if (Date.now() >= deadline) {
        throw new Error(`canvas is blank: ${(share * 100).toFixed(1)}% non-background pixels (need ${MIN_FILLED_SHARE * 100}%)`);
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
      if (Date.now() + seconds * 1000 > deadline) throw new Error(`--fps ${seconds} does not fit in the --timeout budget`);
      const hasMeter = await page.evaluate(() => typeof window.Hollowmere?.fpsReset === 'function');
      if (!hasMeter) throw new Error('page has no fps counter: is this a dev build with ?bench=?');
      await page.evaluate(() => window.Hollowmere.fpsReset());
      await page.waitForTimeout(seconds * 1000);
      fps = await page.evaluate(() => window.Hollowmere.fps());
      const tick = await page.evaluate(() => window.Hollowmere.status().tickCount);
      console.log(
        `screenshot: bench ${args.bench} villagers, ${fps.seconds.toFixed(1)} s: average ${fps.average.toFixed(1)} fps ` +
          `(${fps.frames} frames, last second ${fps.current.toFixed(1)} fps, worst frame ${fps.worstFrameMs.toFixed(0)} ms, sim tick ${tick})`,
      );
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
    const { placeholderCount, standInCount } = await page.evaluate(() => ({
      placeholderCount: window.Hollowmere.placeholderCount,
      standInCount: window.Hollowmere.standInCount,
    }));
    if (pageErrors.length > 0) throw new Error(`page reported errors:\n  ${pageErrors.join('\n  ')}`);
    console.log(
      `screenshot: saved ${args.out} (day ${final.day}, tick ${final.tickCount}, ${(share * 100).toFixed(1)}% of canvas drawn, ` +
        `${placeholderCount ?? 'unreported'} placeholders, ${standInCount ?? 'unreported'} stand-in frames)`,
    );
    return { out: args.out, day: final.day, tickCount: final.tickCount, share, placeholderCount, standInCount, fps };
  } finally {
    await page.close();
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message);
    return;
  }
  let harness;
  try {
    // An fps run measures headroom: no vsync or frame cap on either backend.
    harness = await openHarness({ gpu: args.gpu, uncapped: args.fps !== undefined });
    await captureShot(harness, args);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  } finally {
    await harness?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
