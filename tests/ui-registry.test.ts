import { describe, it, expect } from 'vitest';
import { registry, ObserverUI, type ObserverSystem, type ObserverContext } from '../src/ui/observer.js';
import {
  inspectorRegistry,
  statisticsRegistry,
  type InspectorHandler,
  type StatisticsProvider,
  type VillagerDetail,
  type TileDetail,
  SELECTION_VILLAGER,
  SELECTION_TILE,
} from '../src/ui/types.js';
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
    villagerPosition: () => null,
    tile: () => undefined,
    animals: () => [],
    animal: () => undefined,
    buildings: () => [],
    building: () => undefined,
    buildingAt: () => undefined,
    treeAt: () => undefined,
    ecologyState: () => ({}) as never,
    climateSnapshot: () => ({}) as never,
    chronicle: () => [],
    disasterEvents: () => [],
    yearlyRecords: () => [],
    getDeathsByCause: () => ({
      starvation: 0,
      cold: 0,
      thirst: 0,
      health: 0,
      oldAge: 0,
      infant: 0,
      fire: 0,
      disease: 0,
      famine: 0,
      storm: 0,
      flood: 0,
      wolf: 0,
      blight: 0,
      livestock: 0,
      accident: 0,
      other: 0,
    }),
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

  function inspectorBindings(): SimBindings {
    return {
      ...bindings(),
      villagers: () => [
        {
          id: 1,
          name: 'Alda',
          sex: 'female',
          ageDays: 720,
          mother: null,
          father: null,
          spouse: null,
          children: [],
          dead: false,
          causeOfDeath: null,
          ageAtDeath: null,
          bornTick: 0,
        },
      ],
      villager: (id: number) =>
        id === 1
          ? {
              id: 1,
              name: 'Alda',
              sex: 'female',
              ageDays: 720,
              mother: null,
              father: null,
              spouse: null,
              children: [],
              dead: false,
              causeOfDeath: null,
              ageAtDeath: null,
              bornTick: 0,
            }
          : undefined,
      tile: (x: number, y: number) =>
        x === 10 && y === 10
          ? {
              x: 10,
              y: 10,
              elevation: 0,
              terrain: 'grass',
              river: false,
              lake: false,
              fertility: 0.5,
              moisture: 0.4,
              forestDensity: 0.1,
              forestAge: 5,
              deposit: 'none',
              meadow: false,
              wildFood: false,
            }
          : undefined,
    } as unknown as SimBindings;
  }

  describe('Inspector registry (types.ts)', () => {
    it('built-in villager and tile handlers resolve through the registry', () => {
      const sim = inspectorBindings();
      const v = inspectorRegistry.buildDetail({
        sim,
        selection: { kind: SELECTION_VILLAGER, id: 1, x: null, y: null },
      });
      expect(v.kind).toBe(SELECTION_VILLAGER);
      const villagerDetail = v.detail as VillagerDetail;
      expect(villagerDetail.name).toBe('Alda');

      const t = inspectorRegistry.buildDetail({
        sim,
        selection: { kind: SELECTION_TILE, id: null, x: 10, y: 10 },
      });
      expect(t.kind).toBe(SELECTION_TILE);
      const tileDetail = t.detail as TileDetail;
      expect(tileDetail.terrain).toBe('grass');
    });

    it('unknown kind returns null detail without throwing', () => {
      const result = inspectorRegistry.buildDetail({
        sim: inspectorBindings(),
        selection: { kind: 'nonexistent-kind', id: 7, x: null, y: null },
      });
      expect(result.kind).toBe('nonexistent-kind');
      expect(result.detail).toBeNull();
    });

    it('a new kind can be registered without editing types.ts', () => {
      const handler: InspectorHandler = {
        kind: 'custom-animal',
        build(_ctx): { species: string; age: number } | null {
          if (_ctx.selection.id === null) return null;
          return { species: 'deer', age: 3 };
        },
      };
      inspectorRegistry.registerHandler(handler);
      expect(inspectorRegistry.findHandler('custom-animal')).toBe(handler);

      const animalResult = inspectorRegistry.buildDetail({
        sim: inspectorBindings(),
        selection: { kind: 'custom-animal', id: 42, x: null, y: null },
      });
      expect(animalResult.kind).toBe('custom-animal');
      const animalDetail = animalResult.detail as { species: string };
      expect(animalDetail.species).toBe('deer');
    });
    it('rejects null, undefined, and non-object inspector handlers', () => {
      expect(() => inspectorRegistry.registerHandler(null as never)).toThrow();
      expect(() => inspectorRegistry.registerHandler(undefined as never)).toThrow();
      expect(() => inspectorRegistry.registerHandler('not a handler' as never)).toThrow();
      expect(() => inspectorRegistry.registerHandler(42 as never)).toThrow();
    });

    it('rejects an inspector handler whose build is not a function', () => {
      expect(() =>
        inspectorRegistry.registerHandler({
          kind: 'animal',
          build: 'not a build function' as never,
        }),
      ).toThrow();
    });
  });

  describe('Statistics registry (types.ts)', () => {
    it('registers providers and looks them up by id', () => {
      const provider: StatisticsProvider = {
        id: 'population',
        label: 'Population',
        gather(_sim): number {
          return 0;
        },
      };
      statisticsRegistry.registerProvider(provider);
      expect(statisticsRegistry.findProvider('population')).toBe(provider);
      expect(statisticsRegistry.findProvider('missing')).toBeUndefined();
    });

    it('rejects null, undefined, and non-object statistics providers', () => {
      expect(() => statisticsRegistry.registerProvider(null as never)).toThrow();
      expect(() => statisticsRegistry.registerProvider(undefined as never)).toThrow();
      expect(() => statisticsRegistry.registerProvider('not a provider' as never)).toThrow();
      expect(() => statisticsRegistry.registerProvider(42 as never)).toThrow();
    });
  });
});
