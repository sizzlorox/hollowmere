#!/usr/bin/env node
/**
 * npm run check-harvest [-- --out docs/devlog/harvest]
 *
 * Plays seed 42's second harvest the way a person watching it would: opens the
 * morning the grain stands ripe, clicks on buildings until the inspector shows
 * a ripe field, and lets the clock run until it says the field is being cut,
 * that the cutting has got further, and at last that the field lies bare. Saves
 * <out>-cutting.png and <out>-bare.png.
 *
 * Exits 0 when all of it is seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { playUntil, settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '559', hour: '6' };
const READY_TIMEOUT_MS = 180_000;
/** Real time each thing may take to happen on screen. */
const WATCH_TIMEOUT_MS = 180_000;
const RIPE = /ripe grain, (\d+)% (?:cut|done)/;
const CUTTING = /cutting the ripe grain, (\d+)% done/;
const BARE = /bare until the spring sowing/;

const inspector = (page) => page.locator('#inspector').innerText();

/** Let the clock run at `speed` until the inspector's text passes `wanted`; the text. */
const runUntil = (page, speed, wanted, what) =>
  playUntil(page, speed, () => inspector(page), wanted, what, WATCH_TIMEOUT_MS);

/** Click the buildings in view, nearest the middle first, until one is a ripe field. */
async function selectRipeField(page) {
  const { rects } = await page.evaluate(() => window.Hollowmere.drawnRects(['building']));
  const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const fromMiddle = (r) => Math.hypot(centre(r).x - VIEWPORT.width / 2, centre(r).y - VIEWPORT.height / 2);
  for (const r of rects.sort((a, b) => fromMiddle(a) - fromMiddle(b))) {
    await page.mouse.click(centre(r).x, centre(r).y);
    await settled(page);
    if (RIPE.test(await inspector(page))) return;
  }
  throw new Error(`no click selected a ripe field; the inspector shows:\n${await inspector(page)}`);
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-harvest/harvest');
  mkdirSync(dirname(out), { recursive: true });
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: VIEWPORT });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(QUERY)}`);
    await page.waitForFunction(
      (day) => {
        const s = window.Hollowmere?.status?.();
        return s && s.ready && s.day === day && window.Hollowmere.drawnRects;
      },
      Number(QUERY.day),
      { timeout: READY_TIMEOUT_MS, polling: 250 },
    );
    await settled(page);

    await selectRipeField(page);
    const share = (text) => Number(CUTTING.exec(text)?.[1] ?? -1);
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

main(process.argv.slice(2)).catch((err) => {
  console.error(`check-harvest: ${err.message}`);
  process.exitCode = 1;
});
