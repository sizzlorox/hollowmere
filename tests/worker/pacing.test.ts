import { describe, it, expect } from 'vitest';
import {
  BASE_TICKS_PER_SECOND,
  PacedLoop,
  TickPacer,
  realSecondsPerGameDay,
  ticksPerRealSecond,
  type PacedLoopHost,
} from '../../src/worker/pacing.js';
import { fastForward, init, pauseAt, setSpeed, tick, getState, state, renderState } from '../../src/worker/index.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { workerClock } from '../../src/worker/handlers.js';
import { handleMessage } from '../../src/worker/router.js';
import { SPEEDS, type Speed } from '../../src/ui/types.js';
import { PACE_GAME_MINUTES_PER_SECOND } from '../../scripts/pace-check.js';

/** A fake real-time clock and a counting tick, so a "second" is exact. */
function fakeHost(): PacedLoopHost & { clock: number; ticks: number; advanced: number[] } {
  const host = {
    clock: 0,
    ticks: 0,
    advanced: [] as number[],
    now: () => host.clock,
    tick: () => ++host.ticks,
    tickCount: () => host.ticks,
    onAdvanced: (n: number) => void host.advanced.push(n),
  };
  return host;
}

/** Run a loop at `speed` for one real second in 60 frame-sized pumps. */
function ticksInOneSecond(speed: Speed): number {
  const host = fakeHost();
  const loop = new PacedLoop(host);
  loop.setSpeed(speed);
  for (let frame = 0; frame < 60; frame++) {
    host.clock += 1000 / 60;
    loop.pump();
  }
  return host.ticks;
}

