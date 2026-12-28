#!/usr/bin/env node
/**
 * npm run check-panels [-- --out docs/devlog/35-panels-live] [--seasons spring,winter] [--timeout 240]
 *
 * A live four-season session of the observer panels. For seed 42 at midday in
 * the middle of each season of year 2 it opens the game in headless Chromium
 * (villager 3 selected, so the inspector has content), then, as a person
 * would, presses O, C and S to unfold the Overlays, Chronicle and Statistics
 * panels and:
 *   - clicks each of the eight overlay buttons in turn and waits for the
 *     overlay layer to report tinted tiles (canvas data-overlays-drawn);
 *   - clicks the newest chronicle row that has a place (data-jump) and waits
 *     for the canvas to mark that subject (data-selection-marker);
 *   - reads every statistics chart (SVG marks, "no data yet");
 *   - measures the HUD and panel boxes for overlaps (src/ui/layout.ts);
 *   - collects every console error, warning and page error;
 *   - checks that normal mode has no debug menu.
 * Then on a ?debug=1 page it clicks every debug-menu disaster with the
 * chronicle on its disasters filter: each spawn must be confirmed in the
 * control bar and listed in the chronicle (debug-menu-chronicle.png).
 * scripts/panel-check.js gives the verdict. Frames land in --out: per season
 * the panels open (<season>-panels.png) and after the chronicle jump
 * (<season>-chronicle-jump.png); for the first season, each overlay
 * (<season>-overlay-<id>.png).
 *
 * Exits 0 when every season passes, 1 otherwise.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { filledShare, openHarness } from './screenshot.mjs';
import { debugMenuProblems, isConsoleProblem, panelCheckProblems } from './panel-check.js';
import { isMain } from './is-main.mjs';

const calendar = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar;
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const SEED = 42;
const SELECT = 'villager:3';
/** How long the page may take to show a requested overlay or chart. */
const SHOW_MS = 30_000;

function parseArgs(argv) {
  const args = { out: 'docs/devlog/35-panels-live', seasons: SEASONS, timeout: 240 };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--out') args.out = value;
    else if (flag === '--seasons') args.seasons = value.split(',');
    else if (flag === '--timeout') args.timeout = Number(value);
    else throw new Error(`unknown flag ${flag}; flags: --out <dir> --seasons <list> --timeout <s>`);
  }
  const bad = args.seasons.filter((s) => !SEASONS.includes(s));
  if (bad.length > 0) throw new Error(`unknown season ${bad.join(', ')}`);
  return args;
}

/** Middle day of a season in year 2 (year index 1). */
function midDay(season) {
  const perYear = calendar.daysPerMonth * calendar.monthsPerYear;
  const perSeason = perYear / SEASONS.length;
  return perYear + SEASONS.indexOf(season) * perSeason + Math.floor(perSeason / 2);
}

const canvasData = (page, key) => page.evaluate((k) => document.querySelector('#app canvas')?.dataset[k] ?? null, key);

/** Wait until the canvas data attribute satisfies `test`; its last value. */
async function waitCanvasData(page, key, test) {
  const deadline = Date.now() + SHOW_MS;
  let value = null;
  for (;;) {
    value = await canvasData(page, key);
    if (test(value) || Date.now() > deadline) return value;
    await page.waitForTimeout(200);
  }
}

/** Parse data-overlays-drawn ("fertility:812 disease:3") into counts. */
function drawnCounts(value) {
  return Object.fromEntries(
    (value ?? '')
      .split(' ')
      .filter(Boolean)
      .map((p) => [p.split(':')[0], Number(p.split(':')[1])]),
  );
}

async function shot(page, out, name, saved) {
  const file = join(out, `${name}.png`);
  writeFileSync(resolve(file), await page.screenshot());
  saved.push(file);
}

