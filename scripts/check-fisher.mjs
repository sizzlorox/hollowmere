#!/usr/bin/env node
/**
 * npm run check-fisher [-- --out docs/devlog/fisher]
 *
 * Plays seed 42 the way a person looking for the fisher would: opens the first
 * summer, jumps to the fisher's hut through the chronicle row that ordered it,
 * clicks the people about until the inspector says one is fishing, looks
 * closer, and lets the clock run until that fisher carries fish to the yard.
 * Saves <out>-fishing.png and <out>-carrying.png.
 *
 * Exits 0 when both are seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '128', hour: '10' };
const READY_TIMEOUT_MS = 180_000;
/** Real time each thing may take to happen on screen. */
const WATCH_TIMEOUT_MS = 180_000;
/** People to try near the hut before letting the clock run on. */
const WORKERS_NEAR = 6;
const ZOOM_NOTCHES = 1;
const FISHING = /fishing \d+(\.\d+)?%/;
const CARRYING_FISH = /Carrying:?\s*\d+ fish/i;

const inspector = (page) => page.locator('#inspector').innerText();
const setSpeed = (page, speed) => page.click(`button[data-speed="${speed}"]`);

/** Bring the hut to the middle of the view through the row that ordered it. */
async function jumpToHut(page) {
  await page.keyboard.press('c'); // unfold the chronicle
  await page.locator('#chronicle .chronicle-entry[data-jump]', { hasText: 'fisherHut' }).first().locator('.chronicle-decision').click();
  await page.waitForTimeout(1500);
  await page.keyboard.press('c'); // and fold it away, off the view
  await page.waitForTimeout(300);
}

/** Click the people nearest the hut, one after another, until the inspector
 *  shows one fishing. The camera follows whoever is clicked, so each click
 *  starts from the hut again. */
async function selectFisher(page) {
  const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const fromMiddle = (r) => Math.hypot(centre(r).x - VIEWPORT.width / 2, centre(r).y - VIEWPORT.height / 2);
  for (let nth = 0; nth < WORKERS_NEAR; nth++) {
    await jumpToHut(page);
    const { rects } = await page.evaluate(() => window.Hollowmere.drawnRects(['villager']));
    const near = rects.filter((r) => centre(r).y > 0 && centre(r).y < VIEWPORT.height && fromMiddle(r) < VIEWPORT.width / 2);
    const r = near.sort((a, b) => fromMiddle(a) - fromMiddle(b))[nth];
    if (!r) return false;
    // Either shoulder, then the middle: a click belongs to the front-most
    // sprite's whole rectangle, and a tree's covers half of who stands beside it.
    for (const lean of [-0.12, 0.12, 0]) {
      await page.mouse.click(centre(r).x + (r.right - r.left) * lean, centre(r).y);
      await page.waitForTimeout(500);
      const shown = await inspector(page);
      if (FISHING.test(shown)) return true;
      if (/Work:/.test(shown)) break; // someone else, and the camera is on them
    }
  }
  return false;
}

async function findFisher(page) {
  const deadline = Date.now() + WATCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await selectFisher(page)) return;
    // Both may be on the way with a load: give them a moment.
    await setSpeed(page, 1);
    await page.waitForTimeout(3000);
    await setSpeed(page, 0);
    await page.waitForTimeout(500);
  }
  throw new Error(`nobody near the hut is fishing; the inspector shows:\n${await inspector(page)}`);
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-fisher/fisher');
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
    // A town opened paused draws everyone mid-step from its last frame.
    await setSpeed(page, 3);
    await page.waitForTimeout(3000);
    await setSpeed(page, 0);
    await page.waitForTimeout(3000); // art loaded, camera settled

    await findFisher(page);
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    for (let i = 0; i < ZOOM_NOTCHES; i++) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(1000); // the camera follows whoever is selected
    const fishing = FISHING.exec(await inspector(page));
    if (!fishing) throw new Error(`the fisher stopped fishing while the clock stood; the inspector shows:\n${await inspector(page)}`);
    await page.screenshot({ path: `${out}-fishing.png` });

    await setSpeed(page, 1);
    try {
      await page.waitForFunction((p) => new RegExp(p, 'i').test(document.querySelector('#inspector')?.innerText ?? ''), CARRYING_FISH.source, {
        timeout: WATCH_TIMEOUT_MS,
        polling: 100,
      });
    } catch {
      throw new Error(`the fisher never carried fish; the inspector shows:\n${await inspector(page)}`);
    }
    await setSpeed(page, 0);
    await page.waitForTimeout(500); // the last step is drawn
    await page.screenshot({ path: `${out}-carrying.png` });

    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(`check-fisher: OK, "${fishing[0]}", then "${CARRYING_FISH.exec(await inspector(page))?.[0]}"`);
  } finally {
    await harness.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`check-fisher: ${err.message}`);
  process.exitCode = 1;
});
