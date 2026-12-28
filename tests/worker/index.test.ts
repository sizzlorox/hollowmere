import { describe, it, expect } from 'vitest';
import {
  init,
  tick,
  renderState,
  state,
  hitVillager,
  save,
  load,
  world,
  triggerDisaster,
  disasterEvents,
  getDeathsByCause,
} from '../../src/worker/index.js';
import type { DeathCause } from '../../src/sim/needs.js';

describe('worker init/tick: re-init edge case and invalid input', () => {
  it('resets the tick counter on re-initialization', () => {
    init();
    expect(tick()).toBe(1);
    expect(tick()).toBe(2);
    init(); // new world / reset must restart the clock
    expect(tick()).toBe(1); // not 3: previous run must not leak
    expect(state().tickCount).toBe(1);
  });

  it('rejects an invalid seed', () => {
    expect(() => init(NaN as unknown as number)).toThrow(TypeError);
    expect(() => init(Infinity as unknown as number)).toThrow(TypeError);
    expect(() => init('42' as unknown as number)).toThrow(TypeError);
    expect(() => init(-1)).toThrow(TypeError);
    expect(() => init(1.5)).toThrow(TypeError);
  });

  it('accepts zero and large positive integer seeds', () => {
    init(0);
    expect(tick()).toBe(1);
    init(2147483647);
    expect(tick()).toBe(1);
    expect(state().tickCount).toBe(1);
  });

  it('rejects an invalid config', () => {
    expect(() => init(1, 'not an object' as unknown as object)).toThrow(TypeError);
    expect(() => init(1, null as unknown as object)).toThrow(TypeError);
    expect(() => init(1, 42 as unknown as object)).toThrow(TypeError);
  });

  it('accepts a valid seed and config and resets state', () => {
    init(7, { foo: 1 });
    expect(tick()).toBe(1);
    init(7, { foo: 1 });
    expect(tick()).toBe(1);
    expect(state().tickCount).toBe(1);
  });
});
describe('worker renderState: renderer feed contract', () => {
  it('returns villagers with positions and live stocks', () => {
    init(42);
    const s = renderState();
    expect(s.population).toBeGreaterThan(0);
    expect(s.food).toBeGreaterThan(0);
    expect(s.villagers.length).toBe(s.population);
    expect(s.tickCount).toBe(0);
    for (const v of s.villagers) {
      expect(typeof v.id).toBe('number');
      expect(typeof v.name).toBe('string');
      expect(typeof v.x).toBe('number');
      expect(typeof v.y).toBe('number');
      expect(typeof v.action).toBe('string');
      expect(typeof v.direction).toBe('number');
      expect(typeof v.dead).toBe('boolean');
    }
  });

  it('advances tickCount each tick and keeps villagers positioned', () => {
    init(42);
    const before = renderState();
    expect(before.tickCount).toBe(0);
    tick();
    const after = renderState();
    expect(after.tickCount).toBe(1);
    expect(after.population).toBe(before.population);
    expect(after.villagers.length).toBe(before.villagers.length);
    for (const v of after.villagers) {
      expect(typeof v.x).toBe('number');
      expect(typeof v.y).toBe('number');
    }
  });
});
describe('worker hitVillager: click-to-inspect hit results', () => {
  it('finds the villager at a tile and misses elsewhere', () => {
    init(42);
    const s = renderState();
    expect(s.population).toBeGreaterThan(0);
    const v = s.villagers[0];
    const found = hitVillager(v.x, v.y);
    expect(found).toBeDefined();
    const hit = s.villagers.find((x) => x.id === found);
    expect(hit).not.toBeUndefined();
    expect(hit!.x).toBe(v.x);
    expect(hit!.y).toBe(v.y);
    expect(hitVillager(v.x + 999, v.y + 999)).toBeUndefined();
  });
});
describe('worker disaster menu: triggerDisaster and save/load', () => {
  it('triggerDisaster fire reduces food and records a disaster event', () => {
    init(42);
    const before = state().tickCount;
    const event = triggerDisaster('fire');
    expect(event.type).toBe('fire');
    expect(event.tick).toBe(before);
    expect(event.foodLost).toBeGreaterThan(0);
    expect(disasterEvents()).toHaveLength(1);
    expect(disasterEvents()[0]).toBe(event);
  });
  it('triggerDisaster non-fire types record a DisasterEvent of that type', () => {
    init(42);
    for (const type of [
      'storm',
      'cold',
      'disease',
      'famine',
      'flood',
      'wolf',
      'blight',
      'livestock',
      'accident',
    ] as const) {
      const event = triggerDisaster(type);
      expect(event.type).toBe(type);
      expect(event.tick).toBe(state().tickCount);
    }
    const events = disasterEvents();
    expect(events).toHaveLength(9);
    expect(events.map((e) => e.type)).toEqual([
      'storm',
      'cold',
      'disease',
      'famine',
      'flood',
      'wolf',
      'blight',
      'livestock',
      'accident',
    ]);
  });

  it('load() brings back the disasters of the save and none that came after it', async () => {
    init(42);
    tick();
    const fire = structuredClone(triggerDisaster('fire'));
    const bytes = await save();
    triggerDisaster('storm');

    await load(bytes);
    expect(disasterEvents()).toEqual([fire]);
    init(7);
    await load(bytes);
    expect(disasterEvents()).toEqual([fire]);

    // The next one joins the log behind it.
    const flood = triggerDisaster('flood');
    expect(disasterEvents()).toEqual([fire, flood]);
  });

  it('load() of a save from before the log was in it starts a clean one', async () => {
    init(42);
    triggerDisaster('fire');
    const old = await editedSave(await save(), (file) => {
      expect(file.systems).toHaveProperty('debug-disasters');
      delete file.systems['debug-disasters'];
    });
    await load(old);
    expect(disasterEvents()).toEqual([]);
  });

  it('load() rejects a malformed disaster log and keeps the running one', async () => {
    init(42);
    const fire = structuredClone(triggerDisaster('fire'));
    const bytes = await save();
    const spoilers: Array<(row: Record<string, unknown>) => void> = [
      (row) => (row.type = 'dragon'),
      (row) => (row.tick = 'yesterday'),
      (row) => delete row.description,
      (row) => (row.foodLost = null),
      (row) => (row.x = 'here'),
    ];
    for (const spoil of spoilers) {
      const broken = await editedSave(bytes, (file) => spoil(file.systems['debug-disasters'][0]));
      await expect(load(broken)).rejects.toThrow(/disaster log/);
      expect(disasterEvents()).toEqual([fire]);
    }
  });

  it('re-init after load starts a clean disaster log', async () => {
    init(42);
    triggerDisaster('fire');
    expect(disasterEvents()).toHaveLength(1);
    init(7);
    expect(disasterEvents()).toHaveLength(0);
  });
  it('load() rejects a save with a negative worldSeed and leaves the world untouched', async () => {
    init(42);
    tick();
    triggerDisaster('fire');
    expect(disasterEvents()).toHaveLength(1);
    const before = state();

    const tampered = await tamperedWorldSeed(await save(), -1);

    // A corrupted save must fail atomically: nothing is restored and the
    // world is left exactly as it was.
    await expect(load(tampered)).rejects.toThrow(/seed/);
    expect(disasterEvents()).toHaveLength(1);
    expect(state().tickCount).toBe(before.tickCount);
    expect(world().seed).toBe(42);
    // The next save must not carry the rejected seed.
    expect(await worldSeedFromSave(await save())).toBe(42);
  });

  it('load() rejects a save with a non-integer worldSeed and leaves the world untouched', async () => {
    init(42);
    tick();
    triggerDisaster('fire');
    expect(disasterEvents()).toHaveLength(1);
    const before = state();

    const tampered = await tamperedWorldSeed(await save(), 1.5);

    await expect(load(tampered)).rejects.toThrow(/seed/);
    expect(disasterEvents()).toHaveLength(1);
    expect(state().tickCount).toBe(before.tickCount);
    expect(world().seed).toBe(42);
    expect(await worldSeedFromSave(await save())).toBe(42);
  });
});