async function checkSeason(harness, season, args, saved) {
  const day = midDay(season);
  const query = new URLSearchParams({ seed: String(SEED), day: String(day), hour: '12', select: SELECT });
  const page = await harness.browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(`pageerror ${err.message}`));
  page.on('console', (msg) => {
    if (isConsoleProblem(msg.type(), msg.text())) consoleErrors.push(`${msg.type()} ${msg.text()}`);
  });
  try {
    await page.goto(`${harness.base}?${query}`, { timeout: args.timeout * 1000 });
    await page.waitForFunction(
      (d) => {
        const s = window.Hollowmere?.status?.();
        return s && (s.errors.length > 0 || (s.ready && s.day >= d));
      },
      day,
      { timeout: args.timeout * 1000, polling: 250 },
    );
    const label = `${season} (day ${day})`;
    console.log(`check-panels: ${label} live`);

    // Unfold the three folded panels by their keys, as a person would.
    for (const key of ['o', 'c', 's']) await page.keyboard.press(key);
    const folded = await page.evaluate(() => {
      const collapsed = (document.body.dataset.collapsed ?? '').split(' ');
      return Object.fromEntries(
        ['overlays', 'chronicle', 'statistics', 'inspector'].map((id) => [id, collapsed.includes(id)]),
      );
    });

    // Statistics: wait for the worker's history to fill the charts.
    await page
      .waitForFunction(() => document.querySelectorAll('#statistics .observer-chart-panel').length >= 8, null, {
        timeout: SHOW_MS,
      })
      .catch(() => {});
    await page.waitForTimeout(1500);

    // Overlays: each on alone, until the layer reports what it tinted.
    const overlayButtons = await page.$$eval('#overlays button[data-overlay]', (bs) =>
      bs.map((b) => b.dataset.overlay),
    );
    const overlaysDrawn = {};
    for (const id of overlayButtons) {
      await page.click(`#overlays button[data-overlay="${id}"]`);
      const value = await waitCanvasData(page, 'overlaysDrawn', (v) => drawnCounts(v)[id] > 0);
      const counts = drawnCounts(value);
      if (id in counts) overlaysDrawn[id] = counts[id];
      console.log(`check-panels: ${label} overlay ${id}: ${counts[id] ?? 'not drawn'} tiles`);
      if (season === args.seasons[0]) await shot(page, args.out, `${season}-overlay-${id}`, saved);
      await page.click(`#overlays button[data-overlay="${id}"]`);
      await waitCanvasData(page, 'overlaysDrawn', (v) => !(id in drawnCounts(v)));
    }

    const charts = await page.$$eval('#statistics .observer-chart-panel', (els) =>
      els.map((el) => ({
        id: el.id.replace(/^observer-chart-/, ''),
        marks: el.querySelectorAll('svg path, svg rect, svg polyline, svg circle, .observer-chart-stat-value').length,
        noData: !!el.querySelector('.observer-no-data'),
        value: el.querySelector('.observer-chart-title > span')?.textContent?.trim() ?? '',
      })),
    );
    const overlaps = await page.evaluate(async () => {
      const { measureLayout, findOverlaps } = await import('/src/ui/layout.ts');
      return findOverlaps(measureLayout(document));
    });
    const canvasShare = filledShare(await page.locator('#app canvas').first().screenshot());
    await shot(page, args.out, `${season}-panels`, saved);

    // Chronicle: click the newest row with a place that is not already
    // selected (so the marker has to move); the canvas must mark it.
    const entries = await page.locator('#chronicle .chronicle-entry').count();
    let jump = null;
    const already = (await canvasData(page, 'selectionMarker')) ?? '';
    const row = page.locator(`#chronicle .chronicle-entry[data-jump]:not([data-jump="${already}"])`).first();
    if ((await row.count()) > 0) {
      const expected = await row.getAttribute('data-jump');
      const entry = (await row.locator('.chronicle-decision').innerText()).trim();
      await row.locator('.chronicle-decision').click();
      const marker = await waitCanvasData(page, 'selectionMarker', (v) => v === expected);
      jump = { entry, expected, marker };
      console.log(`check-panels: ${label} chronicle click "${entry}" -> marker ${marker ?? 'none'} (want ${expected})`);
      await page.waitForTimeout(800); // the camera glides to the subject
      await shot(page, args.out, `${season}-chronicle-jump`, saved);
    }

    // No god powers in normal mode: this page has no ?debug=1.
    const normalModeMenu = (await page.locator('#observer-debug-menu').count()) > 0;

    return {
      label,
      consoleErrors,
      canvasShare,
      folded,
      overlayButtons,
      overlaysDrawn,
      chronicle: { entries, jump },
      charts,
      overlaps,
      normalModeMenu,
    };
  } finally {
    await page.close();
  }
}

