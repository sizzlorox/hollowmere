#!/usr/bin/env node
/**
 * npm run -s check -- harvest [--crop vegetables] [--out docs/devlog/harvest]
 *
 * Plays seed 42's second harvest the way a person watching it would: opens the
 * morning the grain (or `--crop`) stands ripe, clicks on buildings until the
 * inspector shows a ripe field, and lets the clock run until it says the field
 * is being cut, that the cutting has got further, and at last that the field
 * lies bare. Saves <out>-ripe.png, <out>-cutting.png and <out>-bare.png.
 *
 * Exits 0 when all of it is seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { runAsScript } from './is-main.mjs';
import { playUntil, settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
/** The day each crop stands ripe and uncut in seed 42's second year. */
const RIPE_DAY = { grain: '559', vegetables: '548' };
const READY_TIMEOUT_MS = 180_000;
/** Real time each thing may take to happen on screen. */
const WATCH_TIMEOUT_MS = 180_000;
const BARE = /bare until the spring sowing/;

const inspector = (page) => page.locator('#inspector').innerText();

/** Let the clock run at `speed` until the inspector's text passes `wanted`; the text. */
const runUntil = (page, speed, wanted, what) =>
  playUntil(page, speed, () => inspector(page), wanted, what, WATCH_TIMEOUT_MS);

/** Where each building in view is drawn now. */
const buildingsDrawn = async (page) => (await page.evaluate(() => window.Hollowmere.drawnRects(['building']))).rects;

/** Click the buildings in view, nearest the middle first, until the inspector
 *  reads `ripe`: in the centre, then on either side, as a neighbour may stand
 *  in front of part of a field. A click that lands on a villager moves the
 *  camera with them, so each building is looked up again before its clicks. */
async function selectRipeField(page, ripe) {
  const rects = await buildingsDrawn(page);
  const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const fromMiddle = (r) => Math.hypot(centre(r).x - VIEWPORT.width / 2, centre(r).y - VIEWPORT.height / 2);
  for (const { key } of rects.sort((a, b) => fromMiddle(a) - fromMiddle(b))) {
    for (const side of [0, -1 / 4, 1 / 4]) {
      const r = (await buildingsDrawn(page)).find((now) => now.key === key);
      if (!r) break; // the camera has left it behind
      await page.mouse.click(centre(r).x + side * (r.right - r.left), centre(r).y);
      await settled(page);
      if (ripe.test(await inspector(page))) return;
    }
  }
  throw new Error(`no click selected a ripe field; the inspector shows:\n${await inspector(page)}`);
}

/** It looks again after every few frames of play, for most of a harvest. */
export const fps = 18;

export async function run(argv, open = openHarness) {
  const option = (name, otherwise) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : otherwise);
  const crop = option('--crop', 'grain');
  if (!Object.hasOwn(RIPE_DAY, crop)) throw new Error(`--crop is one of ${Object.keys(RIPE_DAY).join(', ')}`);
  const query = { seed: '42', day: RIPE_DAY[crop], hour: '6' };
  const ripe = new RegExp(`ripe ${crop}, (\\d+)% (?:cut|done)`);
  const cutting = new RegExp(`cutting the ripe ${crop}, (\\d+)% done`);
  const out = resolve(option('--out', `out/check-harvest/${crop === 'grain' ? 'harvest' : crop}`));
  mkdirSync(dirname(out), { recursive: true });
  const harness = await open();
  try {
    const page = await harness.browser.newPage({ viewport: VIEWPORT });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(query)}`);
    await page.waitForFunction(
      (day) => {
        const s = window.Hollowmere?.status?.();
        return s && s.ready && s.day === day && window.Hollowmere.drawnRects;
      },
      Number(query.day),
      { timeout: READY_TIMEOUT_MS, polling: 250 },
    );
    await settled(page);

    await selectRipeField(page, ripe);
    await page.screenshot({ path: `${out}-ripe.png` });
    const share = (text) => Number(cutting.exec(text)?.[1] ?? -1);
    const first = share(await runUntil(page, 3, (now) => share(now) >= 0, 'a farmer cutting the field'));
    const later = share(await runUntil(page, 10, (now) => share(now) > first + 5, 'the cutting getting further'));
    await page.screenshot({ path: `${out}-cutting.png` });
    await runUntil(page, 30, (now) => BARE.test(now), 'the field lying bare');
    await page.screenshot({ path: `${out}-bare.png` });

    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(`check-harvest: OK, the field was ${first}% cut, then ${later}%, then bare`);
  } finally {
    await harness.close();
  }
}

await runAsScript(import.meta.url, run);
