#!/usr/bin/env node
/**
 * npm run check-fire [-- --out docs/devlog/fire]
 *
 * Opens seed 42 two years in, when the town reaches 30 tiles from its camp, and
 * presses Fire in the debug menu, a building a press, until one that far out
 * burns. Then it follows that chronicle row to the building and lets a day go
 * by. Saves <out>-breaks-out.png and <out>-day-after.png: look for the flames
 * on the building in the middle.
 *
 * Exits 0 when the chronicle has the far building burn and its row leads there,
 * 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { playOn, settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '720', hour: '9', debug: '1' };
const READY_TIMEOUT_MS = 300_000;
/** The camp of seed 42 (src/sim/camp.ts campOrigin). */
const CAMP = { x: 128, y: 128 };
const FAR_TILES = 30;
const MOST_PRESSES = 60;
const MINUTES_PER_DAY = 1440;

/** Press Fire for the `press`th time; the chronicle row it adds, with the tile
 *  it points at. The town is paused, so the fires share one minute, and the
 *  chronicle lists those of one minute in the order they came. */
async function setFire(page, press) {
  await page.click('#observer-debug-menu button[data-disaster="fire"]');
  await settled(page);
  const row = page.locator('#chronicle .chronicle-entry[data-category="disasters"]').nth(press - 1);
  const text = (await row.locator('.chronicle-decision').innerText()).trim();
  const [, x, y] = /^tile:(\d+),(\d+)$/.exec((await row.getAttribute('data-jump')) ?? '') ?? [];
  return { row, text, x: Number(x), y: Number(y) };
}

/** Press Fire until a building FAR_TILES or more from the camp catches. */
async function setFarFire(page) {
  for (let press = 1; press <= MOST_PRESSES; press++) {
    const fire = await setFire(page, press);
    if (!/^Fire breaks out in the /.test(fire.text) || /in the camp/.test(fire.text)) {
      throw new Error(`press ${press}: no building ${FAR_TILES} tiles out had burnt when the chronicle said "${fire.text}"`);
    }
    const tiles = Math.max(Math.abs(fire.x - CAMP.x), Math.abs(fire.y - CAMP.y));
    if (tiles >= FAR_TILES) return { ...fire, tiles, press };
  }
  throw new Error(`${MOST_PRESSES} fires, none ${FAR_TILES} tiles from the camp`);
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-fire/fire');
  mkdirSync(dirname(out), { recursive: true });
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: VIEWPORT });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(QUERY)}`);
    await page.waitForFunction((day) => {
      const s = window.Hollowmere?.status?.();
      return s && s.ready && s.day === day && window.Hollowmere.drawnRects;
    }, Number(QUERY.day), { timeout: READY_TIMEOUT_MS, polling: 250 });
    await settled(page);

    await page.keyboard.press('c'); // unfold the chronicle
    await page.click('#chronicle [data-chronicle-filter="disasters"]');
    const fire = await setFarFire(page);
    await fire.row.locator('.chronicle-decision').click();
    const tile = `tile:${fire.x},${fire.y}`;
    await page.waitForFunction((want) => document.querySelector('canvas[data-selection-marker]')?.dataset.selectionMarker === want, tile);
    await page.keyboard.press('c'); // and fold it away, off the view
    await settled(page);
    await page.screenshot({ path: `${out}-breaks-out.png` });
    await playOn(page, 100, MINUTES_PER_DAY);
    await page.screenshot({ path: `${out}-day-after.png` });

    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(`check-fire: OK, "${fire.text}" at ${fire.x},${fire.y}, ${fire.tiles} tiles from the camp (press ${fire.press})`);
  } finally {
    await harness.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`check-fire: ${err.message}`);
  process.exitCode = 1;
});
