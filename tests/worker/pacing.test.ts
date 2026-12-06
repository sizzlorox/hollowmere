import { describe, it, expect } from 'vitest';
import { BASE_TICKS_PER_SECOND, PacedLoop, TickPacer, type PacedLoopHost } from '../../src/worker/pacing.js';
import { init, tick, getState, state } from '../../src/worker/index.js';
import { handleMessage } from '../../src/worker/router.js';
import { SPEEDS, type Speed } from '../../src/ui/types.js';

/** A fake real-time clock and a counting tick, so a "second" is exact. */
function fakeHost(): PacedLoopHost & { clock: number; ticks: number; advanced: number[] } {
  const host = {
    clock: 0,
    ticks: 0,
    advanced: [] as number[],
    now: () => host.clock,
    tick: () => ++host.ticks,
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
    loop.setSpeed(1);
    host.clock += 500; // owes 30 ticks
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
    const host: PacedLoopHost = { now: () => clock, tick, onAdvanced: () => undefined };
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
