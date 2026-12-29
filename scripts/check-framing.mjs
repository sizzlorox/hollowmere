#!/usr/bin/env node
/**
 * npm run check-framing [-- --timeout 240]
 *
 * Opens the running game in headless Chromium at 1280x800 and checks the
 * opening view frames the town: every villager and building sprite is drawn
 * (none culled off screen), inside the canvas, and under no HUD strip or
 * observer panel. Then checks the panels fold and unfold: the C key opens
 * and folds the chronicle, a click on the Statistics title opens and folds
 * the statistics panel. Then runs live sessions (LIVE_STATES): the bare URL's
 * first frame and the settlers' day-2 morning at 3x must each draw one
 * villager sprite per person the HUD counts, all in the clear map. Saves
 * out/framing-<state>.png for each step.
 *
 * Exits 0 when all of that holds, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { settled } from './play.mjs';
import { openHarness, timeoutSeconds } from './screenshot.mjs';
import { runAsScript } from './is-main.mjs';

const VIEWPORT = { width: 1280, height: 800 };

export const STATES = [
  { name: 'founding', query: { seed: '42', day: '0', hour: '10' }, day: 0 },
  { name: 'day1', query: { seed: '42', day: '1', hour: '10' }, day: 1 },
  { name: 'y2-town', query: { seed: '42', day: '495', hour: '10' }, day: 495 },
  // The quarry, 24 tiles east of the houses, stands from here on: the town is
  // too wide for zoom 1.
  { name: 'y2-quarry', query: { seed: '42', day: '640', hour: '10' }, day: 640 },
  { name: 'y3-town', query: { seed: '42', day: '1010', hour: '10' }, day: 1010 },
];

/** A folded panel is its title bar; an open one is taller than this. */
const FOLDED_MAX_HEIGHT = 40;

/** Why the town is not framed: sprites culled, off the canvas or under a
 *  panel. `town` is window.Hollowmere.drawnRects(); `boxes` the
 *  measureLayout() boxes. Empty when every sprite is in the clear. */
export function framingProblems(view, boxes, town) {
  const problems = [];
  if (town.total === 0) problems.push('no villagers or buildings in the world');
  if (town.rects.length < town.total)
    problems.push(`${town.total - town.rects.length} of ${town.total} off screen (culled)`);
  for (const r of town.rects) {
    if (r.left < 0 || r.top < 0 || r.right > view.width || r.bottom > view.height) {
      problems.push(`${r.key} cut by the canvas edge at (${Math.round(r.left)},${Math.round(r.top)})`);
      continue;
    }
    const under = boxes.find(
      (b) => b.rect.left < r.right && b.rect.right > r.left && b.rect.top < r.bottom && b.rect.bottom > r.top,
    );
    if (under) problems.push(`${r.key} under #${under.id} at (${Math.round(r.left)},${Math.round(r.top)})`);
  }
  return problems;
}

/** Live sessions: the game left running, as a player opens it. `opening` is
 *  the bare URL (Y1 M1 day 1, 1x), judged on its first ready frame. The day-2
 *  morning is when the settlers walk out to their chores (the frame that once
 *  showed 6 of 8): judged every SAMPLE_MS for `samples` frames at 3x. In each
 *  frame every villager sprite must be drawn in the clear, one per person the
 *  HUD counts. */
export const LIVE_STATES = [
  // The bare URL opens on day 1 in the morning (src/sim/clock.ts
  // OPENING_HOUR), with the settlers up and out, not at night.
  { name: 'opening', query: {}, day: 0, samples: 1, daylight: [7, 18] },
  { name: 'day2-morning', query: { seed: '42', day: '1', hour: '7', speed: '3' }, day: 1, samples: 10 },
];
const SAMPLE_MS = 2000;

/** Why the frame does not show one villager sprite per person the HUD
 *  counts. `hud` is the HUD text ("... 8 people ..."), `town` as in
 *  framingProblems. Empty when the counts match. */
export function populationProblems(hud, town) {
  const people = Number(/(\d+) people/.exec(hud)?.[1] ?? 0);
  if (people === 0) return ['HUD shows no population'];
  const drawn = town.rects.filter((r) => r.kind === 'villager').length;
  return drawn === people ? [] : [`${drawn} villager sprites drawn for ${people} people`];
}

/** Why the HUD's game time is not daylight: its HH:MM must fall in
 *  [from, to) hours. Empty when it does. */
export function daylightProblems(hud, [from, to]) {
  const m = /\b(\d{2}):(\d{2})\b/.exec(hud);
  if (!m) return ['HUD shows no time'];
  const hour = Number(m[1]) + Number(m[2]) / 60;
  if (hour >= from && hour < to) return [];
  const hh = (h) => `${String(h).padStart(2, '0')}:00`;
  return [`HUD time ${m[1]}:${m[2]} is outside daylight ${hh(from)}-${hh(to)}`];
}

