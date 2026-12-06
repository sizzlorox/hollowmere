import { describe, it, expect } from 'vitest';
import { init, tick, getState, registerSystem, fastForward } from '../../src/worker/index.js';
import { handleMessage } from '../../src/worker/router.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

// Fast-forward is how `npm run screenshot` reaches a date: it must be exactly
// the same as ticking one by one (every tick simulated, none skipped).

const SEED = 42;
const TARGET = TICKS_PER_DAY + 37; // crosses a day boundary, ends mid-day

describe('worker fastForward', () => {
  it('reaches the target tick and leaves the same world as ticking one by one', () => {
    init(SEED);
    for (let i = 0; i < TARGET; i++) tick();
    const stepped = getState();

    init(SEED);
    expect(fastForward(TARGET)).toBe(TARGET);
    expect(getState()).toEqual(stepped);
  });

  it('runs every registered onTick hook once per tick', () => {
    let calls = 0;
    registerSystem({ name: 'tick-counter', onTick: () => void calls++ });
    init(SEED);
    calls = 0;
    fastForward(500);
    expect(calls).toBe(500);
  });

  it('is a no-op when the target is not ahead of the current tick', () => {
    init(SEED);
    fastForward(10);
    expect(fastForward(5)).toBe(10);
    expect(fastForward(10)).toBe(10);
  });

  it('rejects a target that is not a non-negative integer', () => {
    init(SEED);
    for (const bad of [-1, 1.5, NaN, Infinity, '10']) {
      expect(() => fastForward(bad as unknown as number)).toThrow(TypeError);
    }
  });

  it('is reachable through the message router and replies with the render state', async () => {
    await handleMessage({ kind: 'init', seed: SEED, id: 1 });
    const reply = await handleMessage({ kind: 'fastForward', toTick: 300, id: 2 });
    expect(reply.type).toBe('fastForwardResult');
    expect(reply.id).toBe(2);
    expect(reply.tickCount).toBe(300);
    expect((reply.state as { tickCount: number }).tickCount).toBe(300);
  });
});
