/** The client side of the sim worker: who waits for what, and whose word the speed is. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Renderer } from '../../src/renderer/Renderer.js';
import { createSimClient, type SimClient } from '../../src/renderer/sim-client.js';
import { SimFeed } from '../../src/renderer/sim-feed.js';
import type { Speed } from '../../src/ui/types.js';
import { workerClock } from '../../src/worker/handlers.js';
import { handleMessage, type WorkerRequest } from '../../src/worker/router.js';

/** A Worker that keeps what it is sent until the test has the sim answer it. */
class HeldWorker {
  static last: HeldWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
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

  it.each([
    [
      'villager',
      'villagerAgent',
      'getVillagerAgent',
      (detail: string) => ({ type: 'villagerAgentResult', agent: detail }),
    ],
    [
      'building',
      'buildingDetail',
      'getBuildingDetail',
      (detail: string) => ({ type: 'buildingDetailResult', building: detail }),
    ],
  ] as const)(
    'has the %s the inspector shows as of the moment asked for, however lately it was read',
    async (_what, read, kind, answer) => {
      client.bindings[read]!(2);
      worker.say({ ...answer('felling a tree 80%'), target: 2, id: worker.take(kind).id });

      const refreshed = client.refresh();
      const asked = worker.take(kind);
      expect(asked.target).toBe(2);
      worker.say({ ...answer('felling a tree 97%'), target: 2, id: asked.id });
      await worker.answerAll();
      await refreshed;
      expect(client.bindings[read]!(2)).toBe('felling a tree 97%');
      expect(worker.inbox).toEqual([]); // fresh: the panel need not ask again
    },
  );

  it('asks for no detail of a world that is gone', async () => {
    client.bindings.villagerAgent!(2);
    client.bindings.init(4);
    await worker.answerAll();
    const refreshed = client.refresh();
    expect(worker.inbox.map((m) => m.kind)).not.toContain('getVillagerAgent');
    await worker.answerAll();
    await refreshed;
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

  it('holds the tick it is at against the speed pressed to get there, and says which tick that is', async () => {
    const at = client.bindings.getState().tickCount;
    const paused = client.pauseAt(at);
    client.bindings.setSpeed!(100);
    await worker.answerAll();
    expect(await paused).toBe(at);
    expect(workerClock.getSpeed()).toBe(0);
    expect(speeds.at(-1)).toBe(0);

    client.bindings.setSpeed!(100); // pressed after the pause: play
    await worker.answerAll();
    expect(workerClock.getSpeed()).toBe(100);
    workerClock.setSpeed(0);
  });

  it('ends every wait when the sim worker dies, and starts none after', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const paused = client.pauseAt(500);
    worker.onerror?.(new Error('out of memory'));
    await expect(paused).rejects.toThrow('sim worker');
    await expect(client.pauseAt(500)).rejects.toThrow('sim worker');
    quiet.mockRestore();
  });

  it('keeps the speed a player picks while the word of the pause is on its way', async () => {
    client.bindings.setSpeed!(100);
    const paused = client.pauseAt(500);
    const first = worker.take('setSpeed');
    client.bindings.setSpeed!(10); // whether the clock takes it is the worker's word, said last
    worker.say({ type: 'speedResult', id: first.id, speed: 100 });
    worker.say({ type: 'pausedResult', id: worker.take('pauseAt').id, tickCount: 500 });
    await paused;
    worker.say({ type: 'speedResult', id: worker.take('setSpeed').id, speed: 10 });
    expect(speeds.at(-1)).toBe(10);
  });
});