describe('tick pacing', () => {
  it('runs BASE_TICKS_PER_SECOND ticks per real second at 1x', () => {
    expect(ticksInOneSecond(1)).toBe(BASE_TICKS_PER_SECOND);
  });

  it('100x over 1 s advances exactly 100x the 1x tick count', () => {
    const one = ticksInOneSecond(1);
    expect(one).toBeGreaterThan(0);
    expect(ticksInOneSecond(100)).toBe(100 * one);
  });

  it('every speed advances exactly speed x the 1x count', () => {
    const one = ticksInOneSecond(1);
    for (const s of SPEEDS) expect(ticksInOneSecond(s)).toBe(s * one);
  });

  it('ticks per real second at each control speed: 0, 4, 12, 40, 120, 400', () => {
    const measured = SPEEDS.map((s) => ticksInOneSecond(s));
    expect(measured).toEqual([0, 4, 12, 40, 120, 400]);
    expect(SPEEDS.map((s) => ticksPerRealSecond(s))).toEqual(measured);
  });

  it('1x is the Banished pace of docs/notes/pace.md: 4 game minutes a real second, a day in 6 real minutes', () => {
    // One tick is one game minute, and an unladen villager steps one tile a
    // tick (movement.ts): 1x walks villagers 4 tiles a real second, a calm
    // walk across the screen, not the 60 tiles a second that read as teleporting.
    expect(1440 / TICKS_PER_DAY).toBe(1);
    expect(ticksInOneSecond(1)).toBe(4);
    expect(realSecondsPerGameDay(1)).toBe(6 * 60);
    expect(PACE_GAME_MINUTES_PER_SECOND).toBe(ticksInOneSecond(1));
  });

  it('1x runs one game day in 4-12 real minutes; 100x is the top speed', () => {
    const secondsPerDay = TICKS_PER_DAY / ticksInOneSecond(1);
    expect(secondsPerDay).toBeGreaterThanOrEqual(4 * 60);
    expect(secondsPerDay).toBeLessThanOrEqual(12 * 60);
    expect(realSecondsPerGameDay(1)).toBeCloseTo(secondsPerDay, 9);
    expect(realSecondsPerGameDay(100)).toBeCloseTo(secondsPerDay / 100, 9);
    expect(realSecondsPerGameDay(0)).toBe(Infinity);
    expect(Math.max(...SPEEDS)).toBe(100);
  });

  it('at 1x a working villager crosses 5+ tiles in 10 real seconds of the real sim', () => {
    // 10 s at 1x through the real pacer and the real worker tick, from the
    // start of day 1: the camp is set up and builders walk out to the
    // council's first sites. Tiles are counted as stepped, not as net
    // displacement: those sites sit a few tiles from camp, and a builder who
    // walks out and back has crossed the tiles even if it ends where it began.
    init(42);
    const last = new Map(renderState().villagers.map((v) => [v.id, { x: v.x, y: v.y }]));
    const crossed = new Map<number, number>();
    let clock = 0;
    const loop = new PacedLoop({
      now: () => clock,
      tick,
      tickCount: () => state().tickCount,
      onAdvanced: () => {
        for (const v of renderState().villagers) {
          const p = last.get(v.id);
          if (p) crossed.set(v.id, (crossed.get(v.id) ?? 0) + Math.max(Math.abs(v.x - p.x), Math.abs(v.y - p.y)));
          last.set(v.id, { x: v.x, y: v.y });
        }
      },
    });
    loop.setSpeed(1);
    const startTick = state().tickCount;
    for (let f = 0; f < 600; f++) {
      clock += 1000 / 60;
      loop.pump();
    }
    expect(state().tickCount - startTick).toBe(10 * ticksPerRealSecond(1));
    expect(Math.max(0, ...crossed.values())).toBeGreaterThanOrEqual(5);
  });

  it('pause advances 0 ticks however much time passes', () => {
    expect(ticksInOneSecond(0)).toBe(0);
    const host = fakeHost();
    const loop = new PacedLoop(host);
    loop.setSpeed(100);
    host.clock += 500;
    loop.pump();
    const before = host.ticks;
    loop.setSpeed(0);
    for (let i = 0; i < 10; i++) {
      host.clock += 1000;
      expect(loop.pump()).toBe(0);
    }
    expect(host.ticks).toBe(before);
  });

  it('carries fractional ticks so uneven frame times keep the exact rate', () => {
    const p = new TickPacer();
    p.setSpeed(3);
    let total = 0;
    const frames = [7, 13, 1, 29, 50, 400, 0.5, 499.5]; // sums to 1000 ms
    for (const ms of frames) total += p.advance(ms);
    expect(total).toBe(3 * BASE_TICKS_PER_SECOND);
  });

  it('never skips ticks: work cut short by the slice budget runs on the next pump', () => {
    // Each tick costs 1 ms of real time; the budget is 10 ms per pump.
    const host = fakeHost();
    host.tick = () => {
      host.clock += 1;
      return ++host.ticks;
    };
    const loop = new PacedLoop(host, 10);
    loop.setSpeed(30);
    host.clock += 500; // owes 60 ticks at 30x
    expect(loop.pump()).toBe(10);
    // The owed 20 are still owed; no new time has passed beyond the ticks' own cost.
    let ran = 10;
    for (let i = 0; i < 5; i++) ran += loop.pump();
    expect(ran).toBeGreaterThanOrEqual(30);
    expect(host.ticks).toBe(ran);
  });

  it('rejects speeds that are not a control setting', () => {
    const p = new TickPacer();
    expect(() => p.setSpeed(2 as Speed)).toThrow(RangeError);
    expect(() => p.advance(-1)).toThrow(RangeError);
  });

  it('drives the real worker tick: a 1x second advances the sim clock by exactly the 1x count, all ticks simulated', () => {
    init(7);
    const host: PacedLoopHost = {
      now: () => clock,
      tick,
      tickCount: () => state().tickCount,
      onAdvanced: () => undefined,
    };
    let clock = 0;
    const loop = new PacedLoop(host);
    loop.setSpeed(1);
    for (let f = 0; f < 60; f++) {
      clock += 1000 / 60;
      loop.pump();
    }
    expect(state().tickCount).toBe(BASE_TICKS_PER_SECOND);
    const paced = getState();
    init(7);
    for (let i = 0; i < BASE_TICKS_PER_SECOND; i++) tick();
    expect(getState()).toEqual(paced);
  });

  it('the router accepts setSpeed for every control speed and rejects others', async () => {
    await handleMessage({ kind: 'init', seed: 3, id: 1 });
    for (const s of SPEEDS) {
      const reply = await handleMessage({ kind: 'setSpeed', speed: s, id: 2 });
      expect(reply).toMatchObject({ type: 'speedResult', speed: s, id: 2 });
    }
    const bad = await handleMessage({ kind: 'setSpeed', speed: 7, id: 3 });
    expect(bad.type).toBe('error');
    await handleMessage({ kind: 'setSpeed', speed: 0, id: 4 });
  });
});

