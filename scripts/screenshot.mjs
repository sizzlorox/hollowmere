#!/usr/bin/env node
/**
 * npm run screenshot -- --day 200 [--seed 42] [--hour 12] --out docs/devlog/x.png
 *                       [--select villager:3] [--panel statistics] [--debug fertility,disease]
 *                       [--timeout 180] [--width 1280] [--height 720]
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
const URL_FLAGS = ['seed', 'day', 'hour', 'select', 'panel', 'debug'];
const SCRIPT_FLAGS = ['out', 'timeout', 'width', 'height'];

function fail(message) {
  console.error(`screenshot: ${message}`);
  process.exitCode = 1;
}

/** `--key value` pairs; throws on an unknown flag or a missing value. */
function parseArgs(argv) {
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
  for (const key of ['timeout', 'width', 'height', 'day', 'hour']) {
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

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message);
    return;
  }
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

  const server = await createServer({ server: { port: 5173, strictPort: false }, logLevel: 'error' });
  let browser;
  try {
    await server.listen();
    const base = server.resolvedUrls?.local[0];
    if (!base) throw new Error('vite dev server did not report a local URL');
    const url = `${base}?${query.toString()}`;
    console.log(`screenshot: opening ${url}`);

    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({
      viewport: { width: Number(args.width ?? 1280), height: Number(args.height ?? 720) },
    });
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

    // 3. Save the page as seen (re-open the panel: the canvas capture scrolled to the canvas).
    if (args.panel) {
      await page.evaluate((id) => document.getElementById(id)?.scrollIntoView(), args.panel);
    }
    const final = await page.evaluate(() => window.Hollowmere.status());
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, await page.screenshot());
    console.log(
      `screenshot: saved ${args.out} (day ${final.day}, tick ${final.tickCount}, ${(share * 100).toFixed(1)}% of canvas drawn)`,
    );
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  } finally {
    await browser?.close();
    await server.close();
  }
}

await main();
