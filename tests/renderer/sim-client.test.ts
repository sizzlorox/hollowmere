/** The client side of the sim worker: who waits for what, and whose word the speed is. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Renderer } from '../../src/renderer/Renderer.js';
import { createSimClient, type SimClient } from '../../src/renderer/sim-client.js';
import { SimFeed } from '../../src/renderer/sim-feed.js';
import type { Speed } from '../../src/ui/types.js';
import { handleMessage, type WorkerRequest } from '../../src/worker/router.js';

/** A Worker that keeps what it is sent until the test has the sim answer it. */
class HeldWorker {
  static last: HeldWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  readonly inbox: WorkerRequest[] = [];
  constructor() {
    HeldWorker.last = this;
  }
  postMessage(message: WorkerRequest): void {
    this.inbox.push(message);
  }
  say(data: unknown): void {
    this.onmessage?.({ data });
  }
  /** The real sim answers everything in the inbox, in order. */
  async answerAll(): Promise<void> {
    while (this.inbox.length > 0) this.say(await handleMessage(this.inbox.shift()));
  }
  take(kind: string): WorkerRequest {
    const at = this.inbox.findIndex((m) => m.kind === kind);
    expect(at, `a ${kind} request`).toBeGreaterThanOrEqual(0);
    return this.inbox.splice(at, 1)[0];
  }
}

describe('the sim client', () => {
  const speeds: Speed[] = [];
  let client: SimClient;
  let worker: HeldWorker;
  const before = globalThis.Worker;

  beforeEach(async () => {
    speeds.length = 0;
    globalThis.Worker = HeldWorker as unknown as typeof Worker;
    const renderer = { setWorld: () => {} } as unknown as Renderer;
    client = createSimClient(renderer, new SimFeed(), { seed: 3, startSpeed: 0, onSpeed: (s) => speeds.push(s) });
    client.start();
    worker = HeldWorker.last;
    await worker.answerAll();
  });

  afterEach(() => {
    globalThis.Worker = before;
  });

  it('has the chronicle of the moment asked for once a refresh is done, and not before', async () => {
    let done = false;
    const refreshed = client.refresh().then(() => (done = true));
    const entry = { tick: 1, decision: 'Build a well' };
    worker.say({ type: 'chronicleResult', id: worker.take('getChronicle').id, chronicle: [entry] });
    await Promise.resolve();
    expect(done).toBe(false);
    await worker.answerAll();
    await refreshed;
    expect(client.bindings.chronicle()).toEqual([entry]);
  });

  it('shows the pause when the clock stops at a tick', async () => {
    client.bindings.setSpeed!(100);
    const paused = client.pauseAt(500);
    const { id, toTick } = worker.take('pauseAt');
    expect(toTick).toBe(500);
    worker.say({ type: 'speedResult', id: worker.take('setSpeed').id, speed: 100 });
    expect(speeds).toEqual([]);
    worker.say({ type: 'pausedResult', id, tickCount: 500 });
    await paused;
    expect(speeds).toEqual([0]);
  });

  it('keeps the speed a player picks while the word of the pause is on its way', async () => {
    client.bindings.setSpeed!(100);
    const paused = client.pauseAt(500);
    const first = worker.take('setSpeed');
    client.bindings.setSpeed!(10); // the worker has paused by now and takes this after
    worker.say({ type: 'speedResult', id: first.id, speed: 100 });
    worker.say({ type: 'pausedResult', id: worker.take('pauseAt').id, tickCount: 500 });
    await paused;
    worker.say({ type: 'speedResult', id: worker.take('setSpeed').id, speed: 10 });
    expect(speeds.at(-1)).toBe(10);
  });
});
