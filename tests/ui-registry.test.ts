import { describe, it, expect } from 'vitest';
import {
  registry,
  ObserverUI,
  type ObserverSystem,
  type ObserverContext,
} from '../src/ui/observer.js';
import type { SimBindings } from '../src/ui/types.js';

function bindings(): SimBindings {
  return {
    init: () => ({ ticksPerYear: 518_400 }),
    tick: () => 0,
    getState: () => ({ tickCount: 0, food: 0, genealogy: [] }),
    world: () => {
      throw new Error('world: not used');
    },
    villagers: () => [],
    villager: () => undefined,
    tile: () => undefined,
    ecologyState: () => ({} as never),
    climateSnapshot: () => ({} as never),
    chronicle: () => [],
    disasterEvents: () => [],
    yearlyRecords: () => [],
    triggerDisaster: () => ({
      type: 'fire',
      tick: 0,
      description: '',
      foodLost: 0,
      populationLost: 0,
    }),
    save: async () => new Uint8Array(0),
    load: async () => {},
  } as unknown as SimBindings;
}

class RecordingSystem implements ObserverSystem {
  readonly name = 'test-recording';
  renderCalls = 0;
  mountCalls = 0;
  onMount(_ctx: ObserverContext): void {
    this.mountCalls++;
  }
  render(_ctx: ObserverContext): void {
    this.renderCalls++;
  }
}

describe('Observer registry', () => {
  it('exposes a registry with systems and registerSystem', () => {
    expect(Array.isArray(registry.systems)).toBe(true);
    expect(typeof registry.registerSystem).toBe('function');
  });

  it('rejects null, undefined, and non-object systems', () => {
    expect(() => registry.registerSystem(null as never)).toThrow();
    expect(() => registry.registerSystem(undefined as never)).toThrow();
    expect(() => registry.registerSystem('not a system' as never)).toThrow();
    expect(() => registry.registerSystem(42 as never)).toThrow();
  });

  it('has the built-in systems registered', () => {
    const names = registry.systems.map((s) => s.name);
    for (const name of ['inspector', 'chronicle', 'overlays', 'controls']) {
      expect(names).toContain(name);
    }
  });

  it('ObserverUI plugs in systems registered into the registry', () => {
    const recording = new RecordingSystem();
    registry.registerSystem(recording);
    const ui = new ObserverUI(bindings());
    // selectVillager drives renderAll, which invokes every system's render.
    ui.selectVillager(1);
    expect(recording.renderCalls).toBeGreaterThan(0);
    expect(registry.systems).toContain(recording);
  });
});
