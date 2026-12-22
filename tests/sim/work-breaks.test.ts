/**
 * The mind system wakes a worker on the minute its break starts and the minute
 * it ends. Scanning the town for that on every tick was wasted work (the M8
 * perf budget failed in a merge gate), so `breaksMayTurn` skips the rest of
 * the day. It must never skip a minute on which some villager's break turns:
 * that villager would work through its break, or stand idle after it.
 */
import { describe, it, expect } from 'vitest';
import { breaksMayTurn, onWorkBreak } from '../../src/sim/jobs.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

describe('the noon scan for work breaks', () => {
  it('covers every minute on which any break starts or ends, and skips most of the day', () => {
    const missed: string[] = [];
    let turns = 0;
    for (let id = 0; id < 240; id++) {
      for (let minute = 1; minute < TICKS_PER_DAY; minute++) {
        if (onWorkBreak(minute, id) === onWorkBreak(minute - 1, id)) continue;
        turns += 1;
        if (!breaksMayTurn(minute)) missed.push(`villager ${id} at minute ${minute}`);
      }
    }
    expect(turns).toBe(2 * 240);
    expect(missed).toEqual([]);

    let scanned = 0;
    for (let minute = 0; minute < TICKS_PER_DAY; minute++) if (breaksMayTurn(minute)) scanned += 1;
    expect(scanned).toBeLessThanOrEqual(120);
  });
});
