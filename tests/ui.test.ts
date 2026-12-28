import { describe, it, expect } from 'vitest';
import {
  init,
  tick,
  getState,
  villagers,
  villager,
  tile,
  ecologyState,
  climateSnapshot,
  chronicle,
  disasterEvents,
  yearlyRecords,
  triggerDisaster,
  save,
  load,
  villagerPosition,
  animals,
  animal,
  buildings,
  building,
  buildingAt,
  treeAt,
} from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';
import { Camera } from '../src/renderer/camera.js';
import { ObserverUI, SPEEDS, OVERLAY_IDS, DEFAULT_SEED, TICKS_PER_YEAR } from '../src/ui/observer.js';
import { MAX_STEP_TICKS, type SimBindings, type VillagerDetail, type TileDetail } from '../src/ui/types.js';

function bindings(): SimBindings {
  return {
    init,
    tick,
    getState: () => getState(),
    world: () => {
      throw new Error('world: not used by ui tests');
    },
    villagers,
    villager,
    villagerPosition,
    tile,
    animals,
    animal,
    buildings,
    building,
    buildingAt,
    treeAt,
    ecologyState,
    climateSnapshot,
    chronicle,
    disasterEvents,
    yearlyRecords,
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
    triggerDisaster,
    save,
    load,
  };
}

// Cost (docs/devlog/04-test-budget.md): one worker year of seed 42 is ~20 s. Thirteen
// tests used to simulate that same year each (~4.5 min). Now it is simulated once and
// saved, and each test restores that world through the worker's own save/load, so every
// test still starts from an identical, fresh one-year-old world.
const ONE_YEAR_SEED = 42;
let oneYearBytes: Uint8Array | undefined;

/** Put the worker in seed 42's world after one year (simulated once, then loaded). */
async function oneYearWorld(): Promise<void> {
  if (oneYearBytes === undefined) {
    init(ONE_YEAR_SEED);
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      tick();
    }
    oneYearBytes = await save();
  }
  init(ONE_YEAR_SEED);
  await load(oneYearBytes);
  expect(getState().tickCount).toBe(TICKS_PER_YEAR);
}

describe('Observer UI: inspector', () => {
  it('shows full detail for a selected villager', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    const all = ui.villagers();
    expect(all.length).toBeGreaterThan(0);
    const first = all[0];
    ui.selectVillager(first.id);
    const detail = ui.inspector();
    expect(detail.kind).toBe('villager');
    const v = detail.detail as VillagerDetail;
    expect(v).not.toBeNull();
    expect(v.id).toBe(first.id);
    expect(v.name).toBe(first.name);
    expect(v.ageYears).toBeGreaterThan(0);
    expect(v.familyTree).toBeDefined();
    expect(v.lifeHistory.length).toBeGreaterThan(0);
    // Needs/goal/plan are pending in the aggregate sim, not hard errors.
    expect(v.needs).toBeNull();
  });

  it('shows full detail for a selected tile', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    ui.selectTile(10, 10);
    const detail = ui.inspector();
    expect(detail.kind).toBe('tile');
    const t = detail.detail as TileDetail;
    expect(t).not.toBeNull();
    expect(t.x).toBe(10);
    expect(t.y).toBe(10);
    expect(['grass', 'dirt', 'water']).toContain(t.terrain);
    expect(typeof t.fertility).toBe('number');
  });
  it('shows full detail for a selected animal', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    const all = animals();
    const present = all.find((a) => a.count > 0);
    if (present) {
      ui.selectAnimal(present.id);
      const detail = ui.inspector();
      expect(detail.kind).toBe('animal');
      const a = detail.detail;
      expect(a).not.toBeNull();
      expect((a as { readonly species: string }).species).toBe(present.species);
      expect((a as { readonly count: number }).count).toBe(present.count);
    } else {
      ui.selectAnimal(0);
      expect(ui.inspector().detail).toBeNull();
    }
  });

  it('shows full detail for a selected building', () => {
    // One month is enough for the council to place a building site.
    init(42);
    for (let t = 0; t < 43_201; t++) {
      tick();
    }
    const ui = new ObserverUI(bindings());
    const all = buildings();
    const b = all[0];
    if (b) {
      ui.selectBuilding(b.id);
      const detail = ui.inspector();
      expect(detail.kind).toBe('building');
      const d = detail.detail;
      expect(d).not.toBeNull();
      expect((d as { readonly typeId: string }).typeId).toBe(b.typeId);
      expect((d as { readonly x: number }).x).toBe(b.x);
      expect((d as { readonly y: number }).y).toBe(b.y);
    } else {
      ui.selectBuilding(0);
      expect(ui.inspector().detail).toBeNull();
    }
  });

  it('shows full detail for a selected tree', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    let found = false;
    for (let y = 0; y < 64 && !found; y++) {
      for (let x = 0; x < 64 && !found; x++) {
        const t = treeAt(x, y);
        if (t) {
          ui.selectTree(x, y);
          const detail = ui.inspector();
          expect(detail.kind).toBe('tree');
          const d = detail.detail;
          expect(d).not.toBeNull();
          expect((d as { readonly x: number }).x).toBe(x);
          expect((d as { readonly y: number }).y).toBe(y);
          expect(typeof (d as { readonly stage: number }).stage).toBe('number');
          found = true;
        }
      }
    }
    if (!found) {
      ui.selectTree(0, 0);
      expect(ui.inspector().detail).toBeNull();
    }
  });

  it('returns none when nothing is selected', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    const detail = ui.inspector();
    expect(detail.kind).toBe('none');
    expect(detail.detail).toBeNull();
  });

  it('villager picker returns the genealogy records', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    expect(ui.villagers().length).toBeGreaterThan(0);
  });
});

