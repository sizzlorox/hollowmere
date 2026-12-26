/** The early warning before tests/perf.test.ts fails (scripts/perf-headroom.mts). */
import { describe, expect, it } from 'vitest';
import { headroomAlarm, readScore, type Finding } from '../../scripts/perf-headroom.mjs';

const LINE = 'perf: 1 game-year (518400 ticks) cpu 13.10 s, wall 12.02 s, cost 5700 of 6250 units (261 units at 2.10 ms)';

describe('perf headroom', () => {
  it('reads the score and the limit from what the perf test prints', () => {
    expect(readScore(`stdout | tests/perf.test.ts\n${LINE}\n\n ✓ 1 passed`)).toEqual({ cost: 5700, limit: 6250 });
  });

  it('is an error, not a quiet pass, when the perf test printed no score', () => {
    expect(() => readScore('perf self-check: machine 3x slower: raw 19.5 s, cost 4063')).toThrow(/no score/);
    expect(() => readScore('')).toThrow(/no score/);
  });

  it('is quiet up to 90% of the limit and warns above it', () => {
    expect(headroomAlarm({ cost: 5625, limit: 6250 }, [], 'abc1234')).toBeNull();
    const alarm = headroomAlarm({ cost: 5626, limit: 6250 }, [], 'abc1234');
    expect(alarm).toMatchObject({ source: 'perf-headroom', id: 'abc1234' });
    expect(alarm!.title).toContain('5626 of 6250');
  });

  it('warns past the limit too: the year is still too slow for the next step', () => {
    expect(headroomAlarm({ cost: 6400, limit: 6250 }, [], 'abc1234')!.title).toContain('102.4%');
  });

  it('warns once while a warning is open, and again once that one is settled', () => {
    const score = { cost: 5900, limit: 6250 };
    const open: Finding = { source: 'perf-headroom', status: 'open' };
    expect(headroomAlarm(score, [open], 'def5678')).toBeNull();
    expect(headroomAlarm(score, [{ ...open, status: 'grouped' }], 'def5678')).toBeNull(); // someone is on it
    const settled: Finding[] = [{ ...open, status: 'done' }, { ...open, status: 'dropped' }, { source: 'manual', status: 'open' }];
    expect(headroomAlarm(score, settled, 'def5678')).not.toBeNull();
  });

  it('gives each warning its own id: the queue silently skips one it already holds, settled or not', () => {
    const score = { cost: 5900, limit: 6250 };
    const queue: Array<Finding & { id: string }> = [];
    for (let i = 0; i < 3; i++) {
      const { id } = headroomAlarm(score, queue, 'def5678')!;
      expect(queue.map((f) => f.id)).not.toContain(`perf-headroom:${id}`);
      queue.push({ source: 'perf-headroom', status: 'done', id: `perf-headroom:${id}` }); // as the queue names it
    }
  });
});
