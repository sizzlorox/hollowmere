/**
 * Storage, hauling and basic food/firewood economy.
 *
 * Acceptance (BRIEF M2): a villager moves an item from a source tile to
 * storage through world space, the item is unavailable while in transit, and
 * spoilage applies while stored (slower in cold storage).
 *
 * These tests drive the ECS + systems directly (headless Node), so they are
 * deterministic and independent of the renderer.
 *
 * Tick timing notes (Manhattan stepping, load/unload on the tick the villager
 * is already at the source/dest at the start of the tick):
 *  - N ticks to walk N tiles; load happens on tick N+1 once at the source.
 *  - Unload happens on the tick after arrival at the destination.
 */

import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { ItemPile, HaulJob, Hauling, HaulSystem, carriedItem } from '../src/sim/haul.js';
import { loadClock, loadMinute, WorkLoadSystem } from '../src/sim/work-loads.js';
import { Stockpile, StorageSystem } from '../src/sim/storage.js';
import { Building } from '../src/sim/building.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { itemType } from '../src/sim/items.js';
import { generateWorld } from '../src/sim/worldgen.js';
import { Settlement } from '../src/sim/settlement.js';
import { Council } from '../src/sim/council.js';
import { buildSiteContext } from '../src/sim/site-context.js';

const SEASON_SUMMER = 1; // index into simData.seasons
const SEASON_WINTER = 3;
const milk = itemType('milk');

function makeWorld(): World {
  return new World();
}

function addVillager(world: World, x: number, y: number): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, Villager, {
    name: 'Test',
    sex: 'male',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
    weightLimitKg: 15,
    home: null,
    workplace: null,
  });
  world.addComponent(e, Hauling);
  world.addComponent(e, Movement);
  return e;
}

function addSourcePile(world: World, x: number, y: number, typeId: string, quantity: number): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, ItemPile, { stacks: { [typeId]: { quantity } } });
  return e;
}

function addStockpile(
  world: World,
  x: number,
  y: number,
  type: 'stockpileYard' | 'storehouse' | 'cellar',
  capacityKg: number,
): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, Stockpile, { type, capacityKg, coldStorage: type === 'cellar' });
  return e;
}

function addHaulJob(world: World, source: number, dest: number, typeId: string, quantity: number): number {
  const e = world.createEntity();
  world.addComponent(e, HaulJob, { sourceEntity: source, destEntity: dest, typeId, quantity });
  return e;
}

function tickBoth(world: World, system: HaulSystem, ticks: number): void {
  for (let i = 0; i < ticks; i++) system.tick(world);
}

function inventoryOf(world: World, villager: number): { type: string; quantity: number }[] {
  const v = world.getComponent(villager, Villager)!;
  return v.inventory.map(({ type, quantity }) => ({ type, quantity }));
}

