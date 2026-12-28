import { describe, it, expect } from 'vitest';
import { ObserverUI } from '../src/ui/observer.js';
import { Camera } from '../src/renderer/camera.js';
import type { ClimateSnapshot, EcologyState, SimBindings, World } from '../src/ui/types.js';
import { disasterEvents } from '../src/worker/index.js';
import type { DisasterType } from '../src/sim/disasters.js';

function fakeBindings(): { sim: SimBindings; calls: CallLog } {
  const initCalls: number[] = [];
  let saveCalls = 0;
  const loadCalls: Uint8Array[] = [];
  const disasterCalls: string[] = [];
  const calls: CallLog = {
    get initCalls() {
      return initCalls;
    },
    get saveCalls() {
      return saveCalls;
    },
    get loadCalls() {
      return loadCalls;
    },
    get disasterCalls() {
      return disasterCalls;
    },
  };
  const sim: SimBindings = {
    init: (seed?: number) => {
      initCalls.push(seed ?? 1);
      return { ticksPerYear: 518_400 };
    },
    tick: () => 0,
    getState: () => ({ tickCount: 0, food: 100, genealogy: [] }),
    world: () => ({ seed: 1, width: 256, height: 256, tiles: [] }) as unknown as World,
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
    ecologyState: () => ({ trees: [], animals: [], fish: [] }) as unknown as EcologyState,
    climateSnapshot: () => ({ temperature: 10, precipitation: 0 }) as ClimateSnapshot,
    chronicle: () => [],
    disasterEvents: () => disasterEvents(),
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
    triggerDisaster: (type: DisasterType) => {
      disasterCalls.push(type);
      return { type, tick: 0, description: `Triggered ${type}`, foodLost: 0, populationLost: 0, x: null, y: null };
    },
    save: async () => {
      saveCalls += 1;
      return new Uint8Array([1, 2, 3]);
    },
    load: async (bytes: Uint8Array | ArrayBuffer) => {
      loadCalls.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    },
  };
  return { sim, calls };
}

interface CallLog {
  readonly initCalls: readonly number[];
  readonly saveCalls: number;
  readonly loadCalls: readonly Uint8Array[];
  readonly disasterCalls: readonly string[];
}

describe('Observer UI: new world, save/load, debug disaster menu', () => {
  it('newWorld resets the sim and clears the selection', () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim, new Camera(800, 600));
    ui.selectVillager(3);
    expect(ui.getSelected().kind).toBe('villager');
    ui.newWorld(7);
    expect(calls.initCalls).toEqual([7]);
    expect(ui.getSelected().kind).toBe('none');
  });

  it('newWorld defaults to DEFAULT_SEED', () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim);
    ui.newWorld();
    expect(calls.initCalls).toEqual([42]);
  });

  it('saveWorld delegates to sim.save and returns the bytes', async () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim);
    const bytes = await ui.saveWorld();
    expect(calls.saveCalls).toBe(1);
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('loadWorld delegates to sim.load with the given bytes', async () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim);
    const payload = new Uint8Array([9, 9, 9]);
    await ui.loadWorld(payload);
    expect(calls.loadCalls).toEqual([payload]);
  });

  it('debugTriggerDisaster delegates to sim.triggerDisaster("fire")', () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim);
    const event = ui.debugTriggerDisaster('fire');
    expect(calls.disasterCalls).toEqual(['fire']);
    expect(event.type).toBe('fire');
  });

  it('debugTriggerDisaster delegates to sim.triggerDisaster("storm")', () => {
    const { sim, calls } = fakeBindings();
    const ui = new ObserverUI(sim);
    const event = ui.debugTriggerDisaster('storm');
    expect(calls.disasterCalls).toEqual(['storm']);
    expect(event.type).toBe('storm');
  });
});
