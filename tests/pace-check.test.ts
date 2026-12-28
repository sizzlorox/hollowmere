import { describe, it, expect } from 'vitest';
import { MAX_JUMP_TILES, PACE_GAME_MINUTES_PER_SECOND, paceProblems, type PaceWindow } from '../scripts/pace-check.js';

/** A 20 s window that should pass: the 1x pace, 60 fps, villagers walking. */
function calm(over: Partial<PaceWindow> = {}): PaceWindow {
  return {
    seconds: 20,
    gameMinutes: 80,
    frames: 1200,
    maxJump: 0.07,
    maxJumpKey: '1:villager:3',
    walked: 120,
    ...over,
  };
}

describe('check-pace verdict: 1x is calm and villagers never teleport', () => {
  it('passes a calm 1x window', () => {
    expect(paceProblems(calm())).toEqual([]);
  });

  it('fails the old 1x pace (60 game minutes a second, a day in 24 s)', () => {
    const p = paceProblems(calm({ gameMinutes: 60 * 20 }));
    expect(p.join('\n')).toMatch(/faster than the 1x pace/);
  });

  it('fails a clock a little faster than the chosen pace, beyond timer slack', () => {
    expect(paceProblems(calm({ gameMinutes: PACE_GAME_MINUTES_PER_SECOND * 20 * 1.1 }))).toHaveLength(1);
    expect(paceProblems(calm({ gameMinutes: PACE_GAME_MINUTES_PER_SECOND * 20 * 1.02 }))).toEqual([]);
  });

  it('fails a villager that jumps more than a tile between two frames (the measured 6.4-tile snap)', () => {
    const p = paceProblems(calm({ maxJump: 6.43, maxJumpKey: '1:villager:6' }));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/1:villager:6 jumped 6\.43 tiles/);
    expect(paceProblems(calm({ maxJump: MAX_JUMP_TILES + 0.01 }))).toHaveLength(1);
    expect(paceProblems(calm({ maxJump: MAX_JUMP_TILES }))).toEqual([]);
  });

  it('a paused clock, a frozen page or villagers that never walk prove nothing and fail', () => {
    expect(paceProblems(calm({ gameMinutes: 0 })).join('\n')).toMatch(/not running/);
    expect(paceProblems(calm({ frames: 20 })).join('\n')).toMatch(/too few/);
    expect(paceProblems(calm({ walked: 0, maxJump: 0 })).join('\n')).toMatch(/no motion/);
    expect(paceProblems(calm({ seconds: 0 })).length).toBeGreaterThan(0);
  });
});