describe('haul: villager carries an item from source to storage through world space', () => {
  it('picks up at the source, carries in transit, and unloads at the destination', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 5, 0, 'bread', 10); // 5 kg total
    const dest = addStockpile(world, 10, 0, 'storehouse', 3000);
    addHaulJob(world, source, dest, 'bread', 10);
    const system = new HaulSystem();

    const pile = world.getComponent(source, ItemPile)!;
    const stock = world.getComponent(dest, Stockpile)!;

    // Before hauling: bread sits in the source pile, nowhere else.
    expect(pile.quantityOf('bread')).toBe(10);
    expect(stock.stacks.get('bread')?.quantity ?? 0).toBe(0);
    expect(inventoryOf(world, villager)).toEqual([]);

    // 5 ticks to walk (0,0)->(5,0). On tick 6 the villager is already at the
    // source at start of tick, so it loads. After 6 ticks: loaded, in transit.
    tickBoth(world, system, 6);

    // In transit: bread left the source (unavailable), is in the villager's
    // inventory, and has not yet reached storage.
    expect(pile.quantityOf('bread')).toBe(0);
    expect(stock.stacks.get('bread')?.quantity ?? 0).toBe(0);
    expect(inventoryOf(world, villager)).toEqual([{ type: 'bread', quantity: 10 }]);
    expect(world.getComponent(villager, Position)!).toMatchObject({ x: 5, y: 0 });

    // 6 more ticks: walk (5,0)->(10,0) then unload on the tick already at dest.
    tickBoth(world, system, 6);

    // Delivered: bread is in storage, villager's inventory is empty.
    expect(stock.stacks.get('bread')?.quantity).toBe(10);
    expect(inventoryOf(world, villager)).toEqual([]);
    expect(pile.quantityOf('bread')).toBe(0);
  });

  it('tracks the villager moving through intermediate world positions', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 3, 0, 'firewood', 4);
    const dest = addStockpile(world, 6, 0, 'stockpileYard', 3000);
    addHaulJob(world, source, dest, 'firewood', 4);
    const system = new HaulSystem();

    tickBoth(world, system, 1);
    expect(world.getComponent(villager, Position)!.x).toBe(1);

    tickBoth(world, system, 1);
    expect(world.getComponent(villager, Position)!.x).toBe(2);

    tickBoth(world, system, 1);
    expect(world.getComponent(villager, Position)!.x).toBe(3); // at source

    // Load happens on the next tick once already at the source.
    tickBoth(world, system, 1);
    expect(world.getComponent(villager, Position)!.x).toBe(3);
    expect(world.getComponent(source, ItemPile)!.quantityOf('firewood')).toBe(0);
  });

  it('does not teleport: the item sits in the source until the villager arrives', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'log', 2); // villager starts at source
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    addHaulJob(world, source, dest, 'log', 2);
    const system = new HaulSystem();

    // Villager already at source: loads on tick 1.
    system.tick(world);
    expect(world.getComponent(source, ItemPile)!.quantityOf('log')).toBe(0);
    expect(inventoryOf(world, villager).length).toBe(1);

    // 2 ticks to walk (0,0)->(2,0), then one more tick at the dest to unload.
    tickBoth(world, system, 3);
    expect(world.getComponent(dest, Stockpile)!.stacks.get('log')?.quantity).toBe(2);
    expect(inventoryOf(world, villager)).toEqual([]);
  });
});

describe('haul: capacity limits block unloading', () => {
  it('keeps the item in transit when the destination is full', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 2, 0, 'log', 7); // 14 kg, fits the 15 kg limit
    const dest = addStockpile(world, 4, 0, 'storehouse', 10);
    const destStock = world.getComponent(dest, Stockpile)!;
    destStock.stacks.set('log', { quantity: 5, spoilageTicks: 0 }); // 10 kg = full
    addHaulJob(world, source, dest, 'log', 7);
    const system = new HaulSystem();

    // 3 ticks: walk to source (2 tiles), load on the tick already there.
    tickBoth(world, system, 3);
    expect(world.getComponent(source, ItemPile)!.quantityOf('log')).toBe(0);
    expect(inventoryOf(world, villager).length).toBe(1);

    // 3 ticks: walk to dest (2 tiles), then attempt unload which is blocked.
    tickBoth(world, system, 3);
    // Cannot unload: still carrying, storage unchanged (5, not 12).
    expect(destStock.stacks.get('log')?.quantity).toBe(5);
    expect(inventoryOf(world, villager).length).toBe(1);
  });
});

describe('haul: a full destination does not falsely complete the job', () => {
  it('keeps the job in transit when the stockpile has no room', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 2, 0, 'log', 7); // 14 kg
    const dest = addStockpile(world, 4, 0, 'storehouse', 14);
    const destStock = world.getComponent(dest, Stockpile)!;
    destStock.stacks.set('log', { quantity: 7, spoilageTicks: 0 }); // 14 kg = full
    const job = addHaulJob(world, source, dest, 'log', 7);
    const system = new HaulSystem();

    // 3 ticks to walk to source + load, 3 ticks to walk to dest + attempt unload.
    tickBoth(world, system, 6);

    // Unload is blocked: nothing reached the stockpile and nothing left the
    // villager's inventory. The job must stay in transit, not complete.
    expect(destStock.stacks.get('log')?.quantity).toBe(7);
    expect(inventoryOf(world, villager)).toEqual([{ type: 'log', quantity: 7 }]);
    const j = world.getComponent(job, HaulJob)!;
    expect(j.state).toBe('carrying');
    expect(j.assignedVillager).toBe(villager);
    expect(system.completedThisTickCount()).toBe(0);
  });

  it('completes the job once space frees up in the destination', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 2, 0, 'log', 7); // 14 kg
    const dest = addStockpile(world, 4, 0, 'storehouse', 14);
    const destStock = world.getComponent(dest, Stockpile)!;
    destStock.stacks.set('log', { quantity: 7, spoilageTicks: 0 }); // 14 kg = full
    const job = addHaulJob(world, source, dest, 'log', 7);
    const system = new HaulSystem();

    tickBoth(world, system, 6); // blocked at the full destination
    expect(world.getComponent(job, HaulJob)!).toMatchObject({ state: 'carrying' });

    // Consumption frees the full 14 kg of capacity.
    destStock.stacks.delete('log');
    expect(destStock.freeCapacityKg()).toBe(14);

    // The villager is still at the destination: the very next tick unloads.
    tickBoth(world, system, 1);

    expect(destStock.stacks.get('log')?.quantity).toBe(7);
    expect(inventoryOf(world, villager)).toEqual([]);
    expect(world.getComponent(job, HaulJob)!).toMatchObject({
      state: 'delivered',
    });
    // The villager is freed to serve another job.
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(system.completedThisTickCount()).toBe(1);
  });
});