describe('worker getDeathsByCause: all 16 death causes', () => {
  const EXPECTED_CAUSES: DeathCause[] = [
    'starvation',
    'cold',
    'thirst',
    'health',
    'oldAge',
    'infant',
    'fire',
    'disease',
    'famine',
    'storm',
    'flood',
    'wolf',
    'blight',
    'livestock',
    'accident',
    'other',
  ];

  it('returns a key for every DeathCause, all zeroed on a fresh world', () => {
    init(42);
    const deaths = getDeathsByCause();
    expect(Object.keys(deaths).sort()).toEqual([...EXPECTED_CAUSES].sort());
    for (const cause of EXPECTED_CAUSES) {
      expect(deaths[cause]).toBe(0);
    }
  });

  it('keeps all 16 keys after ticks and disaster deaths', () => {
    init(7);
    tick();
    tick();
    const deaths = getDeathsByCause();
    expect(Object.keys(deaths).sort()).toEqual([...EXPECTED_CAUSES].sort());
    expect(Object.keys(deaths).length).toBe(16);
  });
});

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes).body!.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The save with `edit` applied to its JSON. */
async function editedSave(bytes: Uint8Array, edit: (file: any) => void): Promise<Uint8Array> {
  const json = JSON.parse(new TextDecoder().decode(await gunzip(bytes)));
  edit(json);
  return gzip(new TextEncoder().encode(JSON.stringify(json)));
}

