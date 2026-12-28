import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { loggingProblems, readPage } from '../scripts/check-logging.mjs';

const chopping = { percent: 97.5, carrying: '', trees: 13377, day: 0 };
const carrying = { percent: null, carrying: '7 log', trees: 13376, day: 0 };

describe('check-logging', () => {
  it('reads the inspector and the HUD as the page runs their rows together', () => {
    const hud = 'Year 1 M1 day 1 · 8 people · map: 410 animals, 13 herd · 13377 trees (standing)food 2107 kg';
    expect(readPage('Work: camp chores · felling a tree 97.5%Carrying: 6 of 7 logFamily', hud)).toEqual({
      percent: 97.5,
      carrying: '',
      trees: 13377,
    });
    expect(readPage('Work: camp choresCarrying: 7 log → stockpileFamily', hud)).toEqual({
      percent: null,
      carrying: '7 log',
      trees: 13377,
    });
  });

  it('passes a pair in which the tree fell and its logs are carried', () => {
    expect(loggingProblems(chopping, carrying)).toEqual([]);
    // The next tree may be under the axe already.
    expect(loggingProblems(chopping, { ...carrying, percent: 1 })).toEqual([]);
  });

  it('fails a tree still standing, logs out of nowhere and a midnight between the frames', () => {
    expect(loggingProblems(chopping, { ...carrying, trees: 13377 })).toEqual([
      'the HUD counted 13377 trees before the fall and 13377 after it',
    ]);
    expect(loggingProblems({ ...chopping, percent: null }, carrying)).toEqual([
      'nobody is felling a tree in the first frame',
    ]);
    expect(loggingProblems(chopping, { ...carrying, carrying: '' })).toEqual(['the settler carries "", not logs']);
    expect(loggingProblems(chopping, { ...carrying, day: 1 })).toEqual(['the frames are of day 0 and day 1']);
  });
});
