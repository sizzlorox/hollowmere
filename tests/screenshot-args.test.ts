import { describe, it, expect } from 'vitest';
import { BASE_TICKS_PER_SECOND } from '../src/worker/pacing';
// @ts-expect-error plain .mjs script without type declarations
import * as screenshot from '../scripts/screenshot.mjs';

const {
  BASE_TICKS_PER_SECOND: SCRIPT_BASE_TICKS_PER_SECOND,
  DEFAULT_BENCH_FPS_SECONDS,
  benchLine,
  benchQuery,
  chromiumArgs,
  parseArgs,
  progressProblems,
  walkProblems,
  watchFrameStep,
  watchFramePath,
  watchProblems,
  watchStartTick,
} = screenshot;

const UNCAP = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];

describe('screenshot chromium flags', () => {
  it('software GL screenshots keep vsync (deterministic captures)', () => {
    const args: string[] = chromiumArgs({ gpu: 'software' });
    expect(args).toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).not.toContain(f);
  });

  it('a software GL fps run is uncapped, so it can report more than 60 fps', () => {
    const args: string[] = chromiumArgs({ gpu: 'software', uncapped: true });
    expect(args).toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).toContain(f);
  });

  it('hardware GL is always uncapped', () => {
    const args: string[] = chromiumArgs({ gpu: 'hardware' });
    expect(args).not.toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).toContain(f);
  });

  it('--fps still needs --bench', () => {
    expect(() => parseArgs(['--fps', '30', '--out', 'x.png'])).toThrow(/--bench/);
  });
});

describe('screenshot --throttle: the CPU-throttled mid-range proxy', () => {
  const bench = ['--bench', '500', '--fps', '10', '--out', 'x.png'];

  it('a bare --bench N measures fps: 10 s by default, saved under out/', () => {
    const args = parseArgs(['--bench', '500']);
    expect(args.fps).toBe(String(DEFAULT_BENCH_FPS_SECONDS));
    expect(args.out).toBe('out/bench-500.png');
    expect(parseArgs(['--bench', '500', '--fps', '30', '--out', 'y.png'])).toMatchObject({ fps: '30', out: 'y.png' });
    expect(() => parseArgs([])).toThrow(/--out/);
  });

  it('accepts a throttle rate with a bench fps run', () => {
    expect(parseArgs([...bench, '--throttle', '4']).throttle).toBe('4');
  });

  it('is not a URL param: the page never sees it', () => {
    const url: string = benchQuery(parseArgs([...bench, '--throttle', '4']));
    expect(url).toContain('bench=500');
    expect(url).not.toContain('throttle');
  });

  it('needs a bench run: throttling only means something for a measured run', () => {
    expect(() => parseArgs(['--day', '10', '--throttle', '4', '--out', 'x.png'])).toThrow(/--throttle needs --bench/);
    expect(parseArgs(['--bench', '500', '--throttle', '4']).fps).toBe(String(DEFAULT_BENCH_FPS_SECONDS));
  });

  it('the bench line reports average and p1 fps side by side', () => {
    const fps = {
      average: 101.24,
      current: 99.5,
      frames: 1012,
      seconds: 10,
      worstFrameMs: 46.2,
      p99FrameMs: 21.3,
      p1: 46.948,
    };
    const line: string = benchLine(parseArgs([...bench, '--throttle', '4', '--gpu', 'hardware']), fps, 987);
    expect(line).toContain('bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s');
    expect(line).toContain('average 101.2 fps, p1 46.9 fps (99th-percentile frame 21.3 ms;');
    expect(line).toContain('worst frame 46 ms');
    expect(line).toContain('sim tick 987');
    expect(benchLine(parseArgs(bench), fps, 1)).toContain('software GL, CPU throttle 1x');
  });

  it('must be a rate of at least 1 (1 = no slow-down)', () => {
    expect(() => parseArgs([...bench, '--throttle', '0'])).toThrow(/--throttle/);
    expect(() => parseArgs([...bench, '--throttle', 'x'])).toThrow(/--throttle/);
    expect(parseArgs([...bench, '--throttle', '1']).throttle).toBe('1');
  });
});

describe('screenshot --watch args', () => {
  it('--speed is passed through and must be a clock speed', () => {
    expect(parseArgs(['--day', '495', '--speed', '3', '--out', 'x.png']).speed).toBe('3');
    expect(() => parseArgs(['--speed', '2', '--out', 'x.png'])).toThrow(/--speed/);
  });

  it('--watch needs a running clock: a paused watch would capture the same frame six times', () => {
    expect(() => parseArgs(['--day', '495', '--watch', '30', '--out', 'x.png'])).toThrow(/--speed/);
    expect(() => parseArgs(['--day', '495', '--watch', '30', '--speed', '0', '--out', 'x.png'])).toThrow(/--speed/);
    expect(parseArgs(['--day', '495', '--watch', '30', '--speed', '3', '--frames', '6', '--out', 'x.png']).watch).toBe(
      '30',
    );
  });

  it('--frames needs --watch and at least 2 frames to compare', () => {
    expect(() => parseArgs(['--frames', '6', '--out', 'x.png'])).toThrow(/--watch/);
    expect(() => parseArgs(['--watch', '30', '--speed', '3', '--frames', '1', '--out', 'x.png'])).toThrow(/--frames/);
  });
});