function tamperedWorldSeed(bytes: Uint8Array, worldSeed: number): Promise<Uint8Array> {
  return editedSave(bytes, (file) => (file.worldSeed = worldSeed));
}

async function worldSeedFromSave(bytes: Uint8Array): Promise<number> {
  const json = JSON.parse(new TextDecoder().decode(await gunzip(bytes)));
  return json.worldSeed as number;
}

describe('worker module split: index re-exports the feature modules', () => {
  it('index exposes the same bindings as handlers, render-state, save and lifecycle', async () => {
    const index = await import('../../src/worker/index.js');
    const handlers = await import('../../src/worker/handlers.js');
    const renderStateMod = await import('../../src/worker/render-state.js');
    const saveMod = await import('../../src/worker/save.js');
    const saveVersions = await import('../../src/worker/save-versions.js');
    const lifecycle = await import('../../src/worker/lifecycle.js');
    expect(index.init).toBe(lifecycle.init);
    expect(index.tick).toBe(lifecycle.tick);
    expect(index.registerSystem).toBe(lifecycle.registerSystem);
    expect(index.getState).toBe(handlers.getState);
    expect(index.triggerDisaster).toBe(handlers.triggerDisaster);
    expect(index.renderState).toBe(renderStateMod.renderState);
    expect(index.hitVillager).toBe(renderStateMod.hitVillager);
    expect(index.save).toBe(saveMod.save);
    expect(index.load).toBe(saveMod.load);
    expect(index.SAVE_SCHEMA_VERSION).toBe(saveVersions.SAVE_SCHEMA_VERSION);
  });
});

describe('worker router: message dispatch', () => {
  it('replies to init and tick with the request id and a render state', async () => {
    const { handleMessage } = await import('../../src/worker/router.js');
    const initReply = await handleMessage({ kind: 'init', seed: 5, id: 11 });
    expect(initReply).toMatchObject({ type: 'initResult', seed: 5, id: 11 });
    expect((initReply as { ticksPerYear: number }).ticksPerYear).toBeGreaterThan(0);
    const tickReply = await handleMessage({ kind: 'tick', id: 12 });
    expect(tickReply).toMatchObject({ type: 'tickResult', tickCount: 1, id: 12 });
    expect((tickReply as { state: { tickCount: number } }).state.tickCount).toBe(1);
  });

  it('replies with an error for an unknown kind and for a throwing handler', async () => {
    const { handleMessage } = await import('../../src/worker/router.js');
    expect(await handleMessage({ kind: 'nope', id: 3 })).toEqual({
      type: 'error',
      message: 'worker: unknown message kind nope',
      id: 3,
    });
    init(1);
    const bad = await handleMessage({ kind: 'load', bytes: new Uint8Array([1, 2, 3]), id: 4 });
    expect(bad).toMatchObject({ type: 'error', id: 4 });
    expect((bad as { message: string }).message).toMatch(/corrupted save/);
  });

  it('round-trips save then load through messages', async () => {
    const { handleMessage } = await import('../../src/worker/router.js');
    await handleMessage({ kind: 'init', seed: 9 });
    await handleMessage({ kind: 'tick' });
    const saved = (await handleMessage({ kind: 'save', id: 1 })) as { type: string; bytes: Uint8Array };
    expect(saved.type).toBe('saveResult');
    await handleMessage({ kind: 'tick' });
    const loaded = await handleMessage({ kind: 'load', bytes: saved.bytes, id: 2 });
    // The reply carries the loaded world's seed, clock and full render state
    // so the renderer can swap the world in.
    expect(loaded).toMatchObject({ type: 'loadResult', id: 2, seed: 9, tickCount: 1 });
    expect((loaded.state as { trees: { full: boolean } }).trees.full).toBe(true);
    expect(state().tickCount).toBe(1);
  });

  it('attachWorkerBridge posts replies from a worker-like global and is a no-op without one', async () => {
    const { attachWorkerBridge } = await import('../../src/worker/router.js');
    expect(attachWorkerBridge({})).toBe(false);
    const posted: unknown[] = [];
    let listener: ((e: { data: unknown }) => Promise<void>) | undefined;
    const fake = {
      postMessage: (m: unknown): void => {
        posted.push(m);
      },
      addEventListener: (_t: string, l: (e: { data: unknown }) => Promise<void>): void => {
        listener = l;
      },
    };
    expect(attachWorkerBridge(fake)).toBe(true);
    await listener!({ data: { kind: 'init', seed: 2, id: 'a' } });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'initResult', id: 'a' });
  });
});
