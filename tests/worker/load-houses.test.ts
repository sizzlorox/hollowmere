/**
 * A save file claiming more houses than any town could have is refused: the
 * town keeps a slot per house, so loading one ran the game out of memory.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { getState, init, load, save, tick } from '../../src/worker/index.js';

describe('loading a save with an impossible number of houses', () => {
  // The older format (no live town) rebuilds the homes during the load itself,
  // so it gets a count that is absurd but still safe to run if accepted.
  it.each([
    ['a current save', true, 1_000_000_000],
    ['a save without the live town', false, 1_000_000],
  ])('refuses %s and keeps the running town', async (_name, live, houses) => {
    init(42);
    for (let i = 0; i < 600; i++) tick();
    const file = JSON.parse(gunzipSync(await save()).toString());
    file.state.houses = houses;
    if (!live) delete file.state.live;
    const before = getState();

    await expect(load(gzipSync(JSON.stringify(file)))).rejects.toThrow(/houses/);

    expect(getState()).toEqual(before);
  });
});