describe('storage: spoilage applies while stored, slowed by cold storage', () => {
  it('bread spoils in a storehouse in summer', () => {
    const world = makeWorld();
    const stock = addStockpile(world, 0, 0, 'storehouse', 3000);
    const s = world.getComponent(stock, Stockpile)!;
    s.stacks.set('bread', { quantity: 100, spoilageTicks: 0 });

    const system = new StorageSystem();
    const ticks = 10 * TICKS_PER_DAY; // 10 days
    for (let i = 0; i < ticks; i++) system.tick(world, SEASON_SUMMER);

    const remaining = s.stacks.get('bread')!.quantity;
    expect(remaining).toBeLessThan(100);
    expect(remaining).toBeGreaterThan(0);
  });

  it('cold storage slows spoilage compared with a storehouse', () => {
    const world = makeWorld();
    const warm = addStockpile(world, 0, 0, 'storehouse', 3000);
    const cold = addStockpile(world, 2, 0, 'cellar', 3000);
    const ws = world.getComponent(warm, Stockpile)!;
    const cs = world.getComponent(cold, Stockpile)!;
    ws.stacks.set('bread', { quantity: 100, spoilageTicks: 0 });
    cs.stacks.set('bread', { quantity: 100, spoilageTicks: 0 });

    const system = new StorageSystem();
    const ticks = 30 * TICKS_PER_DAY; // 30 days of summer
    for (let i = 0; i < ticks; i++) {
      system.tick(world, SEASON_SUMMER);
    }

    const warmRemaining = ws.stacks.get('bread')!.quantity;
    const coldRemaining = cs.stacks.get('bread')!.quantity;
    expect(coldRemaining).toBeGreaterThan(warmRemaining);
    expect(warmRemaining).toBeLessThan(100);
  });

  it.each([
    ['storehouse', 1],
    ['cellar', milk.coldStorageMultiplier],
  ] as const)('milk in a %s loses its share of the day, in one step or minute by minute', (type, cold) => {
    const world = makeWorld();
    const s = world.getComponent(addStockpile(world, 0, 0, type, 3000), Stockpile)!;
    const system = new StorageSystem();
    const leftAfter = (steps: number): number => {
      s.stacks.set('milk', { quantity: 100, spoilageTicks: 0 });
      for (let i = 0; i < steps; i++) system.tick(world, SEASON_SUMMER, TICKS_PER_DAY / steps);
      return s.stacks.get('milk')!.quantity;
    };
    const left = 100 * (1 - milk.spoilagePerDay[SEASON_SUMMER] * cold);
    for (const steps of [1, 2, TICKS_PER_DAY]) expect(leftAfter(steps)).toBeCloseTo(left, 6);
  });

  it('firewood does not spoil (zero spoilage rate)', () => {
    const world = makeWorld();
    const stock = addStockpile(world, 0, 0, 'storehouse', 3000);
    const s = world.getComponent(stock, Stockpile)!;
    s.stacks.set('firewood', { quantity: 500, spoilageTicks: 0 });

    const system = new StorageSystem();
    for (let i = 0; i < 365 * TICKS_PER_DAY; i++) system.tick(world, SEASON_WINTER);

    expect(s.stacks.get('firewood')!.quantity).toBe(500);
  });
});