/** Page boxes, the drawn town, the HUD text and which panels are folded. */
async function measure(page) {
  return page.evaluate(async () => {
    const { measureLayout } = await import('/src/ui/layout.ts');
    const height = (id) => document.getElementById(id)?.getBoundingClientRect().height ?? 0;
    return {
      boxes: measureLayout(document),
      town: window.Hollowmere.drawnRects(['villager', 'building']),
      hud: document.getElementById('hud')?.textContent ?? '',
      clock: window.Hollowmere.status(),
      collapsed: document.body.dataset.collapsed ?? '',
      heights: { chronicle: height('chronicle'), statistics: height('statistics') },
    };
  });
}

/** Check a running session frame by frame, the first as a player first sees
 *  it; returns its problems. */
async function checkLive(harness, state, timeout) {
  const { page, errors } = await openState(harness, state, timeout);
  const found = [];
  try {
    for (let i = 0; i < state.samples; i++) {
      if (i > 0) await page.waitForTimeout(SAMPLE_MS);
      const m = await measure(page);
      if (i === 0) await page.screenshot({ path: `out/framing-${state.name}.png` });
      const problems = [
        ...populationProblems(m.hud, m.town),
        ...framingProblems(VIEWPORT, m.boxes, m.town),
        ...(state.daylight ? daylightProblems(m.hud, state.daylight) : []),
      ];
      const villagers = m.town.rects.filter((r) => r.kind === 'villager').length;
      const at = `${state.name} tick ${m.clock.tickCount}`;
      if (problems.length === 0)
        console.log(
          `check-framing: ok   ${at}: ${villagers} villager sprites for ${/(\d+) people/.exec(m.hud)?.[1]} people, all in the clear map`,
        );
      if (problems.length > 0) await page.screenshot({ path: `out/framing-${state.name}-fail-${i}.png` });
      found.push(...problems.map((p) => `${at}: ${p}`));
    }
  } finally {
    await page.close();
  }
  return [...errors.map((e) => `${state.name}: ${e}`), ...found];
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
  return { page, errors };
}

/** Press `act`, then require `panel` open (open=true) or folded; its problems. */
async function expectPanel(page, label, panel, open, act) {
  await act();
  await settled(page);
  const m = await measure(page);
  const h = m.heights[panel];
  const isOpen = h > FOLDED_MAX_HEIGHT && !m.collapsed.split(' ').includes(panel);
  const seen = `${label}: #${panel} ${Math.round(h)} px tall, folded: [${m.collapsed}]`;
  await page.screenshot({ path: `out/framing-${label}.png` });
  if (isOpen !== open) return [seen];
  console.log(`check-framing: ok   ${seen}`);
  return [];
}

export async function run(argv, open = openHarness) {
  const at = argv.indexOf('--timeout');
  const timeout = at >= 0 ? timeoutSeconds(argv[at + 1]) : 240;
  mkdirSync('out', { recursive: true });
  const harness = await open();
  const found = [];
  try {
    for (const state of STATES) {
      const { page, errors } = await openState(harness, state, timeout);
      try {
        await settled(page);
        const m = await measure(page);
        await page.screenshot({ path: `out/framing-${state.name}.png` });
        const problems = [...errors, ...framingProblems(VIEWPORT, m.boxes, m.town)];
        const villagers = m.town.rects.filter((r) => r.kind === 'villager').length;
        const buildings = m.town.rects.length - villagers;
        if (problems.length === 0) {
          console.log(
            `check-framing: ok   ${state.name}: ${villagers} villagers, ${buildings} buildings all in the clear map; folded: [${m.collapsed}]`,
          );
        }
        found.push(...problems.map((p) => `${state.name}: ${p}`));
        if (state.name !== 'y2-town') continue;
        const pressC = () => page.keyboard.press('c');
        const clickTitle = () => page.click('#statistics h2');
        found.push(...(await expectPanel(page, 'chronicle-open', 'chronicle', true, pressC)));
        found.push(...(await expectPanel(page, 'chronicle-folded', 'chronicle', false, pressC)));
        found.push(...(await expectPanel(page, 'statistics-open', 'statistics', true, clickTitle)));
        found.push(...(await expectPanel(page, 'statistics-folded', 'statistics', false, clickTitle)));
      } finally {
        await page.close();
      }
    }
    for (const state of LIVE_STATES) found.push(...(await checkLive(harness, state, timeout)));
  } finally {
    await harness.close();
  }
  if (found.length > 0) throw new Error(found.join('\n  '));
}

await runAsScript(import.meta.url, run);