describe('Observer UI: chronicle', () => {
  it('lists council decisions with reasons', () => {
    init(42);
    // One month (43,200 ticks) is enough for the council to run once.
    for (let t = 0; t < 43_201; t++) {
      tick();
    }
    const ui = new ObserverUI(bindings());
    const council = ui.chronicleEntries().filter((e) => e.category === 'council');
    expect(council.length).toBeGreaterThan(0);
    expect(typeof council[0].decision).toBe('string');
    expect(council.every((e) => e.reasons.length > 0)).toBe(true);
    // Dated inside the month that was simulated.
    expect(council.every((e) => e.tick >= 0 && e.tick <= 43_201)).toBe(true);
  });

  it('filters to council only', () => {
    init(42);
    for (let t = 0; t < 43_201; t++) {
      tick();
    }
    const ui = new ObserverUI(bindings());
    ui.setChronicleFilter('council');
    expect(ui.chronicleEntries().every((e) => e.category === 'council')).toBe(true);
    expect(ui.chronicleEntries().length).toBeGreaterThan(0);
  });

  it('filters to disasters only (empty when none triggered)', () => {
    init(42);
    for (let t = 0; t < 43_201; t++) {
      tick();
    }
    const ui = new ObserverUI(bindings());
    ui.setChronicleFilter('disasters');
    expect(ui.chronicleEntries().length).toBe(0);
  });

  it('click-to-jump sets and clears the focus tick', () => {
    init(42);
    const ui = new ObserverUI(bindings());
    ui.jumpTo(1000);
    expect(ui.getFocusTick()).toBe(1000);
    ui.jumpTo(0);
    expect(ui.getFocusTick()).toBe(0);
  });
});

describe('Observer UI: overlays', () => {
  it('opens and closes every overlay without error', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    for (const id of OVERLAY_IDS) {
      expect(ui.overlayActive(id)).toBe(false);
      ui.toggleOverlay(id);
      expect(ui.overlayActive(id)).toBe(true);
      ui.toggleOverlay(id);
      expect(ui.overlayActive(id)).toBe(false);
    }
    expect(ui.allOverlayIds().length).toBe(OVERLAY_IDS.length);
  });
});

describe('Observer UI: controls', () => {
  it('follow camera centres on a world tile', async () => {
    await oneYearWorld();
    const camera = new Camera(960, 640);
    const ui = new ObserverUI(bindings(), camera);
    ui.follow(50, 60);
    const state = ui.cameraState();
    expect(state).not.toBeNull();
    expect(state!.x).toBe(50);
    expect(state!.y).toBe(60);
  });

  it('speed controls advance ticks by the multiplier', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    const before = ui.tickCount();
    ui.setSpeed(10);
    ui.step(1);
    expect(ui.tickCount()).toBe(before + 10);
    ui.setSpeed(0); // paused
    ui.step(1);
    expect(ui.tickCount()).toBe(before + 10);
  });

  it('rejects invalid speed values', () => {
    const ui = new ObserverUI(bindings());
    expect(() => ui.setSpeed(7 as never)).toThrow(RangeError);
  });

  it('lists the registered speed set', () => {
    expect(SPEEDS).toEqual([0, 1, 3, 10, 30, 100]);
  });
});

describe('Observer UI: debug menu', () => {
  it('triggers a fire and records it', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    // All the town's food: a burning house loses its own larder, not the store's.
    const foodInTown = () =>
      ww.settlement!.state.food + (getState().homeStocks ?? []).reduce((kg, h) => kg + h.foodKg, 0);
    const foodBefore = foodInTown();
    const event = ui.debugTriggerDisaster('fire');
    expect(event.type).toBe('fire');
    expect(event.foodLost).toBeGreaterThan(0);
    expect(foodInTown()).toBeCloseTo(foodBefore - event.foodLost, 0);
    const disasters = ui.chronicleEntries().filter((e) => e.category === 'disasters');
    expect(disasters.length).toBeGreaterThan(0);
  });
  it('new world clears disaster events from the previous world', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    ui.debugTriggerDisaster('fire');
    expect(ui.chronicleEntries().filter((e) => e.category === 'disasters').length).toBeGreaterThan(0);
    ui.newWorld(7);
    expect(ui.tickCount()).toBe(0);
    expect(ui.chronicleEntries().filter((e) => e.category === 'disasters')).toEqual([]);
  });
});