describe('haul: unknown item types do not halt hauling', () => {
  it('skips a job whose typeId is not in the item registry instead of throwing', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 10);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'nope', 5); // 'nope' is not in sim.json
    const system = new HaulSystem();

    expect(() => tickBoth(world, system, 10)).not.toThrow();
    // No villager can haul an unknown type: the job stays assigned, nothing moves.
    expect(world.getComponent(job, HaulJob)!).toMatchObject({
      state: 'assigned',
      pickedUp: 0,
      assignedVillager: null,
    });
    expect(inventoryOf(world, villager)).toEqual([]);
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(10);
  });
});

describe('storage: unknown stack types do not halt spoilage', () => {
  it('skips stacks whose typeId is not in the item registry instead of throwing', () => {
    const world = makeWorld();
    const stock = addStockpile(world, 0, 0, 'storehouse', 3000);
    const s = world.getComponent(stock, Stockpile)!;
    s.stacks.set('bread', { quantity: 100, spoilageTicks: 0 });
    s.stacks.set('nope', { quantity: 100, spoilageTicks: 0 }); // 'nope' is not in sim.json

    const system = new StorageSystem();
    expect(() => {
      for (let i = 0; i < 10 * TICKS_PER_DAY; i++) system.tick(world, SEASON_SUMMER);
    }).not.toThrow();
    // The known stack still spoils; the unknown stack is left untouched.
    expect(s.stacks.get('bread')!.quantity).toBeLessThan(100);
    expect(s.stacks.get('nope')!.quantity).toBe(100);
  });
});

describe('haul: a job against an empty source completes and frees the villager', () => {
  it('transitions to delivered and releases the villager when nothing was picked up', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 0); // empty pile
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 5);
    const system = new HaulSystem();

    tickBoth(world, system, 20);

    const j = world.getComponent(job, HaulJob)!;
    // Nothing to haul: the job resolves instead of stranding the villager.
    expect(j.state).toBe('delivered');
    expect(j.pickedUp).toBe(0);
    expect(world.getComponent(dest, Stockpile)!.stacks.get('bread')?.quantity ?? 0).toBe(0);
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(0);
    // The villager is released to serve another job instead of waiting forever.
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(world.getComponent(villager, Position)!).toMatchObject({ x: 0, y: 0 });
  });
});
describe('haul: a partial delivery completes when the source runs dry', () => {
  it('transitions to delivered and frees the villager when the source runs dry', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 4); // only 4 of the requested 10 exist
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 10);
    const system = new HaulSystem();

    tickBoth(world, system, 30);

    const j = world.getComponent(job, HaulJob)!;
    // Everything that existed was hauled: the job is complete, not stuck.
    expect(j.state).toBe('delivered');
    expect(j.pickedUp).toBe(4);
    expect(world.getComponent(dest, Stockpile)!.stacks.get('bread')?.quantity).toBe(4);
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(0);
    // The villager is freed to serve another job instead of waiting forever.
    expect(world.getComponent(villager, Position)!).toMatchObject({ x: 2, y: 0 });
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(world.getComponent(villager, Villager)!.inventory).toEqual([]);
  });
  it('still completes when the full quantity is available at the source', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 10);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 10);
    const system = new HaulSystem();

    tickBoth(world, system, 30);

    const j = world.getComponent(job, HaulJob)!;
    expect(j.state).toBe('delivered');
    expect(j.pickedUp).toBe(10);
    expect(world.getComponent(dest, Stockpile)!.stacks.get('bread')?.quantity).toBe(10);
    // The full quantity was delivered: the villager is at the destination
    // and is freed to serve another job.
    expect(world.getComponent(villager, Position)!).toMatchObject({ x: 2, y: 0 });
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
  });
});

