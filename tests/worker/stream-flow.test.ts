import { afterEach, describe, expect, it, vi } from 'vitest';
import { STREAM_WINDOW, StreamFlow } from '../../src/worker/stream-flow.js';

/** A flow whose sends are counted; each send says which state it carried. */
function counted(window = STREAM_WINDOW): { flow: StreamFlow; sent: number[]; state: { n: number } } {
  const sent: number[] = [];
  const state = { n: 0 };
  const flow = new StreamFlow(() => sent.push(state.n), window);
  return { flow, sent, state };
}

describe('StreamFlow: render packets never pile up unread', () => {
  it('sends while under the window, then holds however often the sim advances', () => {
    const { flow, sent, state } = counted(2);
    for (let i = 1; i <= 1000; i++) {
      state.n = i;
      flow.advanced();
    }
    // Nothing was read: only the window's worth went out, not 1000 messages.
    expect(sent).toEqual([1, 2]);
    expect(flow.inFlight).toBe(2);
  });

  it('an ack sends one packet of the latest state when the sim advanced meanwhile', () => {
    const { flow, sent, state } = counted(1);
    state.n = 1;
    flow.advanced();
    for (state.n = 2; state.n <= 50; state.n++) flow.advanced();
    state.n = 50;
    flow.acked();
    // The held packets are not replayed: one send, of the state at ack time.
    expect(sent).toEqual([1, 50]);
    expect(flow.inFlight).toBe(1);
  });

  it('an ack with nothing owed sends nothing (a paused sim stays quiet)', () => {
    const { flow, sent } = counted(1);
    flow.advanced();
    flow.acked();
    flow.acked(); // stray or duplicate ack: never below zero
    expect(sent).toHaveLength(1);
    expect(flow.inFlight).toBe(0);
    flow.advanced();
    expect(sent).toHaveLength(2);
  });

  it('keeps streaming at full rate while every packet is acked', () => {
    const { flow, sent } = counted(2);
    for (let i = 0; i < 100; i++) {
      flow.advanced();
      flow.acked();
    }
    expect(sent).toHaveLength(100);
  });

  it('rejects a window below one', () => {
    expect(() => new StreamFlow(() => {}, 0)).toThrow(RangeError);
  });
});

describe('worker bridge: the clock stops posting when the main thread stops reading', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts at most STREAM_WINDOW tickResults until the main thread acks', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { attachWorkerBridge } = await import('../../src/worker/router.js');
    const posted: { type?: string }[] = [];
    let listener: ((e: { data: unknown }) => Promise<void>) | undefined;
    attachWorkerBridge({
      postMessage: (m: unknown): void => {
        posted.push(m as { type?: string });
      },
      addEventListener: (_t: string, l: (e: { data: unknown }) => Promise<void>): void => {
        listener = l;
      },
    });
    await listener!({ data: { kind: 'init', seed: 3, id: 1 } });
    await listener!({ data: { kind: 'setSpeed', speed: 100, id: 2 } });
    const ticks = (): number => posted.filter((m) => m.type === 'tickResult').length;

    // Two seconds of clock at 100x: ~120 pumps that each advance the sim.
    await vi.advanceTimersByTimeAsync(2000);
    expect(ticks()).toBe(STREAM_WINDOW);

    // The main thread reads one: exactly one more goes out, of the current state.
    await listener!({ data: { kind: 'streamAck' } });
    expect(ticks()).toBe(STREAM_WINDOW + 1);
    // An ack is not a request: it gets no reply of its own.
    expect(posted.filter((m) => m.type === 'error')).toEqual([]);

    // Reading every packet as it arrives keeps the stream flowing.
    for (let i = 0; i < 10; i++) {
      await listener!({ data: { kind: 'streamAck' } });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(ticks()).toBeGreaterThanOrEqual(STREAM_WINDOW + 1 + 10);
    await listener!({ data: { kind: 'setSpeed', speed: 0, id: 3 } });
  });
});

describe('StreamFlow: a send that throws', () => {
  it('does not use up a window slot, so later packets still go out', () => {
    let fail = true;
    let sent = 0;
    const flow = new StreamFlow(() => {
      if (fail) throw new Error('tick failed');
      sent++;
    }, 1);
    expect(() => flow.advanced()).toThrow();
    expect(flow.inFlight).toBe(0);
    fail = false;
    flow.advanced();
    expect(sent).toBe(1);
  });
});