describe('watchProblems: the watched frames must show a live world', () => {
  const v = (id: number, x: number, y: number) => ({ id, x, y });
  const frame = (tickCount: number, villagers: { id: number; x: number; y: number }[]) => ({ tickCount, villagers });

  it('passes when the tick advanced and a villager changed tile', () => {
    expect(watchProblems([frame(100, [v(0, 5, 5), v(1, 8, 8)]), frame(400, [v(0, 5, 5), v(1, 9, 8)])])).toEqual([]);
  });

  // Seen: 360 ticks are three work cycles, and all 16 villagers of day 495
  // ended on the tile they started from.
  it('passes when a villager walked off and is back on its tile in the last frame', () => {
    const frames = [frame(100, [v(0, 5, 5)]), frame(172, [v(0, 9, 5)]), frame(460, [v(0, 5, 5)])];
    expect(watchProblems(frames)).toEqual([]);
  });

  it('fails a paused clock: the tick did not advance', () => {
    const problems: string[] = watchProblems([frame(713400, [v(0, 5, 5)]), frame(713400, [v(0, 6, 5)])]);
    expect(problems.join('\n')).toMatch(/tick/);
  });

  it('fails when the clock ran but no villager changed tile in any frame', () => {
    const problems: string[] = watchProblems([
      frame(100, [v(0, 5, 5), v(1, 8, 8)]),
      frame(250, [v(0, 5, 5), v(1, 8, 8)]),
      frame(400, [v(0, 5, 5), v(1, 8, 8)]),
    ]);
    expect(problems.join('\n')).toMatch(/villager/);
  });

  it('a sub-tile step inside the same tile is not a move between tiles', () => {
    const problems: string[] = watchProblems([frame(100, [v(0, 5.1, 5)]), frame(400, [v(0, 5.3, 5)])]);
    expect(problems.join('\n')).toMatch(/villager/);
  });

  it('only compares a villager with itself (births and deaths are not moves)', () => {
    const problems: string[] = watchProblems([frame(100, [v(0, 5, 5)]), frame(400, [v(0, 5, 5), v(7, 1, 1)])]);
    expect(problems.join('\n')).toMatch(/villager/);
  });

  it('reports both problems for a fully frozen sequence', () => {
    expect(watchProblems([frame(5, [v(0, 1, 1)]), frame(5, [v(0, 1, 1)])])).toHaveLength(2);
  });
});

describe('walkProblems: villagers sampled over the first 10 s of a watch walk between places', () => {
  // Seen: app-day495-work-running at 3x, every villager on the same pixel for
  // 30 s (4 game days). Two instants can miss a walk (a worker is back on its
  // job tile a day later), so the window is sampled and each villager's tiles
  // are compared.
  const DAY = 1440;
  const v = (id: number, x: number, y: number) => ({ id, x, y });
  const at = (tickCount: number, villagers: { id: number; x: number; y: number }[]) => ({ tickCount, villagers });
  /** 8 villagers; the first `walkers` stand at work (x + 6) for the middle samples. */
  const town = (walkers: number, step = 6) =>
    [0, 1, 2, 3, 4].map((i) =>
      at(
        1000 + i * 480,
        Array.from({ length: 8 }, (_, id) => v(id, id * 10 + (id < walkers && i % 2 === 1 ? step : 0), 5)),
      ),
    );

  it('passes when a quarter of the villagers walk 3+ tiles in a window of a game day or more', () => {
    expect(walkProblems(town(2), DAY)).toEqual([]);
  });

  it('fails a town where nobody leaves their tile for over a game day', () => {
    expect(walkProblems(town(0), DAY).join('\n')).toMatch(/0\/8 villagers walked/);
  });

  it('fails when too few walk: one walker of eight', () => {
    expect(walkProblems(town(1), DAY).join('\n')).toMatch(/1\/8 villagers walked/);
  });

  it('a wobble beside one building (1-2 tiles) is not a walk', () => {
    expect(walkProblems(town(8, 2), DAY).join('\n')).toMatch(/0\/8 villagers walked/);
  });

  it('a window shorter than a game day asks nothing (a slow clock, workers mid-shift)', () => {
    const short = town(0).map((s, i) => at(1000 + i * 60, s.villagers));
    expect(walkProblems(short, DAY)).toEqual([]);
  });

  it('only counts villagers present in the first and last sample', () => {
    const samples = town(0);
    samples[2] = at(samples[2].tickCount, [...samples[2].villagers, v(99, 0, 0)]);
    samples[4] = at(samples[4].tickCount, [...samples[4].villagers, v(99, 50, 50)]);
    expect(walkProblems(samples, DAY).join('\n')).toMatch(/0\/8 villagers walked/);
  });
});