describe('storage: unknown stacks must not crash hauling into a stockpile', () => {
  it('unloads into a stockpile that also holds a stale unknown-type stack', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 4);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const destStock = world.getComponent(dest, Stockpile)!;
    destStock.stacks.set('nope', { quantity: 100, spoilageTicks: 0 }); // no item data for 'nope'
    const job = addHaulJob(world, source, dest, 'bread', 4);
    const system = new HaulSystem();

    expect(() => tickBoth(world, system, 10)).not.toThrow();

    const j = world.getComponent(job, HaulJob)!;
    expect(j.state).toBe('delivered');
    expect(destStock.stacks.get('bread')?.quantity).toBe(4);
    expect(destStock.stacks.get('nope')?.quantity).toBe(100);
    // The full quantity was delivered: the villager is at the destination
    // and is freed to serve another job.
    expect(world.getComponent(villager, Position)!).toMatchObject({ x: 2, y: 0 });
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
  });
});
/**
 * Work output (BRIEF: visible chop/dig/carry, goods hauled to stockpiles). A
 * worker standing at its workplace produces a load of that workplace's good
 * and carries it to the town stockpile itself; nothing teleports.
 */
describe('work loads: a worker carries its output to the stockpile', () => {
  function addWorkplace(world: World, x: number, y: number, typeId: string): number {
    const e = world.createEntity();
    world.addComponent(e, Position, { x, y });
    world.addComponent(e, Building, { typeId, state: 'active' });
    return e;
  }

  /** Run `ticks` ticks of work + hauling. The worker counts as at work while
   *  it stands on `jobTile` and is not hauling (what Settlement passes). */
  function runDay(
    world: World,
    worker: number,
    workplace: number,
    jobTile: [number, number],
    stockpile: number,
    ticks: number,
    onTick: (t: number) => void = () => {},
  ): void {
    const work = new WorkLoadSystem();
    const haul = new HaulSystem();
    for (let t = 1; t <= ticks; t++) {
      const pos = world.getComponent(worker, Position)!;
      const hauling = world.getComponent(worker, Hauling)!.jobEntity !== null;
      const atWork = !hauling && pos.x === jobTile[0] && pos.y === jobTile[1];
      const due = loadClock(t) === loadMinute(1);
      work.tick(world, atWork && due ? [{ entity: worker, workplace }] : [], stockpile);
      haul.tick(world);
      onTick(t);
    }
  }

  it('every worker handed over sets off: whose turn it is, the caller has settled', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodcutter');
    const workers = [addVillager(world, 12, 5), addVillager(world, 13, 5)];
    const yard = addStockpile(world, 6, 5, 'stockpileYard', 5000);
    expect(
      new WorkLoadSystem().tick(
        world,
        workers.map((entity) => ({ entity, workplace })),
        yard,
      ),
    ).toEqual(workers);
  });

  it('a woodcutter makes a haul trip within one game day: carry set, walk to stockpile, stockpile rises', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodcutter');
    const worker = addVillager(world, 12, 5);
    const yard = addStockpile(world, 2, 5, 'stockpileYard', 5000);
    const stock = world.getComponent(yard, Stockpile)!;

    let carriedLogsAt: number | null = null;
    let walkedTiles = new Set<string>();
    let deliveredAt: number | null = null;
    runDay(world, worker, workplace, [12, 5], yard, TICKS_PER_DAY, (t) => {
      const inv = inventoryOf(world, worker);
      const pos = world.getComponent(worker, Position)!;
      if (inv.some((i) => i.type === 'log' && i.quantity > 0)) {
        carriedLogsAt ??= t;
        walkedTiles.add(`${pos.x},${pos.y}`);
      }
      if (deliveredAt === null && (stock.stacks.get('log')?.quantity ?? 0) > 0) deliveredAt = t;
    });

    expect(carriedLogsAt, 'the woodcutter never picked up logs').not.toBeNull();
    // It carried the logs across the ground between the job and the yard.
    expect(walkedTiles.size).toBeGreaterThanOrEqual(9);
    expect(deliveredAt).not.toBeNull();
    expect(deliveredAt!).toBeGreaterThan(carriedLogsAt!);
    expect(deliveredAt!).toBeLessThanOrEqual(TICKS_PER_DAY);
    expect(stock.stacks.get('log')!.quantity).toBeGreaterThan(0);
    // The yard holds what was carried: nothing appeared without a trip.
    expect(stock.stacks.get('log')!.quantity).toBeLessThanOrEqual(Math.floor(15 / 2));
  });

  it('marks the carried good while hauling and clears it after unloading', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 8, 0, 'hunterLodge');
    const worker = addVillager(world, 8, 1);
    const yard = addStockpile(world, 0, 1, 'stockpileYard', 5000);
    const seen = new Set<string | null>();
    runDay(world, worker, workplace, [8, 1], yard, TICKS_PER_DAY, () => seen.add(carriedItem(world, worker)));
    expect(seen.has('game')).toBe(true);
    expect(seen.has(null)).toBe(true);
  });

  it('produces nothing while the worker is away from its job', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodcutter');
    const worker = addVillager(world, 30, 30); // never on the job tile
    const yard = addStockpile(world, 2, 5, 'stockpileYard', 5000);
    runDay(world, worker, workplace, [12, 5], yard, TICKS_PER_DAY);
    expect(world.getComponent(yard, Stockpile)!.stacks.get('log')?.quantity ?? 0).toBe(0);
    expect(inventoryOf(world, worker)).toEqual([]);
  });

  it('does not start a load the stockpile has no room for (no hauler stranded at a full yard)', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodcutter');
    const worker = addVillager(world, 12, 5);
    const yard = addStockpile(world, 2, 5, 'stockpileYard', 1); // 1 kg: less than one log
    runDay(world, worker, workplace, [12, 5], yard, TICKS_PER_DAY);
    expect(inventoryOf(world, worker)).toEqual([]);
    expect(world.getComponent(worker, Position)!).toMatchObject({ x: 12, y: 5 });
  });

  it('carries as much of a load as the stockpile has room for, and all of it goes in', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodcutter');
    const worker = addVillager(world, 12, 5);
    const yard = addStockpile(world, 2, 5, 'stockpileYard', 10); // 5 logs; a full load is 7
    const carried = new Set<number>();
    runDay(world, worker, workplace, [12, 5], yard, TICKS_PER_DAY, () => {
      for (const item of inventoryOf(world, worker)) carried.add(item.quantity);
    });
    expect([...carried]).toEqual([5]);
    expect(world.getComponent(yard, Stockpile)!.stacks.get('log')?.quantity).toBe(5);
    expect(inventoryOf(world, worker)).toEqual([]);
  });

  it('a building that makes no good (a house) posts no load', () => {
    const world = makeWorld();
    const workplace = addWorkplace(world, 12, 4, 'woodenHouse');
    const worker = addVillager(world, 12, 5);
    const yard = addStockpile(world, 2, 5, 'stockpileYard', 5000);
    runDay(world, worker, workplace, [12, 5], yard, TICKS_PER_DAY);
    expect(inventoryOf(world, worker)).toEqual([]);
  });
});

