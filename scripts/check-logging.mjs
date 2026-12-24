#!/usr/bin/env node
/**
 * npm run check-logging [-- --out out/check-logging]
 *
 * Opens the running game in headless Chromium, follows a settler who is
 * felling a tree and saves a frame just before the tree falls (before.png) and
 * one just after (after.png). All it knows comes from what the page shows: the
 * inspector's Work and Carrying rows and the HUD's count of standing trees.
 *
 * Exits 0 when the tree count dropped with the fall, within the same game day
 * (trees sprout and die only at midnight), and the logs are on the settler's
 * back; 1 otherwise.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openHarness } from './screenshot.mjs';

/** The founding afternoon of seed 42: this settler is part way through a tree. */
const START = { seed: '42', day: '0', hour: '14', select: 'villager:4', speed: '0' };
const ZOOM_NOTCHES = 2;
/** Chop at 3x up to here, then at 1x so the frame before the fall is close to it. */
const NEARLY_DOWN = 85;
const ABOUT_TO_FALL = 95;
const TIMEOUT_MS = 240_000;

/** What the page tells a player: how far through its tree the settler is (null
 *  while it fells none), its Carrying row and the trees standing on the map. */
export function readPage(inspector, hud) {
  const percent = /felling a tree ([\d.]+)%/.exec(inspector)?.[1];
  const trees = /(\d+) trees/.exec(hud)?.[1];
  return {
    percent: percent === undefined ? null : Number(percent),
    carrying: /Carrying:\s*(\d+ [a-z]+) →/i.exec(inspector)?.[1] ?? '',
    trees: trees === undefined ? null : Number(trees),
  };
}

/** Why the pair does not show a tree felled. Empty when it does. */
export function loggingProblems(before, after) {
  const problems = [];
  if (before.percent === null) problems.push('nobody is felling a tree in the first frame');
  if (after.percent !== null && after.percent >= (before.percent ?? 0)) problems.push('the tree is still being felled in the second frame');
  if (before.trees === null || after.trees === null) problems.push('the HUD shows no tree count');
  else if (after.trees >= before.trees) problems.push(`the HUD counted ${before.trees} trees before the fall and ${after.trees} after it`);
  if (!/\d+ log/.test(after.carrying)) problems.push(`the settler carries "${after.carrying}", not logs`);
  if (before.day !== after.day) problems.push(`the frames are of day ${before.day} and day ${after.day}`);
  return problems;
}

async function read(page) {
  const shown = await page.evaluate(() => ({
    inspector: document.getElementById('inspector')?.textContent ?? '',
    hud: document.getElementById('hud')?.textContent ?? '',
    status: window.Hollowmere.status(),
  }));
  return { ...readPage(shown.inspector, shown.hud), day: shown.status.day, tick: shown.status.tickCount };
}

const setSpeed = (page, speed) => page.click(`button[data-speed="${speed}"]`);

/** Let the game run at `speed` until the page reads as wanted, then pause. */
async function runUntil(page, speed, wanted, what) {
  const deadline = Date.now() + TIMEOUT_MS;
  await setSpeed(page, speed);
  for (;;) {
    const now = await read(page);
    if (wanted(now)) break;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(100);
  }
  await setSpeed(page, 0);
  await page.waitForTimeout(600); // the last packets land and the frame draws
  return read(page);
}

async function main() {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : 'out/check-logging';
  mkdirSync(out, { recursive: true });
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(START)}`, { timeout: TIMEOUT_MS });
    await page.waitForFunction((day) => window.Hollowmere?.status?.().ready && window.Hollowmere.status().day >= day, Number(START.day), { timeout: TIMEOUT_MS, polling: 250 });
    await page.waitForTimeout(2500);
    const box = await page.locator('#app canvas').first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < ZOOM_NOTCHES; i++) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(100);
    }

    await runUntil(page, 3, (now) => now.percent >= NEARLY_DOWN, `a tree ${NEARLY_DOWN}% felled`);
    await page.keyboard.press('f'); // the camera stays: both frames show the same ground
    const before = await runUntil(page, 1, (now) => now.percent >= ABOUT_TO_FALL, `a tree ${ABOUT_TO_FALL}% felled`);
    writeFileSync(join(out, 'before.png'), await page.screenshot());
    const after = await runUntil(page, 1, (now) => now.percent === null, 'the tree to fall');
    writeFileSync(join(out, 'after.png'), await page.screenshot());

    const problems = [...errors, ...loggingProblems(before, after)];
    console.log(`check-logging: before ${JSON.stringify(before)}\ncheck-logging: after  ${JSON.stringify(after)}`);
    for (const p of problems) console.error(`check-logging: FAIL ${p}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log(`check-logging: ok, ${before.trees} -> ${after.trees} trees, carrying ${after.carrying}`);
  } finally {
    await harness.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((err) => {
    console.error(`check-logging: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