describe('Observer UI: save/load', () => {
  it('round-trips world state', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    const bytes = await ui.saveWorld();
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(0);
    const tickBefore = ui.tickCount();
    ui.step(10);
    expect(ui.tickCount()).toBe(tickBefore + 10);
    await ui.loadWorld(bytes);
    expect(ui.tickCount()).toBe(tickBefore);
  });

  it('new world resets the clock and selection', async () => {
    await oneYearWorld();
    const ui = new ObserverUI(bindings());
    ui.step(100);
    ui.selectVillager(1);
    ui.newWorld(7);
    expect(ui.tickCount()).toBe(0);
    ui.step(1);
    expect(ui.tickCount()).toBe(1);
    expect(ui.getSelected().kind).toBe('none');
  });

  it('uses the default seed', () => {
    expect(DEFAULT_SEED).toBe(42);
  });
});
describe('Observer UI: controls — edge cases and invalid input', () => {
  it('rejects a non-finite step count instead of looping forever', () => {
    const ui = new ObserverUI(bindings());
    expect(() => ui.step(Infinity)).toThrow(RangeError);
    expect(() => ui.step(-Infinity)).toThrow(RangeError);
    expect(() => ui.step(NaN)).toThrow(RangeError);
  });

  it('rejects negative and fractional step counts', () => {
    const ui = new ObserverUI(bindings());
    expect(() => ui.step(-1)).toThrow(RangeError);
    expect(() => ui.step(-0.5)).toThrow(RangeError);
    expect(() => ui.step(2.5)).toThrow(RangeError);
  });

  it('advances steps × speed ticks for valid step counts', () => {
    init(42);
    const ui = new ObserverUI(bindings());
    const before = ui.tickCount();
    ui.step(2);
    expect(ui.tickCount()).toBe(before + 2);
    ui.setSpeed(10);
    ui.step(3);
    expect(ui.tickCount()).toBe(before + 2 + 30);
    ui.setSpeed(0); // paused: even a large step count advances nothing
    ui.step(100);
    expect(ui.tickCount()).toBe(before + 32);
  });

  it('step(0) is a no-op at any speed', () => {
    init(42);
    const ui = new ObserverUI(bindings());
    ui.setSpeed(100);
    const before = ui.tickCount();
    ui.step(0);
    expect(ui.tickCount()).toBe(before);
  });
});
describe('Observer UI: chronicle filter validation', () => {
  it('rejects an invalid chronicle filter instead of silently ignoring it', () => {
    const ui = new ObserverUI(bindings());
    expect(() => ui.setChronicleFilter('bogus' as never)).toThrow(RangeError);
    // The filter must remain unchanged after a rejected update.
    expect(ui.getChronicleFilter()).toBe('all');
  });
});

describe('Observer UI: step count cap', () => {
  function countingSim(): { sim: SimBindings; calls: () => number } {
    let calls = 0;
    const sim: SimBindings = {
      init: () => ({ ticksPerYear: 518_400 }),
      tick: () => {
        calls++;
        return 0;
      },
      getState: () => ({ tickCount: 0, food: 0, genealogy: [] }),
      world: () => {
        throw new Error('world: not used');
      },
      villagers: () => [],
      villager: () => undefined,
      tile: () => undefined,
      ecologyState: () => ({}),
      climateSnapshot: () => ({}),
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
    return { sim, calls: () => calls };
  }

  it('rejects a step count that would exceed the per-call tick cap', () => {
    const { sim, calls } = countingSim();
    const ui = new ObserverUI(sim);
    ui.setSpeed(1);
    expect(() => ui.step(MAX_STEP_TICKS + 1)).toThrow(RangeError);
    // No ticks may have run when the step is rejected.
    expect(calls()).toBe(0);
  });

  it('advances exactly the cap at the boundary without throwing', () => {
    const { sim, calls } = countingSim();
    const ui = new ObserverUI(sim);
    ui.setSpeed(1);
    expect(() => ui.step(MAX_STEP_TICKS)).not.toThrow();
    expect(calls()).toBe(MAX_STEP_TICKS);
  });

  it('still advances small step counts normally at any speed', () => {
    const { sim, calls } = countingSim();
    const ui = new ObserverUI(sim);
    ui.setSpeed(10);
    ui.step(3);
    expect(calls()).toBe(30);
    ui.setSpeed(0); // paused: advances nothing regardless of step count
    ui.step(MAX_STEP_TICKS + 1);
    expect(calls()).toBe(30);
  });
});
