#!/usr/bin/env node
/**
 * npm run -s check -- layout [--day 10] [--timeout 180]
 *
 * Opens the running game in headless Chromium at 1280x720 and 1920x1080, in
 * every panel state (none, inspector on a villager, chronicle, statistics,
 * overlays, the ?debug=1 disaster menu), measures the DOM bounding boxes of
 * the HUD strip and the observer panels (src/ui/layout.ts) and fails when any
 * two cover each other (docs/devlog/24-final.md bug 3).
 *
 * Exits 0 when every frame is clear, 1 on any overlap or harness failure.
 */
import { openHarness } from './screenshot.mjs';
import { isMain } from './is-main.mjs';

export const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
];

/** States marked `centreClear` are watching states (the chronicle and
 *  statistics folded): no panel may cover the canvas centre region, where
 *  follow mode keeps the selected villager and its work (layout.ts
 *  panelsOverCentre). An opened chronicle or statistics panel may. */
export const STATES = [
  { name: 'default', query: {}, centreClear: true },
  { name: 'inspector', query: { select: 'villager:3', panel: 'inspector' }, centreClear: true },
  // The app-day495-work frame: Y2 M5, Alden at the dairy, long Memories.
  { name: 'watch-y2m5', query: { day: '495', hour: '10', select: 'villager:0', speed: '3' }, centreClear: true },
  { name: 'chronicle', query: { panel: 'chronicle' } },
  { name: 'statistics', query: { panel: 'statistics' } },
  { name: 'statistics+inspector', query: { panel: 'statistics', select: 'villager:3' } },
  { name: 'overlays', query: { panel: 'overlays', debug: 'fertility' }, centreClear: true },
  { name: 'debug-menu', query: { debug: '1', select: 'villager:3' }, centreClear: true },
  { name: 'statistics+debug-menu', query: { debug: '1', panel: 'statistics', select: 'villager:3' } },
  {
    // The bar grows a status line after the page loaded (here: a rejected seed).
    name: 'statistics+status-line',
    query: { debug: '1', panel: 'statistics' },
    act: async (page) => {
      await page.click('button[data-action="world"]'); // unfold seed / New world
      await page.fill('#observer-seed', 'not a seed');
      await page.click('button[data-action="new-world"]');
      await page.waitForSelector('.control-status');
    },
  },
];

function parseArgs(argv) {
  const args = { day: 10, timeout: 180 };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!(key in args) || !/^\d+$/.test(argv[i + 1] ?? ''))
      throw new Error(`usage: check-layout [--day N] [--timeout S], got ${argv[i]}`);
    args[key] = Number(argv[i + 1]);
  }
  return args;
}

/** Overlaps in one page state, after the world is live and panels drew. */
async function checkOne(harness, viewport, state, args) {
  const query = new URLSearchParams({ seed: '42', day: String(args.day), ...state.query });
  const page = await harness.browser.newPage({ viewport });
  try {
    await page.goto(`${harness.base}?${query}`, { timeout: args.timeout * 1000 });
    await page.waitForFunction(
      (day) => {
        const s = window.Hollowmere?.status?.();
        return s && (s.errors.length > 0 || (s.ready && s.day >= day));
      },
      Number(query.get('day')),
      { timeout: args.timeout * 1000, polling: 250 },
    );
    await state.act?.(page);
    // Let the HUD text and the panels render a few frames of the live world.
    await page.waitForTimeout(1500);
    return await page.evaluate(async () => {
      const { measureLayout, findOverlaps, panelsOverCentre } = await import('/src/ui/layout.ts');
      const errors = window.Hollowmere.status().errors;
      const boxes = measureLayout(document);
      const canvas = document.querySelector('#app canvas')?.getBoundingClientRect();
      const overCentre = canvas ? panelsOverCentre(boxes, canvas.width, canvas.height) : ['(no canvas)'];
      // The World toggle folds seed / New world / Save / Load until opened.
      const worldRow = document.getElementById('observer-action-buttons')?.getBoundingClientRect();
      const worldRowShown = !!worldRow && worldRow.height > 0;
      return { errors, ids: boxes.map((b) => b.id), boxes, overlaps: findOverlaps(boxes), overCentre, worldRowShown };
    });
  } finally {
    await page.close();
  }
}

/** A phone held upright. */
const NARROW = { width: 390, height: 740 };

/** The chronicle filters that do not lie wholly on a narrow screen. */
async function cutOffFilters(harness, args) {
  const page = await harness.browser.newPage({ viewport: NARROW });
  try {
    await page.goto(`${harness.base}?seed=42&day=${args.day}&panel=chronicle`, { timeout: args.timeout * 1000 });
    await page.waitForSelector('[data-chronicle-filter]', { timeout: args.timeout * 1000 });
    return await page.$$eval('[data-chronicle-filter]', (buttons) =>
      buttons
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width === 0 || r.left < 0 || r.right > window.innerWidth;
        })
        .map((b) => b.textContent),
    );
  } finally {
    await page.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const harness = await openHarness();
  let failures = 0;
  try {
    for (const viewport of VIEWPORTS) {
      for (const state of STATES) {
        const label = `${viewport.width}x${viewport.height} ${state.name}`;
        const { errors, ids, boxes, overlaps, overCentre, worldRowShown } = await checkOne(
          harness,
          viewport,
          state,
          args,
        );
        if (state.centreClear && worldRowShown) {
          console.log(`check-layout: FAIL ${label}: the folded World row (seed, New world, Save, Load) is on screen`);
          failures += 1;
        }
        if (state.centreClear && overCentre.length > 0) {
          console.log(
            `check-layout: FAIL ${label}: ${overCentre.map((id) => `#${id}`).join(', ')} cover the canvas centre (the watched villager)`,
          );
          failures += overCentre.length;
        }
        if (errors.length > 0) throw new Error(`${label}: page rejected URL params: ${errors.join('; ')}`);
        if (!ids.includes('hud')) throw new Error(`${label}: no #hud strip on screen`);
        for (const o of overlaps) {
          const r = o.rect;
          console.log(
            `check-layout: FAIL ${label}: #${o.a} overlaps #${o.b} over ${Math.round(r.right - r.left)}x${Math.round(r.bottom - r.top)} px at (${Math.round(r.left)},${Math.round(r.top)})`,
          );
        }
        if (overlaps.length === 0) console.log(`check-layout: ok   ${label}: ${ids.join(', ')} clear`);
        if (process.env.LAYOUT_VERBOSE) for (const b of boxes) console.log(`  #${b.id} ${JSON.stringify(b.rect)}`);
        failures += overlaps.length;
      }
    }
    for (const label of await cutOffFilters(harness, args)) {
      console.log(
        `check-layout: FAIL ${NARROW.width}x${NARROW.height} chronicle: the "${label}" filter is cut off the screen`,
      );
      failures += 1;
    }
  } finally {
    await harness.close();
  }
  if (failures > 0) {
    console.error(`check-layout: ${failures} overlap(s)`);
    process.exitCode = 1;
  }
}

if (isMain(import.meta.url)) {
  await main().catch((err) => {
    console.error(`check-layout: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
