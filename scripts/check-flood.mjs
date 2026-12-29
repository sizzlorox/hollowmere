#!/usr/bin/env node
/**
 * npm run -s check -- flood [--out docs/devlog/flood]
 *
 * Presses Flood in the debug menu of two towns half a year old: seed 45, with
 * a river beside its camp, and seed 14, with none within 89 tiles of it. Then
 * it follows the chronicle row to its place. Saves <out>-river.png and
 * <out>-clear.png: look for the town by the water in the first, and for open
 * country by the water in the second.
 *
 * Exits 0 when the river town's row counts buildings under water and the other
 * town's says it is clear of the river, each row leading to its place; else 1.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const DAY = 180;
const READY_TIMEOUT_MS = 300_000;
const TOWNS = [
  { name: 'river', seed: '45', says: /^The river floods: \d+ buildings? under water/ },
  { name: 'clear', seed: '14', says: /^The river floods, clear of the town$/ },
];

async function flood(harness, { name, seed, says }, out) {
  const page = await harness.browser.newPage({ viewport: VIEWPORT });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${harness.base}?${new URLSearchParams({ seed, day: String(DAY), hour: '9', debug: '1' })}`);
  await page.waitForFunction(
    (day) => {
      const s = window.Hollowmere?.status?.();
      return s && s.ready && s.day === day && window.Hollowmere.drawnRects;
    },
    DAY,
    { timeout: READY_TIMEOUT_MS, polling: 250 },
  );
  await settled(page);

  await page.keyboard.press('c'); // unfold the chronicle
  await page.click('#chronicle [data-chronicle-filter="disasters"]');
  await page.click('#observer-debug-menu button[data-disaster="flood"]');
  await settled(page);
  const row = page.locator('#chronicle .chronicle-entry[data-category="disasters"]').first();
  const text = (await row.locator('.chronicle-decision').innerText()).trim();
  const tile = await row.getAttribute('data-jump');
  await row.locator('.chronicle-decision').click();
  await page.waitForFunction(
    (want) => document.querySelector('canvas[data-selection-marker]')?.dataset.selectionMarker === want,
    tile,
  );
  await settled(page);
  await page.screenshot({ path: `${out}-${name}.png` });
  await page.close();
  if (errors.length > 0) throw new Error(`seed ${seed}: page errors: ${errors.join('; ')}`);
  if (!says.test(text)) throw new Error(`seed ${seed}: the chronicle says "${text}"`);
  console.log(`check-flood: OK, seed ${seed}: "${text}" at ${tile}`);
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-flood/flood');
  mkdirSync(dirname(out), { recursive: true });
  const harness = await openHarness();
  try {
    for (const town of TOWNS) await flood(harness, town, out);
  } finally {
    await harness.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`check-flood: ${err.message}`);
  process.exitCode = 1;
});