describe('pausing at a tick', () => {
  /** Pump a quarter of a second at a time until `done`, at most 40 times. */
  async function pumpUntil(loop: PacedLoop, host: { clock: number }, done: () => boolean): Promise<void> {
    for (let i = 0; i < 40 && !done(); i++) {
      host.clock += 250;
      loop.pump();
      await Promise.resolve();
    }
  }

  it.each([1, 3, 10, 30, 100] as const)('stops on the very tick at %ix, and stays there', async (speed) => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    loop.setSpeed(speed);
    let paused = false;
    void loop.pauseAt(37).then(() => (paused = true));
    await pumpUntil(loop, host, () => paused);
    expect({ paused, ticks: host.ticks, speed: loop.getSpeed() }).toEqual({ paused: true, ticks: 37, speed: 0 });
    host.clock += 1000;
    expect(loop.pump()).toBe(0);
  });

  it('reports the last ticks before it says it is paused, and drops the time it still owed', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    const said: string[] = [];
    host.onAdvanced = (n) => void said.push(`ran ${n}`);
    loop.setSpeed(100);
    const paused = loop.pauseAt(10).then(() => said.push('paused'));
    host.clock += 1000; // owes 400
    loop.pump();
    await paused;
    expect(said).toEqual(['ran 10', 'paused']);
    loop.setSpeed(1);
    host.clock += 250;
    expect(loop.pump()).toBe(1);
  });

  it('runs on past a stop that was reached: it holds once', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    loop.setSpeed(10);
    const paused = loop.pauseAt(5);
    host.clock += 1000;
    loop.pump();
    await paused;
    loop.setSpeed(10);
    host.clock += 1000;
    expect(loop.pump()).toBe(40);
  });

  it('a new stop takes the place of the one before, which is told so', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    loop.setSpeed(10);
    const first = loop.pauseAt(5);
    const second = loop.pauseAt(8);
    await expect(first).rejects.toThrow('tick 5');
    host.clock += 1000;
    loop.pump();
    await second;
    expect(host.ticks).toBe(8);
  });

  it('holds on the tick it is at: a speed sent to get there does not run it on, a later one does', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    await loop.pauseAt(0, 7);
    loop.setSpeed(100, 7);
    host.clock += 1000;
    expect({ ran: loop.pump(), speed: loop.getSpeed() }).toEqual({ ran: 0, speed: 0 });
    loop.setSpeed(100);
    host.clock += 250;
    expect(loop.pump()).toBe(100);
  });

  it('a speed sent for a stop still ahead runs there', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    const paused = loop.pauseAt(5, 7);
    loop.setSpeed(100, 7);
    host.clock += 1000;
    loop.pump();
    await paused;
    expect({ ticks: host.ticks, speed: loop.getSpeed() }).toEqual({ ticks: 5, speed: 0 });
  });

  it('is there without another tick when something else ran the town to the stop', async () => {
    const host = fakeHost();
    const loop = new PacedLoop(host);
    loop.setSpeed(10);
    const paused = loop.pauseAt(5);
    host.ticks = 5;
    host.clock += 1000;
    expect(loop.pump()).toBe(0);
    await paused;
    expect({ ticks: host.ticks, speed: loop.getSpeed() }).toEqual({ ticks: 5, speed: 0 });
  });

  it('is part of the worker API: a caller runs the town to a tick and learns where it stands', async () => {
    init(3);
    expect(setSpeed(100)).toBe(100);
    const paused = pauseAt(12);
    fastForward(12);
    workerClock.pump();
    expect(await paused).toBe(12);
    expect(workerClock.getSpeed()).toBe(0);
    await expect(pauseAt(11)).rejects.toThrow(RangeError);
  });

  it('the router says which tick the town is really on, and holds it there', async () => {
    await handleMessage({ kind: 'init', seed: 3, id: 1 });
    const waiting = handleMessage({ kind: 'pauseAt', toTick: 20, id: 2 });
    await handleMessage({ kind: 'fastForward', toTick: 30, id: 3 });
    workerClock.pump();
    expect(await waiting).toMatchObject({ type: 'pausedResult', tickCount: 30, id: 2 });

    expect(await handleMessage({ kind: 'pauseAt', toTick: 30, id: 4 })).toMatchObject({
      type: 'pausedResult',
      tickCount: 30,
    });
    expect(await handleMessage({ kind: 'setSpeed', speed: 100, toStop: 4, id: 5 })).toMatchObject({
      type: 'speedResult',
      speed: 0,
    });
    expect(await handleMessage({ kind: 'setSpeed', speed: 100, id: 6 })).toMatchObject({
      type: 'speedResult',
      speed: 100,
    });
    await handleMessage({ kind: 'setSpeed', speed: 0, id: 7 });
  });

  it('the router answers pauseAt once the town is there, refuses a tick gone by, and a new world drops the stop', async () => {
    await handleMessage({ kind: 'init', seed: 3, id: 1 });
    await handleMessage({ kind: 'fastForward', toTick: 20, id: 2 });
    expect(await handleMessage({ kind: 'pauseAt', toTick: 20, id: 3 })).toMatchObject({
      type: 'pausedResult',
      tickCount: 20,
      id: 3,
    });
    for (const toTick of [19, 20.5, '30', undefined]) {
      expect(await handleMessage({ kind: 'pauseAt', toTick, id: 4 })).toMatchObject({ type: 'error', id: 4 });
    }
    const waiting = handleMessage({ kind: 'pauseAt', toTick: 50, id: 5 });
    await handleMessage({ kind: 'init', seed: 4, id: 6 });
    expect(await waiting).toMatchObject({ type: 'error', id: 5 });
  });
});