describe('progressProblems: a watched day of work moves goods or raises buildings', () => {
  // Seen: Alden "work at job" for a whole watched sequence with no log, crate
  // or construction stage changing on screen.
  const DAY = 1440;
  const villagers = [{ id: 0, x: 1, y: 1 }];
  const at = (tickCount: number, stockpileGoods: number, stages: Record<string, string> = { 1: 'active' }) => ({
    tickCount,
    villagers,
    progress: { stockpileGoods, stages },
  });

  it('passes when the stockpile stock changes between frames', () => {
    expect(progressProblems([at(0, 10), at(800, 25), at(1600, 25)], DAY)).toEqual([]);
  });

  it('passes when a building changes construction stage', () => {
    expect(progressProblems([at(0, 10, { 1: 'planned' }), at(1600, 10, { 1: 'under construction' })], DAY)).toEqual([]);
  });

  it('passes when a new building site appears', () => {
    expect(progressProblems([at(0, 10, {}), at(1600, 10, { 4: 'planned' })], DAY)).toEqual([]);
  });

  it('fails a game day of frames where no stock moved and no building changed', () => {
    expect(progressProblems([at(0, 10), at(800, 10), at(1600, 10)], DAY).join('\n')).toMatch(
      /stock.*stage|stage.*stock/,
    );
  });

  it('a stock that rises and falls back by the last frame still moved (it is compared frame to frame)', () => {
    expect(progressProblems([at(0, 10), at(800, 40), at(1600, 10)], DAY)).toEqual([]);
  });

  it('asks nothing of a window shorter than a game day (night, a slow clock)', () => {
    expect(progressProblems([at(0, 10), at(600, 10)], DAY)).toEqual([]);
  });

  it('asks nothing of an empty town', () => {
    const empty = [at(0, 10), at(1600, 10)].map((f) => ({ ...f, villagers: [] }));
    expect(progressProblems(empty, DAY)).toEqual([]);
  });
});

describe('watchFramePath', () => {
  it('names watched frames like the wololo app step: <name>-t<N>s.png', () => {
    expect(watchFramePath('docs/devlog/work.png', 5)).toBe('docs/devlog/work-t5s.png');
    expect(watchFramePath('work', 30)).toBe('work-t30s.png');
  });
});

describe('watchStartTick: a watch starts at the requested hour', () => {
  const DAY = 1440;
  it('starts now when the clock is within an hour of the requested time', () => {
    expect(watchStartTick(10 * DAY + 720 + 30, 10 * DAY + 720, DAY)).toBe(10 * DAY + 720 + 30);
  });

  it('waits for the same hour of a later day when loading ran the clock past it', () => {
    // asked for noon, the fast clock is already at 20:39: start at noon tomorrow
    expect(watchStartTick(10 * DAY + 1239, 10 * DAY + 720, DAY)).toBe(11 * DAY + 720);
    expect(watchStartTick(12 * DAY + 100, 10 * DAY + 720, DAY)).toBe(12 * DAY + 720);
  });
});

describe('watchFrameStep: ticks between watched frames never alias with the game day', () => {
  const DAY = 1440;
  it('uses the same 1x tick rate as the worker', () => {
    expect(SCRIPT_BASE_TICKS_PER_SECOND).toBe(BASE_TICKS_PER_SECOND);
  });

  it('keeps the nominal spacing when frames are under a game day apart', () => {
    // 3x (12 ticks/s) over 30 s, 6 frames: 72 ticks apart
    expect(watchFrameStep(3, 30, 6, DAY)).toBe(72);
  });

  it('puts frames a day and a half apart at 100x, not ~2 days (every frame at night)', () => {
    // 100x (400 ticks/s) over 35 s, 6 frames: nominal 2800 ticks = 1.94 days
    expect(watchFrameStep(100, 35, 6, DAY)).toBe(DAY * 1.5);
  });

  it('alternates noon and midnight from a noon start, so first and last frames differ', () => {
    const step = watchFrameStep(100, 35, 6, DAY);
    const phases = [0, 1, 2, 3, 4, 5].map((i) => (720 + i * step) % DAY);
    expect(phases).toEqual([720, 0, 720, 0, 720, 0]);
  });
});
