#!/usr/bin/env node
/**
 * npm run -s check -- children [--out docs/devlog/children]
 *
 * Opens seed 42 at noon of day 495 and looks for the children the HUD counts:
 * all of them are drawn on the map and move as the clock runs. It clicks one on
 * the map and follows it, follows the newest birth in the chronicle to its
 * child, and plays on to midnight, when none is out. Saves <out>-noon.png, <out>-later.png and <out>-followed.png.
 *
 * Exits 0 when all of it is seen, 1 otherwise.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { runAsScript } from './is-main.mjs';
import { playOn, playTo, settled } from './play.mjs';
import { openHarness } from './screenshot.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const QUERY = { seed: '42', day: '495', hour: '12' };
const READY_TIMEOUT_MS = 180_000;
const SHOW_MS = 30_000;
const MINUTES_PER_DAY = 1440;

const children = (page) => page.evaluate(() => window.Hollowmere.villagers().filter((v) => v.child));

/** The sprites of the villagers on screen, by villager id. */
const sprites = async (page) => {
  const { rects } = await page.evaluate(() => window.Hollowmere.drawnRects(['villager']));
  return new Map(rects.map((r) => [Number(r.key.split(':')[2]), r]));
};

const height = (r) => r.bottom - r.top;

/** Click children on the map until one is selected; its id. A grown-up or a
 *  house in front of one takes the click. */
async function clickChild(page) {
  const ids = (await children(page)).map((c) => c.id);
  for (const id of ids) {
    const r = (await sprites(page)).get(id);
    if (!r) continue;
    // Low in the frame: the child fills only the lower part of its sprite.
    await page.mouse.click((r.left + r.right) / 2, r.top + height(r) * 0.7);
    await settled(page);
    const followed = await page.evaluate(() => document.querySelector('canvas[data-follow]')?.dataset.follow);
    const picked = Number(/^villager:(\d+)$/.exec(followed ?? '')?.[1] ?? NaN);
    if (ids.includes(picked)) return picked;
  }
  throw new Error('no click on a child selected one');
}

export async function run(argv, open = openHarness) {
  const at = argv.indexOf('--out');
  const out = resolve(at >= 0 ? argv[at + 1] : 'out/check-children/children');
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

    const counted = Number(/(\d+) child/.exec(await page.locator('#hud').innerText())?.[1] ?? 0);
    const noon = await children(page);
    if (counted === 0 || noon.length !== counted)
      throw new Error(`the HUD counts ${counted} children, ${noon.length} are on the map`);
    const hidden = noon.filter((c) => !c.drawn);
    if (hidden.length > 0) throw new Error(`${hidden.length} children are not drawn at noon`);
    const shown = await sprites(page);
    const kids = noon.filter((c) => shown.has(c.id));
    if (kids.length === 0) throw new Error('no child is in the opening view');
    await page.screenshot({ path: `${out}-noon.png` });

    // Turns last 30 minutes, play and a parent by turns: two turns on, a child
    // can be back beside the same parent, so look after each.
    const looks = [];
    for (let turn = 0; turn < 2; turn++) {
      await playOn(page, 3, 30);
      looks.push(new Map((await children(page)).map((c) => [c.id, c])));
    }
    const moved = noon.filter((c) => looks.some((look) => c.x !== look.get(c.id).x || c.y !== look.get(c.id).y));
    if (moved.length < noon.length / 2) throw new Error(`only ${moved.length} of ${noon.length} children moved`);
    await page.screenshot({ path: `${out}-later.png` });

    const child = await clickChild(page);
    const goal = await page.locator('#inspector').innerText();
    if (!/Goal: (?!idle)\S/.test(goal)) throw new Error(`the inspector does not say what the child is about:\n${goal}`);
    await playOn(page, 3, 45);
    await page.screenshot({ path: `${out}-followed.png` });

    await page.keyboard.press('c'); // unfold the chronicle
    await page.click('#chronicle [data-chronicle-filter="births"]');
    const birth = page.locator('#chronicle .chronicle-entry[data-category="births"]').first();
    const [, name] = /(\S+) is born/.exec(await birth.innerText()) ?? [];
    await birth.locator('.chronicle-decision').click();
    await page.waitForFunction(
      (who) =>
        document.querySelector('#inspector h3')?.textContent === who &&
        document.querySelector('canvas[data-follow^="villager:"]') !== null,
      name,
      { timeout: SHOW_MS },
    );

    await playTo(page, 100, (Number(QUERY.day) + 1) * MINUTES_PER_DAY);
    const awake = (await children(page)).filter((c) => c.drawn);
    if (awake.length > 0) throw new Error(`${awake.length} children are out at midnight`);

    if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
    console.log(
      `check-children: OK, ${counted} children on the map, ${kids.length} in the opening view, ${moved.length} moved within the hour; child ${child} followed, ${name} found from its birth, all in at midnight`,
    );
  } finally {
    await harness.close();
  }
}

await runAsScript(import.meta.url, run);
