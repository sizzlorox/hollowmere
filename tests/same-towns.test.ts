/**
 * Making the simulation faster must not change what happens in it: seeds 1-10
 * reach day 30 and the end of year 1 in exactly the recorded state, down to
 * every villager's needs, path and plan, the land, the council and the logs.
 * Six seeds are also compared every ten days for half a year, field by field,
 * so a drift says what changed and when.
 *
 * A step that means to change town life changes these on purpose: look at the
 * people, buildings and stores in the diff, then record the new towns with
 * `npx vitest run tests/same-towns.test.ts -u`.
 */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';
import { init, save, tick } from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** The town as a save file holds it, as one line: a few numbers to read, and a
 *  hash of all of it. */
async function town(): Promise<string> {
  const { population, houses, food } = ww.settlement!.state;
  const hash = createHash('sha256')
    .update(gunzipSync(await save()))
    .digest('hex')
    .slice(0, 16);
  return `${population} people, ${houses} houses, ${food.toFixed(1)} kg food, state ${hash}`;
}

describe('the same towns as before', () => {
  it.each(SEEDS)('seed %i at day 30 and year 1', async (seed) => {
    init(seed);
    for (let t = 0; t < 30 * TICKS_PER_DAY; t++) tick();
    const day30 = await town();
    for (let t = 30 * TICKS_PER_DAY; t < TICKS_PER_YEAR; t++) tick();
    expect({ day30, year1: await town() }).toMatchSnapshot();
  });
});

/** Every field of a save by its path, down to the lists, as a hash of what it holds. */
function fieldHashes(value: unknown, path: string, into: Map<string, string>): Map<string, string> {
  const fields = typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : [];
  if (fields.length === 0) into.set(path, createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 6));
  for (const [key, field] of fields) fieldHashes(field, path === '' ? key : `${path}.${key}`, into);
  return into;
}

describe('the same saves as before, field for field', () => {
  it.each([1, 2, 3, 5, 42, 45])('seed %i every ten days for half a year', async (seed) => {
    init(seed);
    const looks: Array<Map<string, string>> = [];
    for (let day = 10; day <= 180; day += 10) {
      for (let t = 0; t < 10 * TICKS_PER_DAY; t++) tick();
      const { version: _format, ...town } = JSON.parse(gunzipSync(await save()).toString('utf8'));
      looks.push(fieldHashes(town, '', new Map()));
    }
    // One line a field, one hash a look, "-" where the save lacks it: a drift
    // reads as which field, and from which ten days on.
    const names = [...new Set(looks.flatMap((look) => [...look.keys()]))].sort();
    expect(names.map((name) => `${name}: ${looks.map((look) => look.get(name) ?? '-').join(' ')}`)).toMatchSnapshot();
  });
});
