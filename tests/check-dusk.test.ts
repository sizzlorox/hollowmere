/** The judgement of scripts/check-dusk.mjs: what counts as a town going home. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { duskProblems, readFrame } from '../scripts/check-dusk.mjs';

const working = { name: 'working', minute: 990, drawn: 10, working: 6 };
const dark = { name: 'dark', minute: 1155, drawn: 2, working: 0 };

describe('check-dusk', () => {
  it('counts the drawn villagers and, of those, the ones at work', () => {
    const villagers = [
      { drawn: true, action: 'work at job' },
      { drawn: true, action: 'idle' },
      { drawn: false, action: 'spend the evening at home' },
    ];
    expect(readFrame('dark', 1155, villagers)).toEqual({ name: 'dark', minute: 1155, drawn: 2, working: 1 });
  });

  it('passes a town that worked by day and went in after dark', () => {
    expect(duskProblems([working, dark])).toEqual([]);
  });

  it('fails work after dark, a town still out of doors, and a day without work', () => {
    expect(duskProblems([working, { ...dark, working: 1 }])).toEqual(['1 villagers still work after dark']);
    expect(duskProblems([working, { ...dark, drawn: 9 }])).toEqual([
      '9 villagers are out of doors after dark, 10 were by day',
    ]);
    expect(duskProblems([{ ...working, working: 0 }, dark])).toEqual(['nobody works in the daylight frame']);
    expect(duskProblems([working])).toEqual(['the daylight frame or the dark one is missing']);
  });
});
