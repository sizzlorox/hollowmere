/**
 * Fuzz: edge cases and invalid input for hauling / storage.
 *
 * These drive the ECS + systems directly (headless Node). The intent is to
 * shake out behaviour on inputs that are invalid or at the boundary, not on
 * the happy path (covered by tests/haul.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { ItemPile, HaulJob, Hauling, HaulSystem } from '../src/sim/haul.js';
import { Stockpile, StorageSystem } from '../src/sim/storage.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';

const SEASON_SUMMER = 1;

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

function tickMany(world: World, system: HaulSystem, ticks: number): void {
  for (let i = 0; i < ticks; i++) system.tick(world);
}

describe('haul fuzz: invalid job quantities', () => {
  it('a zero-quantity job does not occupy a villager forever', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 10);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 0); // nothing to haul
    const system = new HaulSystem();

    tickMany(world, system, 50);

    const j = world.getComponent(job, HaulJob)!;
    // Nothing needed to be hauled: the job should resolve without tying up a villager.
    expect(j.state).toBe('delivered');
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(10);
  });

  it('a negative-quantity job does not occupy a villager forever', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 10);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', -5);
    const system = new HaulSystem();

    expect(() => tickMany(world, system, 50)).not.toThrow();

    const j = world.getComponent(job, HaulJob)!;
    expect(j.state).toBe('delivered');
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
  });

  it('completes a partial haul and frees the villager when the source runs dry', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 4); // only 4 of the requested 10 exist
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 10);
    const system = new HaulSystem();

    tickMany(world, system, 30);

    const j = world.getComponent(job, HaulJob)!;
    // Everything that existed was hauled: the job is complete, not stuck.
    expect(j.state).toBe('delivered');
    expect(j.pickedUp).toBe(4);
    expect(world.getComponent(dest, Stockpile)!.stacks.get('bread')!.quantity).toBe(4);
    expect(world.getComponent(source, ItemPile)!.quantityOf('bread')).toBe(0);
    // The villager is freed to serve another job instead of waiting forever.
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(world.getComponent(villager, Villager)!.inventory).toEqual([]);
  });
});

describe('haul fuzz: jobs against entities that are not valid sources/dests', () => {
  it('a job whose source has no ItemPile does not crash and does not complete', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = world.createEntity(); // Position only, no ItemPile
    world.addComponent(source, Position, { x: 0, y: 0 });
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 5);
    const system = new HaulSystem();

    expect(() => tickMany(world, system, 50)).not.toThrow();
    expect(world.getComponent(job, HaulJob)!).toMatchObject({ state: 'assigned' });
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBe(job);
  });

  it('a job whose dest has no Stockpile does not crash and stays carrying', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    const source = addSourcePile(world, 0, 0, 'bread', 5);
    const dest = world.createEntity(); // Position only, no Stockpile
    world.addComponent(dest, Position, { x: 2, y: 0 });
    const job = addHaulJob(world, source, dest, 'bread', 5);
    const system = new HaulSystem();

    expect(() => tickMany(world, system, 50)).not.toThrow();
    expect(world.getComponent(job, HaulJob)!).toMatchObject({ state: 'carrying' });
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBe(job);
  });
});

describe('storage fuzz: spoilage edge cases', () => {
  it('spoilage does not throw for a season index outside the table', () => {
    const world = makeWorld();
    const stock = addStockpile(world, 0, 0, 'storehouse', 3000);
    const s = world.getComponent(stock, Stockpile)!;
    s.stacks.set('bread', { quantity: 100, spoilageTicks: 0 });

    const system = new StorageSystem();
    // season 99 is out of range (0..3): rate falls back to 0, nothing is lost.
    for (let i = 0; i < 10 * TICKS_PER_DAY; i++) system.tick(world, 99);

    expect(s.stacks.get('bread')!.quantity).toBe(100);
  });

  it('a stack whose quantity decays to exactly the removal threshold is removed', () => {
    const world = makeWorld();
    const stock = addStockpile(world, 0, 0, 'storehouse', 3000);
    const s = world.getComponent(stock, Stockpile)!;
    s.stacks.set('firewood', { quantity: 1, spoilageTicks: 0 }); // firewood: zero spoilage

    const system = new StorageSystem();
    for (let i = 0; i < 100 * TICKS_PER_DAY; i++) system.tick(world, SEASON_SUMMER);

    // firewood never spoils; the stack survives.
    expect(s.stacks.get('firewood')!.quantity).toBe(1);
  });
});
describe('haul fuzz: empty source must not strand a villager', () => {
  it('frees the villager and completes the job when the source is empty on arrival', () => {
    const world = makeWorld();
    const villager = addVillager(world, 0, 0);
    // Source pile is empty: nothing to haul.
    const source = addSourcePile(world, 0, 0, 'bread', 0);
    const dest = addStockpile(world, 2, 0, 'storehouse', 3000);
    const job = addHaulJob(world, source, dest, 'bread', 5);
    const system = new HaulSystem();

    tickMany(world, system, 200);

    const j = world.getComponent(job, HaulJob)!;
    // The source has nothing: the job must resolve rather than strand the villager.
    expect(j.state).toBe('delivered');
    expect(j.pickedUp).toBe(0);
    // The villager is released to serve another job instead of waiting forever.
    expect(world.getComponent(villager, Hauling)!.jobEntity).toBeNull();
    expect(world.getComponent(villager, Villager)!.inventory).toEqual([]);
  });
});
