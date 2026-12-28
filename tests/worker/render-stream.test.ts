import { describe, it, expect } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import {
  StreamDecoder,
  StreamEncoder,
  streamRenderState,
  type RenderAnimal,
  type RenderVillager,
  type SimRenderState,
} from '../../src/worker/render-state.js';

/**
 * The render stream sends villagers and animals as diffs against what the
 * client already has. Decoding every packet in order must rebuild exactly the
 * state the worker built, or the renderer draws the wrong town.
 */
function villager(id: number, x: number, extra: Partial<RenderVillager> = {}): RenderVillager {
  return {
    id,
    name: `v${id}`,
    sex: 'female',
    ageYears: 20,
    dead: false,
    x,
    y: 0,
    prevX: x,
    prevY: 0,
    action: 'idle',
    direction: 0,
    ...extra,
  };
}
function animal(id: number, x: number): RenderAnimal {
  return { id, species: 'deer', x, y: 1, state: 'graze', direction: 0 };
}
function state(villagers: RenderVillager[], animals: RenderAnimal[], tickCount = 0): SimRenderState {
  return {
    tickCount,
    season: 0,
    year: 0,
    month: 0,
    dayOfMonth: 0,
    timeOfDay: 0,
    population: villagers.length,
    food: 0,
    climate: { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 },
    villagers,
    buildings: [],
    animals,
    trees: { full: false, tiles: [] },
    fires: [],
    fields: [],
    roads: [],
    wind: { dx: 0, dy: 0 },
  };
}

describe('render stream diffs', () => {
  it('rebuilds every state of a live 60-villager town exactly, tick by tick', () => {
    init(42, { settlers: 60 });
    const encoder = new StreamEncoder();
    const decoder = new StreamDecoder();
    let fullBytes = 0;
    let sentBytes = 0;
    for (let t = 0; t < 400; t++) {
      if (t > 0) tick();
      const s = streamRenderState();
      const packet = encoder.encode(s, t === 0);
      expect(decoder.decode(structuredClone(packet))).toEqual(s);
      if (t > 0) {
        fullBytes += JSON.stringify(s).length;
        sentBytes += JSON.stringify(packet).length;
      }
    }
    // Most villagers and animals stand still most ticks: the stream is far smaller.
    expect(sentBytes).toBeLessThan(fullBytes * 0.5);
  });

  it('sends only changed entries, and the id order only when it changes', () => {
    const encoder = new StreamEncoder();
    const decoder = new StreamDecoder();
    decoder.decode(encoder.encode(state([villager(1, 0), villager(2, 5)], [animal(9, 3)]), true));

    const moved = encoder.encode(state([villager(1, 0), villager(2, 6, { prevX: 5 })], [animal(9, 3)]), false);
    expect('villagers' in moved).toBe(false);
    if (!('villagerDelta' in moved)) throw new Error('expected a delta packet');
    expect(moved.villagerDelta.changed.map((v) => v.id)).toEqual([2]);
    expect(moved.villagerDelta.ids).toBeUndefined();
    expect(moved.animalDelta.changed).toEqual([]);
    expect(decoder.decode(moved).villagers.map((v) => v.x)).toEqual([0, 6]);

    // A birth and a death: membership changes, so the order travels.
    const next = state([villager(2, 6), villager(3, 1)], [animal(9, 3), animal(10, 4)]);
    const changed = encoder.encode(next, false);
    if (!('villagerDelta' in changed)) throw new Error('expected a delta packet');
    expect(changed.villagerDelta.ids).toEqual([2, 3]);
    expect(changed.villagerDelta.changed.map((v) => v.id)).toEqual([2, 3]);
    expect(changed.animalDelta.ids).toEqual([9, 10]);
    expect(decoder.decode(changed)).toEqual(next);
  });

  it('a full packet resets both ends, so a new world never inherits the old one', () => {
    const encoder = new StreamEncoder();
    const decoder = new StreamDecoder();
    decoder.decode(encoder.encode(state([villager(1, 0)], []), true));
    decoder.decode(encoder.encode(state([villager(1, 4)], []), false));
    const fresh = state([villager(1, 0), villager(7, 7)], [animal(1, 1)]);
    const packet = encoder.encode(fresh, true);
    expect('villagers' in packet).toBe(true);
    expect(decoder.decode(packet)).toEqual(fresh);
  });

  it('refuses a delta before any full packet', () => {
    const encoder = new StreamEncoder();
    encoder.encode(state([villager(1, 0)], []), true);
    const delta = encoder.encode(state([villager(1, 2)], []), false);
    expect(() => new StreamDecoder().decode(delta)).toThrow(/full/);
  });
});
