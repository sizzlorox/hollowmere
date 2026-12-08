#!/usr/bin/env node
/**
 * npm run season-shots [-- --out docs/devlog/24-seasons] [--only night,panel-chronicle]
 *
 * The final visual evidence set: seed 42 at midday in spring, summer, autumn
 * and winter, at night, a close-up of a villager at work, and each UI panel
 * open (inspector, chronicle, statistics, a debug overlay). The frame list is
 * scripts/season-shots-plan.js; each frame goes through the screenshot
 * harness (scripts/screenshot.mjs) on one shared dev server and browser.
 *
 * Exits 1 when any frame fails to capture, or when
 * window.Hollowmere.placeholderCount is non-zero (or unreported) in any frame.
 * The report also has a stand-ins column (window.Hollowmere.standInCount):
 * frames drawn with art made without a paid generation (scripts/stand-ins.js).
 * Stand-ins are counted, not failed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureShot, openHarness } from './screenshot.mjs';
import { placeholderFailures, seasonShots, shotReport } from './season-shots-plan.js';

const calendar = JSON.parse(readFileSync(new URL('../data/sim.json', import.meta.url), 'utf8')).calendar;

function parse(argv) {
  const opts = { out: 'docs/devlog/24-seasons', only: null };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    if (flag === '--out') opts.out = value;
    else if (flag === '--only') opts.only = value.split(',');
    else throw new Error(`unknown argument ${flag}; flags: --out <dir> --only <name,...>`);
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parse(process.argv.slice(2));
  } catch (err) {
    console.error(`season-shots: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  const plan = seasonShots(calendar);
  const shots = opts.only ? plan.filter((s) => opts.only.includes(s.name)) : plan;
  if (opts.only) {
    const unknown = opts.only.filter((n) => !plan.some((s) => s.name === n));
    if (unknown.length > 0) {
      console.error(`season-shots: unknown shot ${unknown.join(', ')}; shots: ${plan.map((s) => s.name).join(', ')}`);
      process.exitCode = 1;
      return;
    }
  }

  const results = [];
  const errors = [];
  const harness = await openHarness();
  try {
    for (const shot of shots) {
      const args = { seed: String(shot.seed), day: String(shot.day), hour: String(shot.hour), out: join(opts.out, `${shot.name}.png`) };
      for (const key of ['select', 'panel', 'debug', 'zoom']) if (shot[key] !== undefined) args[key] = String(shot[key]);
      try {
        const r = await captureShot(harness, args);
        results.push({ name: shot.name, placeholderCount: r.placeholderCount, standInCount: r.standInCount });
      } catch (err) {
        errors.push(`${shot.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    await harness.close();
  }

  const failures = [...errors, ...placeholderFailures(results)];
  console.log('\nseason-shots:');
  for (const line of shotReport(results)) console.log(`  ${line}`);
  if (failures.length > 0) {
    console.error(`season-shots: FAIL (${failures.length})\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`season-shots: PASS, ${results.length} frames in ${opts.out}, zero placeholders`);
}

await main();
