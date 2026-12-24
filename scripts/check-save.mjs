#!/usr/bin/env node
/**
 * npm run check-save [-- --out out/check-save]
 *
 * Saves a town and loads it the way a player does. In headless Chromium it
 * opens seed 42 paused with the debug menu, strikes two disasters, notes the
 * chronicle's disaster rows and downloads a save. It then opens the game anew
 * on another seed, picks that file with Load, and checks that the same rows
 * are listed and that saving again at once gives the same state, field by
 * field. Leaves <out>/saved.png and <out>/loaded.png.
 *
 * Exits 0 when that holds, 1 otherwise.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const SAVED = { seed: '42', day: '40', hour: '11', debug: '1' };
const OTHER = { seed: '7', debug: '1' };
const STRIKES = ['fire', 'storm'];
const READY_TIMEOUT_MS = 180_000;
const SHOW_MS = 30_000;
const DISASTER_ROW = '#chronicle .chronicle-entry[data-category="disasters"]';

/** The paths at which two saves differ, at most `limit` of them. */
export function differences(a, b, limit = 10, path = 'save') {
  if (Object.is(a, b)) return [];
  const bothObjects = typeof a === 'object' && typeof b === 'object' && a !== null && b !== null;
  if (!bothObjects || Array.isArray(a) !== Array.isArray(b)) return [path];
  const found = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (found.length >= limit) break;
    found.push(...differences(a[key], b[key], limit - found.length, `${path}.${key}`));
  }
  return found;
}

/** Why the loaded game is not the saved one. */
export function saveProblems(saved, loaded) {
  const problems = [];
  if (saved.rows.length < STRIKES.length) problems.push(`only ${saved.rows.length} disaster row(s) before the save, ${STRIKES.length} struck`);
  if (JSON.stringify(saved.rows) !== JSON.stringify(loaded.rows)) {
    problems.push(`disaster rows changed: ${JSON.stringify(saved.rows)} became ${JSON.stringify(loaded.rows)}`);
  }
  const differ = differences(saved.file, loaded.file);
  if (differ.length > 0) problems.push(`the loaded town differs from the save at ${differ.join(', ')}`);
  return problems;
}

/** Open the game on `query`, paused, its chronicle showing disasters. */
async function openGame(harness, query) {
  const page = await harness.browser.newPage({ viewport: VIEWPORT, acceptDownloads: true });
  await page.goto(`${harness.base}?${new URLSearchParams(query)}`, { timeout: READY_TIMEOUT_MS });
  await page.waitForFunction(() => window.Hollowmere?.status?.()?.ready, null, { timeout: READY_TIMEOUT_MS, polling: 250 });
  await page.click('#controls button[data-speed="0"]');
  await page.click('#controls button[data-action="world"]');
  await page.keyboard.press('c');
  await page.click('#chronicle [data-chronicle-filter="disasters"]');
  return page;
}

const waitForStatus = (page, start) =>
  page.waitForFunction((s) => document.querySelector('#controls [role=status]')?.textContent?.startsWith(s), start, { timeout: SHOW_MS });

/** The disaster rows once there are `atLeast` of them, or as they are after SHOW_MS. */
async function disasterRows(page, atLeast) {
  const deadline = Date.now() + SHOW_MS;
  while ((await page.locator(DISASTER_ROW).count()) < atLeast && Date.now() < deadline) await page.waitForTimeout(200);
  return page.locator(DISASTER_ROW).allInnerTexts();
}

/** Press Save; the downloaded file's path and its content. */
async function pressSave(page) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: SHOW_MS }), page.click('#controls button[data-action="save"]')]);
  const path = await download.path();
  return { path, file: JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) };
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-save');
  mkdirSync(out, { recursive: true });
  const harness = await openHarness();
  try {
    const first = await openGame(harness, SAVED);
    for (const type of STRIKES) {
      await first.click(`#observer-debug-menu button[data-disaster="${type}"]`);
      await waitForStatus(first, 'Debug: spawned');
    }
    const rows = await disasterRows(first, STRIKES.length);
    const { path, file } = await pressSave(first);
    await first.screenshot({ path: join(out, 'saved.png') });

    const second = await openGame(harness, OTHER);
    await second.setInputFiles('#observer-load-file', path);
    await waitForStatus(second, 'Load');
    const status = await second.locator('#controls [role=status]').textContent();
    const loaded = { rows: await disasterRows(second, rows.length), file: (await pressSave(second)).file };
    await second.screenshot({ path: join(out, 'loaded.png') });

    const problems = saveProblems({ rows, file }, loaded);
    if (!status.startsWith('Loaded')) problems.unshift(status);
    console.log(`check-save: ${rows.length} disaster rows saved, ${loaded.rows.length} after the load; frames in ${out}`);
    for (const row of loaded.rows) console.log(`check-save:   ${row.replace(/\s+/g, ' ')}`);
    for (const p of problems) console.error(`check-save: FAIL ${p}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log('check-save: the loaded town is the saved one');
  } finally {
    await harness.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2)).catch((err) => {
    console.error(`check-save: ${err instanceof Error ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}
