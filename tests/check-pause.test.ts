/** The judgement of scripts/check-pause.mjs: what counts as paused on the minute. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { pauseProblems, tickOf } from '../scripts/check-pause.mjs';
import { tickOfDate } from '../src/ui/calendar';

const stop = { speed: 100, day: 2, clock: '16:31' };
const seen = { tick: 1440 + 991, hud: 'Year 1  M1 day 2 · Spring · 16:31\nfood 2107 kg', pressed: '0', walked: 0 };

describe('check-pause', () => {
  it('counts ticks as the game calendar does', () => {
    expect(tickOf(stop)).toBe(tickOfDate('D2 16:31'));
  });

  it('passes a town paused on the minute and shown so', () => {
    expect(pauseProblems(stop, seen, seen.tick)).toEqual([]);
  });

  it.each([
    ['a tick too far', { tick: 2432 }, 'at tick 2432'],
    ['an old HUD', { hud: 'Year 1  M1 day 2 · Spring · 16:30' }, 'the HUD says'],
    ['a speed bar still at 100x', { pressed: '100' }, 'speed bar shows 100x'],
    ['a villager still walking', { walked: 0.4 }, '0.40 tiles'],
  ])('fails %s', (_name, wrong, problem) => {
    const now = { ...seen, ...wrong };
    expect(pauseProblems(stop, now, now.tick)).toEqual([expect.stringContaining(problem)]);
  });

  it('fails an inspector that showed an earlier moment and catches up while the town stands still', () => {
    const stale = { ...seen, inspector: 'felling a tree 80%', inspectorLater: 'felling a tree 97%' };
    expect(pauseProblems(stop, stale, seen.tick)).toEqual([
      expect.stringContaining('"felling a tree 80%", then "felling a tree 97%"'),
    ]);
  });

  it('fails a town that runs on', () => {
    expect(pauseProblems(stop, seen, seen.tick + 5)).toEqual([expect.stringContaining('ran on')]);
  });
});
