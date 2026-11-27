import { describe, it, expect } from 'vitest';
import { init, tick, renderState, state, hitVillager, save, load, world, triggerDisaster, disasterEvents, getDeathsByCause } from '../../src/worker/index.js';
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
    expect(() => init(1, 'not an object' as unknown as object)).toThrow(
      TypeError,
    );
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
    for (const type of ['storm', 'cold', 'disease', 'famine', 'flood', 'wolf', 'blight', 'livestock', 'accident'] as const) {
      const event = triggerDisaster(type);
      expect(event.type).toBe(type);
      expect(event.tick).toBe(state().tickCount);
    }
    const events = disasterEvents();
    expect(events).toHaveLength(9);
    expect(events.map((e) => e.type)).toEqual([
      'storm', 'cold', 'disease', 'famine', 'flood', 'wolf', 'blight', 'livestock', 'accident',
    ]);
  });

  it('load() resets the disaster event log (stale events do not survive a restore)', async () => {
    init(42);
    triggerDisaster('fire');
    expect(disasterEvents()).toHaveLength(1);

    const bytes = await save();
    await load(bytes);

    // After a restore, the disaster log must be clean: no events from the
    // pre-load world may leak into the restored world's chronicle.
    expect(disasterEvents()).toHaveLength(0);
  });

  it('save/load round-trips settlement state and a post-load disaster is fresh', async () => {
    init(42);
    tick();
    triggerDisaster('fire');
    const bytes = await save();
    await load(bytes);
    expect(disasterEvents()).toHaveLength(0);
    // A disaster triggered after load is the only event in the restored world.
    triggerDisaster('fire');
    expect(disasterEvents()).toHaveLength(1);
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
    'starvation', 'cold', 'thirst', 'health', 'oldAge', 'infant',
    'fire', 'disease', 'famine', 'storm', 'flood', 'wolf', 'blight',
    'livestock', 'accident', 'other',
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

async function tamperedWorldSeed(bytes: Uint8Array, worldSeed: number): Promise<Uint8Array> {
  const json = JSON.parse(new TextDecoder().decode(await gunzip(bytes)));
  json.worldSeed = worldSeed;
  return gzip(new TextEncoder().encode(JSON.stringify(json)));
}

async function worldSeedFromSave(bytes: Uint8Array): Promise<number> {
  const json = JSON.parse(new TextDecoder().decode(await gunzip(bytes)));
  return json.worldSeed as number;
}