describe('work loads in the running settlement', () => {
  it('a woodcutter in a real town carries logs to the town stockpile within a game day of starting work', () => {
    const seed = 1;
    const world = generateWorld(seed);
    const s = new Settlement(seed, world);
    const council = new Council(seed);
    let lastMonth = -1;
    const step = (): void => {
      s.tick();
      const tc = s.getTickCount();
      const month = Math.floor(tc / TICKS_PER_DAY / 30);
      if (month === lastMonth) return;
      lastMonth = month;
      const k = s.getBoardKnowledge();
      for (const d of council.act(tc, k, council.prioritise(council.assess(k), k), buildSiteContext(s, world))) {
        if (d.type === 'project' && d.projectId) s.applyProject(d);
      }
    };
    // Run until a woodcutter works its job (seed 1 orders one in month 2).
    const woodcutterAtWork = (): boolean => s.getVillagers().some((v) => v.workSkill === 'woodcutting' && v.atWork);
    for (let t = 0; t < 90 * TICKS_PER_DAY && !woodcutterAtWork(); t++) step();
    expect(woodcutterAtWork(), 'no woodcutter at work within 90 days of seed 1').toBe(true);

    // Within the next game day: a woodcutter carries logs, and a delivery
    // (carrier stops carrying) raises the stockpile's logs on that tick.
    let carried = false;
    let deliveredRise = 0;
    let prev = new Map(s.getVillagers().map((v) => [v.entity, v.carryingItem]));
    let prevLogs = s.getStockpileGoods().get('log') ?? 0;
    for (let t = 0; t < TICKS_PER_DAY && deliveredRise === 0; t++) {
      step();
      const logs = s.getStockpileGoods().get('log') ?? 0;
      for (const v of s.getVillagers()) {
        if (v.carryingItem === 'log' && v.workSkill === 'woodcutting') carried = true;
        if (prev.get(v.entity) === 'log' && v.carryingItem === null && logs > prevLogs) deliveredRise = logs - prevLogs;
      }
      prev = new Map(s.getVillagers().map((v) => [v.entity, v.carryingItem]));
      prevLogs = logs;
    }
    expect(carried, 'no woodcutter carried logs within a game day').toBe(true);
    expect(deliveredRise).toBeGreaterThan(0);

    // A save taken mid-carry loads with the load still on the hauler's back,
    // and the loaded town delivers it exactly as the continuous run does.
    let carrier: number | undefined;
    for (let t = 0; t < TICKS_PER_DAY && carrier === undefined; t++) {
      step();
      carrier = s.getVillagers().find((v) => v.carryingItem !== null)?.entity;
    }
    expect(carrier, 'nobody was carrying to save mid-haul').toBeDefined();
    const restored = new Settlement(seed, world);
    restored.setState(structuredClone(s.getState()));
    const carriers = (x: Settlement) =>
      x
        .getVillagers()
        .filter((v) => v.carryingItem !== null)
        .map((v) => `${v.name}:${v.carryingItem}`);
    expect(carriers(restored)).toEqual(carriers(s));
    for (let t = 0; t < 120; t++) {
      s.tick();
      restored.tick();
    }
    expect([...restored.getStockpileGoods()]).toEqual([...s.getStockpileGoods()]);
    expect(carriers(restored)).toEqual(carriers(s));
  }, 120_000);

  it('a worker reuses one load job across loads: no entity is created or destroyed per load', () => {
    const world = makeWorld();
    const workplace = world.createEntity();
    world.addComponent(workplace, Position, { x: 12, y: 4 });
    world.addComponent(workplace, Building, { typeId: 'woodcutter', state: 'active' });
    const worker = addVillager(world, 12, 5);
    const yard = addStockpile(world, 6, 5, 'stockpileYard', 5000);
    const work = new WorkLoadSystem();
    const haul = new HaulSystem();
    const jobs = new Set<number>();
    let loads = 0;
    const version0 = world.structureVersion;
    let versionAfterFirst = -1;
    for (let t = 1; t <= 2 * TICKS_PER_DAY; t++) {
      const pos = world.getComponent(worker, Position)!;
      const hauling = world.getComponent(worker, Hauling)!;
      if (hauling.jobEntity !== null) jobs.add(hauling.jobEntity);
      // Walk back to the job tile once unloaded (Settlement's movement does this).
      if (hauling.jobEntity === null && (pos.x !== 12 || pos.y !== 5)) pos.x += Math.sign(12 - pos.x);
      const atWork = hauling.jobEntity === null && pos.x === 12 && pos.y === 5;
      const due = loadClock(t) === loadMinute(1);
      loads += work.tick(world, atWork && due ? [{ entity: worker, workplace }] : [], yard).length;
      if (loads === 1 && versionAfterFirst < 0) versionAfterFirst = world.structureVersion;
      haul.tick(world);
    }
    expect(loads).toBeGreaterThanOrEqual(10);
    expect(jobs.size).toBe(1);
    expect(versionAfterFirst).toBeGreaterThan(version0); // the first load made the job
    expect(world.structureVersion).toBe(versionAfterFirst); // every later load reused it
  });
});

describe('haul and storage wired together each tick', () => {
  it('a villager hauls bread into a storehouse, then the stored bread spoils each season', () => {
    const world = makeWorld();
    addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 10); // 5 kg total
    const dest = addStockpile(world, 3, 0, 'storehouse', 3000);
    addHaulJob(world, source, dest, 'bread', 10);

    const haul = new HaulSystem();
    const storage = new StorageSystem();

    // Villager starts at the source: loads on tick 1, then walks (0,0)->(3,0)
    // and unloads once it reaches the destination.
    for (let i = 0; i < 5; i++) haul.tick(world);

    const stock = world.getComponent(dest, Stockpile)!;
    expect(stock.stacks.get('bread')?.quantity).toBe(10);
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(0);

    // Storage: bread spoils in a storehouse over a summer.
    const before = stock.stacks.get('bread')!.quantity;
    for (let i = 0; i < 10 * TICKS_PER_DAY; i++) storage.tick(world, SEASON_SUMMER);
    const after = stock.stacks.get('bread')!.quantity;
    expect(after).toBeLessThan(before);
    expect(after).toBeGreaterThan(0);
  });
});
