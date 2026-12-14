#!/usr/bin/env node
/**
 * npm run check-framing [-- --timeout 240]
 *
 * Opens the running game in headless Chromium at 1280x800 and checks the
 * opening view frames the town: every villager and building sprite is drawn
 * (none culled off screen), inside the canvas, and under no HUD strip or
 * observer panel. Then checks the panels fold and unfold: the C key opens
 * and folds the chronicle, a click on the Statistics title opens and folds
 * the statistics panel. Saves out/framing-<state>.png for each step.
 *
 * Exits 0 when all of that holds, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };

export const STATES = [
  { name: 'founding', query: { seed: '42', day: '0', hour: '10' }, day: 0 },
  { name: 'y2-town', query: { seed: '42', day: '495', hour: '10' }, day: 495 },
];

/** A folded panel is its title bar; an open one is taller than this. */
const FOLDED_MAX_HEIGHT = 40;

/** Why the town is not framed: sprites culled, off the canvas or under a
 *  panel. `town` is window.Hollowmere.drawnRects(); `boxes` the
 *  measureLayout() boxes. Empty when every sprite is in the clear. */
export function framingProblems(view, boxes, town) {
  const problems = [];
  if (town.total === 0) problems.push('no villagers or buildings in the world');
  if (town.rects.length < town.total) problems.push(`${town.total - town.rects.length} of ${town.total} off screen (culled)`);
  for (const r of town.rects) {
    if (r.left < 0 || r.top < 0 || r.right > view.width || r.bottom > view.height) {
      problems.push(`${r.key} cut by the canvas edge at (${Math.round(r.left)},${Math.round(r.top)})`);
      continue;
    }
    const under = boxes.find((b) => b.rect.left < r.right && b.rect.right > r.left && b.rect.top < r.bottom && b.rect.bottom > r.top);
    if (under) problems.push(`${r.key} under #${under.id} at (${Math.round(r.left)},${Math.round(r.top)})`);
  }
  return problems;
}

/** Page boxes, the drawn town and which panels are folded. */
async function measure(page) {
  return page.evaluate(async () => {
    const { measureLayout } = await import('/src/ui/layout.ts');
    const height = (id) => document.getElementById(id)?.getBoundingClientRect().height ?? 0;
    return {
      boxes: measureLayout(document),
      town: window.Hollowmere.drawnRects(['villager', 'building']),
      collapsed: document.body.dataset.collapsed ?? '',
      heights: { chronicle: height('chronicle'), statistics: height('statistics') },
    };
  });
}

async function openState(harness, state, timeout) {
  const page = await harness.browser.newPage({ viewport: VIEWPORT });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${harness.base}?${new URLSearchParams(state.query)}`, { timeout: timeout * 1000 });
  await page.waitForFunction(
    (day) => {
      const s = window.Hollowmere?.status?.();
      return s && (s.errors.length > 0 || (s.ready && s.day >= day));
    },
    state.day,
    { timeout: timeout * 1000, polling: 250 },
  );
  // Let the art load and a few frames of the live world draw.
  await page.waitForTimeout(2500);
  return { page, errors };
}

/** Press `act`, then require `panel` open (open=true) or folded. */
async function expectPanel(page, label, panel, open, act) {
  await act();
  await page.waitForTimeout(400);
  const m = await measure(page);
  const h = m.heights[panel];
  const isOpen = h > FOLDED_MAX_HEIGHT && !m.collapsed.split(' ').includes(panel);
  console.log(`check-framing: ${isOpen === open ? 'ok  ' : 'FAIL'} ${label}: #${panel} ${Math.round(h)} px tall, folded: [${m.collapsed}]`);
  await page.screenshot({ path: `out/framing-${label}.png` });
  return isOpen === open ? 0 : 1;
}

async function main() {
  const timeout = Number(process.argv[process.argv.indexOf('--timeout') + 1]) || 240;
  mkdirSync('out', { recursive: true });
  const harness = await openHarness();
  let failures = 0;
  try {
    for (const state of STATES) {
      const { page, errors } = await openState(harness, state, timeout);
      try {
        const m = await measure(page);
        await page.screenshot({ path: `out/framing-${state.name}.png` });
        const problems = [...errors, ...framingProblems(VIEWPORT, m.boxes, m.town)];
        const villagers = m.town.rects.filter((r) => r.kind === 'villager').length;
        const buildings = m.town.rects.length - villagers;
        if (problems.length === 0) {
          console.log(`check-framing: ok   ${state.name}: ${villagers} villagers, ${buildings} buildings all in the clear map; folded: [${m.collapsed}]`);
        }
        for (const p of problems) console.log(`check-framing: FAIL ${state.name}: ${p}`);
        failures += problems.length;
        if (state.name !== 'y2-town') continue;
        failures += await expectPanel(page, 'chronicle-open', 'chronicle', true, () => page.keyboard.press('c'));
        failures += await expectPanel(page, 'chronicle-folded', 'chronicle', false, () => page.keyboard.press('c'));
        failures += await expectPanel(page, 'statistics-open', 'statistics', true, () => page.click('#statistics h2'));
        failures += await expectPanel(page, 'statistics-folded', 'statistics', false, () => page.click('#statistics h2'));
      } finally {
        await page.close();
      }
    }
  } finally {
    await harness.close();
  }
  if (failures > 0) {
    console.error(`check-framing: ${failures} problem(s)`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((err) => {
    console.error(`check-framing: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
