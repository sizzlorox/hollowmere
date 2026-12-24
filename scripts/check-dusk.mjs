#!/usr/bin/env node
/**
 * npm run check-dusk [-- --out out/check-dusk]
 *
 * Opens the running game in headless Chromium on an autumn afternoon and
 * watches it past dusk: a frame while the town works, one as people knock off,
 * one when it is dark. The gate frames that started this showed Year 1 M7 at
 * 20:10 fully dark with villagers still on 'Goal: work'.
 *
 * Exits 0 when people worked by daylight and by dark nobody does and most of
 * those who were out of doors have gone in; 1 otherwise.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openHarness } from './screenshot.mjs';

/** Seed 42, Year 1 M7 day 6: the sun sets at about 17:45. */
const START = { seed: '42', day: '185', hour: '16', select: 'villager:2', speed: '0' };
const MINUTES_PER_DAY = 1440;
/** Frames, by game minute of the day. */
const FRAMES = [
  { name: 'working', from: 16 * 60 + 30 },
  { name: 'knocking-off', from: 18 * 60 },
  { name: 'dark', from: 19 * 60 + 15 },
];
/** Share of the villagers seen by day that may still be out after dark. */
const OUT_AT_NIGHT = 0.5;
const TIMEOUT_MS = 240_000;

/** What one frame shows: how many villagers are drawn, and how many at work. */
export function readFrame(name, minute, villagers) {
  const drawn = villagers.filter((v) => v.drawn);
  return { name, minute, drawn: drawn.length, working: drawn.filter((v) => v.action === 'work at job').length };
}

/** Why the frames do not show a town going home at dusk. Empty when they do. */
export function duskProblems(frames) {
  const day = frames.find((f) => f.name === 'working');
  const dark = frames.find((f) => f.name === 'dark');
  if (!day || !dark) return ['the daylight frame or the dark one is missing'];
  const problems = [];
  if (day.working === 0) problems.push('nobody works in the daylight frame');
  if (dark.working > 0) problems.push(`${dark.working} villagers still work after dark`);
  if (dark.drawn > day.drawn * OUT_AT_NIGHT) problems.push(`${dark.drawn} villagers are out of doors after dark, ${day.drawn} were by day`);
  return problems;
}

const setSpeed = (page, speed) => page.click(`button[data-speed="${speed}"]`);

/** Let the game run to `minute` of the day, pause, and read what it shows. */
async function frameAt(page, { name, from }) {
  await setSpeed(page, 3);
  await page.waitForFunction(
    ([minute, perDay]) => window.Hollowmere.status().tickCount % perDay >= minute,
    [from, MINUTES_PER_DAY],
    { timeout: TIMEOUT_MS, polling: 100 },
  );
  await setSpeed(page, 0);
  await page.waitForTimeout(800); // the last packets land and the frame draws
  const shown = await page.evaluate(() => ({ tick: window.Hollowmere.status().tickCount, villagers: window.Hollowmere.villagers() }));
  return readFrame(name, shown.tick % MINUTES_PER_DAY, shown.villagers);
}

async function main() {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : 'out/check-dusk';
  mkdirSync(out, { recursive: true });
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(START)}`, { timeout: TIMEOUT_MS });
    await page.waitForFunction((day) => window.Hollowmere?.status?.().ready && window.Hollowmere.status().day >= day, Number(START.day), { timeout: TIMEOUT_MS, polling: 250 });
    const frames = [];
    for (const wanted of FRAMES) {
      const frame = await frameAt(page, wanted);
      writeFileSync(join(out, `${wanted.name}.png`), await page.screenshot());
      console.log(`check-dusk: ${JSON.stringify(frame)}`);
      frames.push(frame);
    }
    const problems = [...errors, ...duskProblems(frames)];
    for (const p of problems) console.error(`check-dusk: FAIL ${p}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log('check-dusk: ok, the town went home at dusk');
  } finally {
    await harness.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((err) => {
    console.error(`check-dusk: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
