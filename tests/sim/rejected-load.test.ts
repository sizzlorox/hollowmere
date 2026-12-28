/** A load that is turned down leaves the running town exactly as it was. */
import { describe, expect, it } from 'vitest';
import { Settlement, type WorldState } from '../../src/sim/settlement.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

const world = generateWorld(3);
function town(days: number): Settlement {
  const s = new Settlement(3, world);
  for (let t = 0; t < days * TICKS_PER_DAY + 600; t++) s.tick();
  return s;
}

// Old enough to have stacks in store, jobs, loads being carried and moods.
const source = town(70);

/** A copy of a list with its first entry missing. */
function holed<T>(list: readonly T[]): T[] {
  expect(list.length).toBeGreaterThan(0);
  const copy = list.slice();
  delete copy[0];
  return copy;
}

type Save = WorldState & { live?: any; construction?: any; economy?: any };
const broken: Array<[string, boolean, (s: Save) => Save]> = [
  ['economy that is no object', false, (s) => ({ ...s, economy: null as never })],
  ['economy with a bad stock', false, (s) => ({ ...s, economy: { ...s.economy, stocks: -1 } })],
  ['a gap in homeStocks', false, (s) => ({ ...s, homeStocks: holed(s.homeStocks!) })],
  [
    'a gap in the stockpile stacks',
    false,
    (s) => ({
      ...s,
      construction: {
        ...s.construction,
        stockpile: { ...s.construction.stockpile, stacks: holed(s.construction.stockpile.stacks) },
      },
    }),
  ],
  [
    'a gap in the positions',
    false,
    (s) => ({ ...s, construction: { ...s.construction, positions: holed(s.construction.positions) } }),
  ],
  [
    'a gap in the jobs',
    true,
    (s) => ({ ...s, live: { ...s.live, jobs: { ...s.live.jobs, of: holed(s.live.jobs.of) } } }),
  ],
  [
    'a gap in the load jobs',
    true,
    (s) => ({ ...s, live: { ...s.live, loadJobs: { ...s.live.loadJobs, jobs: holed(s.live.loadJobs.jobs) } } }),
  ],
  [
    'a gap in the situation moods',
    true,
    (s) => ({ ...s, live: { ...s.live, situationMood: holed(s.live.situationMood) } }),
  ],
];

describe('a rejected load', () => {
  it.each(broken)('with %s leaves the town untouched', (_name, live, spoil) => {
    const save = structuredClone(live ? source.saveState() : source.getState()) as Save;
    const running = town(3);
    const before = structuredClone(running.saveState());

    expect(() => running.setState(spoil(save))).toThrow(RangeError);

    expect(structuredClone(running.saveState())).toEqual(before);
  });
});
