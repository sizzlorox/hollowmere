#!/usr/bin/env node
/**
 * npm run check-smoke [-- --out docs/devlog/smoke-and-dirt/smoke]
 *
 * Opens a winter town (seed 42) paused in headless Chromium, drags the map
 * until the chimneys are in the middle (the opening view takes in whoever is
 * far off, and can leave the houses outside it), takes FRAMES consecutive
 * shots STEP_MS apart, and checks the chimney smoke a person sees: at every step some chimney's plume must have changed on screen
 * (window.Hollowmere.smoke() says where the chimneys are), and no puff may
 * rise a villager's height above its chimney. Saves the town and a crop of
 * the liveliest chimney from each frame as <out>-town.png, <out>-1.png ...
 *
 * Exits 0 when that holds, 1 otherwise.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { decodePng } from './png-pixels.js';
import { openHarness } from './screenshot.mjs';
import { isMain } from './is-main.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '640', hour: '12' };
const READY_TIMEOUT_MS = 180_000;
const FRAMES = 6;
const STEP_MS = 300;
/** A villager figure at zoom 1, in px: a plume must stay below this. */
const VILLAGER_PX = 41;
/** The plume's box around a chimney at zoom 1: beside and above it, px. */
const PLUME = { side: 30, up: VILLAGER_PX };
/** A channel must move this much to count (rounding of tints is less). */
const CHANGE = 6;
/** Fewest changed pixels between two frames that count as moving smoke. */
const MIN_MOVED = 12;

/** How many pixels inside `box` differ between two decoded frames. */
export function changedPixels(a, b, box) {
  let count = 0;
  for (let y = Math.max(0, box.top); y < Math.min(a.height, box.bottom); y++) {
    for (let x = Math.max(0, box.left); x < Math.min(a.width, box.right); x++) {
      const i = (y * a.width + x) * 4;
      if ([0, 1, 2].some((c) => Math.abs(a.rgba[i + c] - b.rgba[i + c]) > CHANGE)) count++;
    }
  }
  return count;
}

/** The screen box the plume of `emitter` can cover. */
export function plumeBox(emitter, zoom) {
  return {
    left: Math.floor(emitter.x - PLUME.side * zoom),
    right: Math.ceil(emitter.x + PLUME.side * zoom),
    top: Math.floor(emitter.y - PLUME.up * zoom),
    bottom: Math.ceil(emitter.y),
  };
}

/** Why the smoke is wrong. `moved` is, per chimney, the pixels changed at
 *  each step; `rises` how far each puff is above the highest chimney near it. */
export function smokeProblems(moved, rises) {
  if (moved.length === 0) return ['no chimney smokes in the clear in the winter town'];
  const problems = [];
  const still = moved.filter((steps) => steps.some((n) => n < MIN_MOVED)).length;
  if (still === moved.length) problems.push(`the smoke stands still over all ${still} chimneys`);
  const tallest = Math.max(0, ...rises);
  if (tallest >= VILLAGER_PX)
    problems.push(`a puff is ${tallest.toFixed(0)} px above its chimney, a villager is ${VILLAGER_PX}`);
  return problems;
}

/** How far a puff is above the chimney it came from (the nearest one below
 *  it), in px at zoom 1. */
export function puffRise(puff, { emitters, zoom }) {
  const below = emitters.filter((e) => e.y >= puff.y - 1 && Math.abs(e.x - puff.x) <= 60 * zoom);
  const from = below.sort((a, b) => Math.hypot(a.x - puff.x, a.y - puff.y) - Math.hypot(b.x - puff.x, b.y - puff.y))[0];
  return from ? (from.y - puff.y) / zoom : Infinity;
}

/** Drag the map until the middle of the chimneys is the middle of the view. */
async function showChimneys(page) {
  const { emitters } = await page.evaluate(() => window.Hollowmere.smoke());
  const chimneys = emitters.filter((e) => e.key.startsWith('chimney:'));
  if (chimneys.length === 0) return;
  const middle = (values) => (Math.min(...values) + Math.max(...values)) / 2;
  const centre = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };
  const by = { x: centre.x - middle(chimneys.map((e) => e.x)), y: centre.y - middle(chimneys.map((e) => e.y)) };
  await page.mouse.move(centre.x - by.x / 2, centre.y - by.y / 2);
  await page.mouse.down();
  await page.mouse.move(centre.x + by.x / 2, centre.y + by.y / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(1000); // the map has stopped
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-smoke/smoke');
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: VIEWPORT });
    await page.goto(`${harness.base}?${new URLSearchParams(QUERY)}`);
    await page.waitForFunction(
      (day) => {
        const s = window.Hollowmere?.status?.();
        return s && s.ready && s.day === day && window.Hollowmere.smoke;
      },
      Number(QUERY.day),
      { timeout: READY_TIMEOUT_MS, polling: 250 },
    );
    await page.waitForTimeout(3000); // art loaded, the camera settled on the town
    await showChimneys(page);
    const shots = [];
    const states = [];
    for (let i = 0; i < FRAMES; i++) {
      states.push(await page.evaluate(() => window.Hollowmere.smoke()));
      shots.push(await page.screenshot());
      await page.waitForTimeout(STEP_MS);
    }
    const frames = shots.map((s) => decodePng(s));
    const { emitters, zoom } = states[0];
    // A worker swings its tool even while the clock is stopped: judge only
    // chimneys with nobody in the plume's box, where just smoke can move.
    const { rects } = await page.evaluate(() => window.Hollowmere.drawnRects(['villager', 'animal']));
    const chimneys = emitters.filter((e) => {
      const box = plumeBox(e, zoom);
      const inside = (r) => r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
      return e.key.startsWith('chimney:') && !rects.some(inside);
    });
    const moved = chimneys.map((e) => frames.slice(1).map((f, i) => changedPixels(frames[i], f, plumeBox(e, zoom))));
    const rises = states.flatMap((s) => s.puffs.map((p) => puffRise(p, s)));

    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(`${out}-town.png`, shots[0]);
    if (chimneys.length > 0) {
      const least = moved.map((steps) => Math.min(...steps));
      const e = chimneys[least.indexOf(Math.max(...least))];
      const clip = {
        x: Math.max(0, Math.round(e.x) - 60),
        y: Math.max(0, Math.round(e.y) - 60),
        width: 120,
        height: 120,
      };
      for (let i = 0; i < FRAMES; i++) {
        writeFileSync(`${out}-${i + 1}.png`, await page.screenshot({ clip }));
        await page.waitForTimeout(STEP_MS);
      }
    }
    const problems = smokeProblems(moved, rises);
    if (problems.length > 0) throw new Error(problems.join('\n  '));
    console.log(
      `check-smoke: OK, ${chimneys.length} chimneys, ${states[0].puffs.length} puffs, highest ${Math.max(...rises).toFixed(0)} px above its chimney`,
    );
  } finally {
    await harness.close();
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`check-smoke: ${err.message}`);
    process.exitCode = 1;
  });
}
