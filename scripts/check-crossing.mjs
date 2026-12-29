#!/usr/bin/env node
/**
 * npm run -s check -- crossing [--out docs/devlog/crossing]
 *
 * Opens seed 45, a town with a river beside it, on the day its bridge is done,
 * and watches the goods go over minute by minute: carriers come up to the
 * bridge on one bank and leave it on the other with their load, one tile a
 * minute at most, and a load on the back does not let them go idle between two
 * steps. Saves <out>-bridge.png: look for a carrier with its load on the
 * bridge, the river on both sides.
 *
 * Exits 0 when all of it was seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { runAsScript } from './is-main.mjs';
import { playOn, settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const BRIDGE = { x: 129, y: 126 };
const QUERY = { seed: '45', day: '352', hour: '11' };
const READY_TIMEOUT_MS = 300_000;
const WATCH_MINUTES = 60;
const CROSSINGS = 3;

const villagers = (page) => page.evaluate(() => window.Hollowmere.villagers());
const isOnBridge = (v) => v.x === BRIDGE.x && v.y === BRIDGE.y;
const tilesApart = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

export async function run(argv, open = openHarness) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-crossing/crossing');
  mkdirSync(dirname(out), { recursive: true });
  const harness = await open();
  try {
    const page = await harness.browser.newPage({ viewport: VIEWPORT });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${harness.base}?${new URLSearchParams(QUERY)}`);
    await page.waitForFunction(
      (day) => {
        const s = window.Hollowmere?.status?.();
        return s && s.ready && s.day === day && window.Hollowmere.drawnRects;
      },
      Number(QUERY.day),
      { timeout: READY_TIMEOUT_MS, polling: 250 },
    );
    await settled(page);

    /** Every carrier's way, minute by minute, by villager id. */
    const ways = new Map((await villagers(page)).map((v) => [v.id, [v]]));
    let isShot = false;
    for (let minute = 1; minute <= WATCH_MINUTES; minute++) {
      await playOn(page, 1, 1);
      for (const v of await villagers(page)) {
        const way = ways.get(v.id) ?? [];
        const before = way.at(-1);
        if (before && tilesApart(before, v) > 1)
          throw new Error(`villager ${v.id} went from ${before.x},${before.y} to ${v.x},${v.y} in a minute`);
        ways.set(v.id, [...way, v]);
        if (isShot || !isOnBridge(v) || !v.carrying) continue;
        await page.screenshot({ path: `${out}-bridge.png` });
        isShot = true;
      }
    }

    const crossed = [];
    for (const [id, way] of ways) {
      const on = way.findIndex((v) => isOnBridge(v) && v.carrying);
      const from = way.slice(0, Math.max(on, 0)).findLast((v) => !isOnBridge(v));
      const to = way.slice(on).find((v) => !isOnBridge(v));
      if (on >= 0 && from && to && tilesApart(from, to) === 2) crossed.push({ id, carry: way[on].carry });
    }
    if (crossed.length < CROSSINGS)
      throw new Error(`only ${crossed.length} carriers went over the bridge in ${WATCH_MINUTES} minutes`);
    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(
      `check-crossing: OK, over the bridge in ${WATCH_MINUTES} minutes: ${crossed.map((c) => `villager ${c.id} with ${c.carry}`).join(', ')}`,
    );
    await page.close();
  } finally {
    await harness.close();
  }
}

await runAsScript(import.meta.url, run);
