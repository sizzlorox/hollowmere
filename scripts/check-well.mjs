#!/usr/bin/env node
/**
 * npm run check-well [-- --out docs/devlog/well]
 *
 * Plays seed 42 the way a person watching the well would: opens the second
 * month at dawn, finds the well through the chronicle row that ordered it,
 * clicks it, and lets the clock run at 1x until the inspector says it is
 * giving water to a villager. Then it starts a fire from the debug menu and
 * lets the clock run until the inspector counts the bucket line. Saves
 * <out>-drinking.png and <out>-bucket-line.png.
 *
 * Exits 0 when both are seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '41', hour: '6', debug: '1' };
const READY_TIMEOUT_MS = 180_000;
/** Real time each thing may take to happen on screen. */
const WATCH_TIMEOUT_MS = 180_000;
const DRINKING = 'giving water to [0-9]+ villagers?';
/** The fewest people that read as a line. */
const BUCKET_LINE = 'bucket line to the fire: [3-9] people';

const inspector = (page) => page.locator('#inspector').innerText();

/** Click `speed` and wait until the inspector's text matches `pattern`, then pause. */
async function runUntil(page, speed, pattern) {
  await page.click(`button[data-speed="${speed}"]`);
  try {
    await page.waitForFunction((p) => new RegExp(p).test(document.querySelector('#inspector')?.innerText ?? ''), pattern, {
      timeout: WATCH_TIMEOUT_MS,
      polling: 100,
    });
  } catch {
    throw new Error(`the inspector never showed /${pattern}/; it shows:\n${await inspector(page)}`);
  }
  await page.click('button[data-speed="0"]');
  await page.waitForTimeout(500); // the last step is drawn
  return new RegExp(pattern).exec(await inspector(page))?.[0] ?? pattern;
}

/** Click the well: its chronicle row centres the camera on it, then each
 *  building near the middle of the view is clicked until one is the well. */
async function selectWell(page) {
  await page.keyboard.press('c'); // unfold the chronicle
  await page.locator('#chronicle .chronicle-entry[data-jump]', { hasText: 'orders well' }).first().locator('.chronicle-decision').click();
  await page.waitForTimeout(1500);
  await page.keyboard.press('c'); // and fold it away, off the view
  if (/\bwell\b/i.test(await inspector(page))) return;
  const { rects } = await page.evaluate(() => window.Hollowmere.drawnRects(['building']));
  const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const fromMiddle = (r) => Math.hypot(centre(r).x - VIEWPORT.width / 2, centre(r).y - VIEWPORT.height / 2);
  for (const r of rects.sort((a, b) => fromMiddle(a) - fromMiddle(b))) {
    await page.mouse.click(centre(r).x, centre(r).y);
    await page.waitForTimeout(300);
    if (/\bwell\b/i.test(await inspector(page))) return;
  }
  throw new Error(`no click selected the well; the inspector shows:\n${await inspector(page)}`);
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-well/well');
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
    await page.waitForTimeout(3000); // art loaded, camera settled on the town

    await selectWell(page);
    const drinking = await runUntil(page, 1, DRINKING);
    await page.screenshot({ path: `${out}-drinking.png` });

    await page.click('#observer-debug-menu button[data-disaster="fire"]');
    const line = await runUntil(page, 3, BUCKET_LINE);
    await page.screenshot({ path: `${out}-bucket-line.png` });

    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(`check-well: OK, "${drinking}", then "${line}"`);
  } finally {
    await harness.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`check-well: ${err.message}`);
  process.exitCode = 1;
});
