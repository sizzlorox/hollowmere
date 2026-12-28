#!/usr/bin/env node
/**
 * npm run check-pause [-- --out out/check-pause]
 *
 * Runs the real game in headless Chromium at several speeds to dates it is
 * asked to pause on (window.Hollowmere.pauseAt), and looks at the page the
 * moment it says it shows them.
 *
 * Exits 0 when each time the sim stands on the very tick, the HUD prints that
 * minute, the inspector shows its villager as of then, the speed bar says
 * paused, no villager is still walking on screen, and the town stays put; 1
 * otherwise.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tickOfDate } from '../src/ui/calendar.ts';
import { openHarness } from './screenshot.mjs';
import { isMain } from './is-main.mjs';

/** The stops, in game order. Seed 42 opens on the first: it must stay there. */
const STOPS = [
  { speed: 100, day: 1, clock: '07:00' },
  { speed: 100, day: 1, clock: '16:31' },
  { speed: 3, day: 1, clock: '16:38' },
  { speed: 30, day: 2, clock: '00:00' },
  { speed: 10, day: 2, clock: '07:03' },
];
const TIMEOUT_MS = 120_000;
/** Real time a paused town is watched: 600 ticks at 100x, and past the page's
 *  own refresh of its panels (every second). */
const HOLD_MS = 1500;

export const tickOf = ({ day, clock }) => tickOfDate(`D${day} ${clock}`);

/** What is wrong with the page `seen` when it said it shows `stop`, and with
 *  the tick it was at a while `later`. Empty when nothing is. */
export function pauseProblems(stop, seen, later) {
  const at = `day ${stop.day} ${stop.clock} at ${stop.speed}x`;
  const problems = [];
  if (seen.tick !== tickOf(stop)) problems.push(`${at}: the sim is at tick ${seen.tick}, not ${tickOf(stop)}`);
  if (!seen.hud.includes(`day ${stop.day} `) || !seen.hud.includes(stop.clock))
    problems.push(`${at}: the HUD says "${seen.hud.split('\n')[0]}"`);
  if (seen.pressed !== '0') problems.push(`${at}: the speed bar shows ${seen.pressed}x`);
  if (seen.walked > 0) problems.push(`${at}: villagers walk ${seen.walked.toFixed(2)} tiles on after the pause`);
  if (seen.inspector !== seen.inspectorLater)
    problems.push(`${at}: the inspector said "${seen.inspector}", then "${seen.inspectorLater}"`);
  if (later !== seen.tick) problems.push(`${at}: the town ran on to tick ${later}`);
  return problems;
}

async function main() {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : 'out/check-pause';
  mkdirSync(out, { recursive: true });
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(TIMEOUT_MS);
    const problems = [];
    page.on('pageerror', (err) => problems.push(err.message));
    await page.goto(`${harness.base}?seed=42&speed=0&select=villager:4`);
    await page.waitForFunction(() => window.Hollowmere?.status?.().ready);
    for (const stop of STOPS) {
      const seen = await page.evaluate(
        async ([tick, speed]) => {
          const shown = window.Hollowmere.pauseAt(tick);
          document.querySelector(`button[data-speed="${speed}"]`).click();
          const at = await shown;
          window.Hollowmere.motionReset();
          return {
            tick: at,
            hud: document.getElementById('hud').textContent,
            inspector: document.getElementById('inspector').textContent,
            pressed: document.querySelector('[data-speed][aria-pressed=true]')?.getAttribute('data-speed'),
          };
        },
        [tickOf(stop), stop.speed],
      );
      writeFileSync(join(out, `${tickOf(stop)}-${stop.speed}x.png`), await page.screenshot({ timeout: TIMEOUT_MS }));
      await page.waitForTimeout(HOLD_MS);
      const { later, ...held } = await page.evaluate(() => ({
        later: window.Hollowmere.status().tickCount,
        walked: window.Hollowmere.motion().walked,
        inspectorLater: document.getElementById('inspector').textContent,
      }));
      console.log(`check-pause: ${stop.speed}x to tick ${tickOf(stop)}: ${seen.hud.split('\n')[0]}`);
      problems.push(...pauseProblems(stop, { ...seen, ...held }, later));
    }
    for (const p of problems) console.error(`check-pause: FAIL ${p}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log(`check-pause: ok, the game paused on the minute ${STOPS.length} times and showed it`);
  } finally {
    await harness.close();
  }
}

if (isMain(import.meta.url)) {
  await main().catch((err) => {
    console.error(`check-pause: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
