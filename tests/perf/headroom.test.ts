/** The early warning before tests/perf.test.ts fails (scripts/perf-headroom.mts). */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { headroomAlarm, keepScore, readLimit, takeScore, type Finding } from '../../scripts/perf-headroom.mjs';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import { runCalibrated } from './calibrated-cpu.js';

describe('the score the speed test leaves', () => {
  let root: string;
  let code: string;
  const at = (path: string, time: number): void => utimesSync(path, time, time);
  const score = (): string => join(root, 'out', 'perf-score.json');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'perf headroom ')); // a folder with a space in its name
    mkdirSync(join(root, 'src', 'sim'), { recursive: true });
    code = join(root, 'src', 'sim', 'town.ts');
    writeFileSync(code, '');
    at(code, 1000);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is read back once: the next look measures again', () => {
    keepScore(5359.4, root);
    expect(takeScore(root)).toBe(5359.4);
    expect(takeScore(root)).toBeNull();
  });

  it('is the latest one', () => {
    keepScore(5900, root);
    keepScore(5400, root);
    expect(takeScore(root)).toBe(5400);
  });

  it('does not count for code changed since, however deep in the tree', () => {
    keepScore(5359, root);
    at(score(), 2000);
    at(code, 3000);
    expect(takeScore(root)).toBeNull();
    expect(existsSync(score())).toBe(false);
  });

  it.each([
    ['deleted', () => rmSync(code)],
    ['renamed', () => renameSync(code, join(root, 'src', 'sim', 'city.ts'))],
  ])('does not count for code with a file %s since', (_, change) => {
    for (const dir of [join(root, 'src', 'sim'), join(root, 'src')]) at(dir, 1000);
    keepScore(5359, root);
    at(score(), 2000);
    change();
    expect(takeScore(root)).toBeNull();
  });

  it('is an error, not a quiet pass, when it is no number', () => {
    for (const broken of ['', '{}', '{"cost":null}', '{"cost":"5359"}']) {
      keepScore(1, root);
      writeFileSync(score(), broken);
      expect(() => takeScore(root)).toThrow(/perf-score\.json/);
    }
  });

  it('is left by a year on the real clock, and by no other measurement', () => {
    const kept: number[] = [];
    const run = (o: { ticks: number; now?: () => number }): number =>
      runCalibrated({ setup: () => {}, step: () => {}, chunkTicks: 100_000, keep: (cost) => kept.push(cost), ...o })
        .cost;
    run({ ticks: 50 }); // like the frame budget of tests/renderer/frame.test.ts
    let clock = 0;
    run({ ticks: TICKS_PER_YEAR, now: () => ++clock }); // like the self-checks on a virtual clock
    expect(kept).toEqual([]);
    const cost = run({ ticks: TICKS_PER_YEAR });
    expect(kept).toEqual([cost]);
  });
});

describe('perf headroom', () => {
  it('reads the limit where the speed test sets it', () => {
    const source = readFileSync(new URL('../perf.test.ts', import.meta.url), 'utf8');
    expect(source).toContain(`expect(run.cost).toBeLessThan(BUDGET_UNITS)`);
    expect(readLimit(source)).toBe(6250);
    expect(() => readLimit('const BUDGET = 6_250;')).toThrow(/no limit/);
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
    const settled: Finding[] = [
      { ...open, status: 'done' },
      { ...open, status: 'dropped' },
      { source: 'manual', status: 'open' },
    ];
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