/** The debug disaster menu (?debug=1): click each disaster button as a person
 *  would, with the chronicle unfolded on its disasters filter; each spawn must
 *  be confirmed in the control bar and add a chronicle row. */
async function checkDebugMenu(harness, args, saved) {
  const page = await harness.browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(`${harness.base}?seed=${SEED}&debug=1`, { timeout: args.timeout * 1000 });
    await page.waitForFunction(() => window.Hollowmere?.status?.()?.ready, null, {
      timeout: args.timeout * 1000,
      polling: 250,
    });
    await page.keyboard.press('c');
    await page.click('#chronicle [data-chronicle-filter="disasters"]');
    const rows = () => page.locator('#chronicle .chronicle-entry[data-category="disasters"]').count();
    const buttons = await page.$$eval('#observer-debug-menu button[data-disaster]', (bs) =>
      bs.map((b) => b.dataset.disaster),
    );
    const spawns = [];
    for (const type of buttons) {
      const before = await rows();
      await page.click(`#observer-debug-menu button[data-disaster="${type}"]`);
      const status =
        (await page
          .locator('#controls [role=status]')
          .textContent()
          .catch(() => '')) ?? '';
      const deadline = Date.now() + SHOW_MS;
      let after = before;
      while (after <= before && Date.now() < deadline) {
        await page.waitForTimeout(200);
        after = await rows();
      }
      spawns.push({ type, status: status.trim(), chronicled: after > before });
      console.log(`check-panels: debug ${type}: "${status.trim()}", disaster rows ${before} -> ${after}`);
    }
    await shot(page, args.out, 'debug-menu-chronicle', saved);
    return { buttons, spawns };
  } finally {
    await page.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(resolve(args.out), { recursive: true });
  // The expectations come from the app's own registries.
  const harness = await openHarness();
  const saved = [];
  let problems = [];
  try {
    const page = await harness.browser.newPage();
    await page.goto(harness.base);
    const expect = await page.evaluate(async () => {
      const { OVERLAY_IDS } = await import('/src/ui/types.ts');
      const { BRIEF_CHARTS } = await import('/src/ui/statistics.ts');
      const { DEBUG_DISASTERS } = await import('/src/ui/debug-menu.ts');
      return {
        overlayIds: [...OVERLAY_IDS],
        briefCharts: [...BRIEF_CHARTS],
        disasters: DEBUG_DISASTERS.map((d) => d.type),
      };
    });
    await page.close();
    let normalModeMenu = false;
    for (const season of args.seasons) {
      const snap = await checkSeason(harness, season, args, saved);
      normalModeMenu ||= snap.normalModeMenu;
      const found = panelCheckProblems(snap, expect);
      const charts = snap.charts.map((c) => `${c.id}:${c.noData ? 'no-data' : c.marks}`).join(' ');
      console.log(
        `check-panels: ${snap.label} ${snap.chronicle.entries} chronicle rows; charts ${charts}; ${found.length} problem(s)`,
      );
      problems = problems.concat(found);
    }
    const debug = await checkDebugMenu(harness, args, saved);
    problems = problems.concat(debugMenuProblems({ normalModeMenu, ...debug }, expect));
  } finally {
    await harness.close();
  }
  console.log(`check-panels: saved ${saved.length} frames in ${args.out}`);
  for (const p of problems) console.error(`check-panels: FAIL ${p}`);
  if (problems.length > 0) process.exitCode = 1;
  else console.log('check-panels: every panel opened with content, console clean');
}

if (isMain(import.meta.url)) {
  await main().catch((err) => {
    console.error(`check-panels: ${err instanceof Error ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}
