/**
 * Storehouses and cellars (BRIEF Storage): the yard and the stores have a
 * capacity that limits what the town keeps, haulers carry goods from the yard
 * into them, a cellar slows rot for what lies in it, and the goods burn, fall
 * and are saved with the building.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import simData from '../../data/sim.json';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Building } from '../../src/sim/building.js';
import { storageProject } from '../../src/sim/council-storage.js';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import type { Entity } from '../../src/sim/ecs.js';
import { Hauling, HaulJob, ItemPile, sendOnTrip, storeTrip, type HaulKind } from '../../src/sim/haul.js';
import { HomeStock } from '../../src/sim/home-stock.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';
import { Stockpile, unitKg } from '../../src/sim/storage.js';
import { FoodSystem } from '../../src/sim/systems/food.js';
import { stoneworkOf } from '../../src/sim/systems/stonework.js';
import { storeRoomsOf } from '../../src/sim/systems/stores.js';
import { applyDisasterEffects, burnBuildingAt, strikeDisaster } from '../../src/sim/town-disasters.js';
import { placeBuilding, startRepair } from '../../src/sim/town-projects.js';
import { Movement, Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { setFoodPool, withFoodPool } from '../food-pool.js';

const world = generateWorld(42);
const YARD_KG = simData.storage.stockpileYard.capacityKg;
const SUMMER = 90 * TICKS_PER_DAY;

let town: Settlement;
beforeEach(() => {
  town = new Settlement(42, world);
});

const run = (ticks: number, s = town): void => {
  for (let i = 0; i < ticks; i++) s.tick();
};

/** Live `days`, or until `done`, with the yard kept about half empty: each day
 *  the logs that would fill it are taken away. */
function runWithRoomyYard(days: number, done = (): boolean => false): void {
  const rooms = storeRoomsOf(town);
  for (let i = 0; i < days * TICKS_PER_DAY && !done(); i++) {
    if (i % 60 === 0) town.economy.withdraw('log', Math.max(0, rooms.yardKg() - YARD_KG * 0.6) / unitKg('log'));
    town.tick();
  }
  expect(rooms.yardFullness()).toBeLessThan(simData.storeKeeping.yardFullShare);
}

/** A finished `typeId` near the camp, in use. */
function stand(
  typeId: 'storehouse' | 'cellar',
  dx = 4,
  dy = 4,
): { entity: Entity; stock: Stockpile; at: { x: number; y: number } } {
  const at = { x: town.camp.x + dx, y: town.camp.y + dy };
  placeBuilding(town, typeId, at);
  const [entity, building] = [...town.world.query(Building)].at(-1)!;
  building.state = 'active';
  storeRoomsOf(town).openAndClose();
  return { entity, stock: town.world.getComponent(entity, Stockpile)!, at };
}

/** Everything the town has: its books, and what haulers have on their backs. */
function quantityOf(id: string, s = town): number {
  let carried = 0;
  for (const [entity, v] of s.world.query(Villager)) {
    const trip = storeTrip(s.world, entity);
    if (trip?.good === id && trip.carrying)
      carried += v.inventory.reduce((sum, i) => sum + (i.type === id ? i.quantity : 0), 0);
  }
  return carried + s.economy.getStock(id);
}

describe('capacity', () => {
  it('limits what the town keeps: the yard alone, then the yard and a storehouse', () => {
    const rooms = storeRoomsOf(town);
    town.economy.putBack('log', 1_000_000);
    expect(town.economy.storedKg()).toBeCloseTo(YARD_KG, 6);
    const { food } = town.state;
    expect(town.economy.putBack('food', 50)).toBe(0);
    expect(town.state.food).toBe(food);
    const logs = town.economy.getStock('log');

    const { stock } = stand('storehouse');
    town.economy.putBack('log', 1_000_000);
    expect(town.economy.storedKg()).toBeCloseTo(YARD_KG + simData.storage.storehouse.capacityKg, 6);
    expect(town.economy.getStock('log') - logs).toBeCloseTo(simData.storage.storehouse.capacityKg / unitKg('log'), 6);
    // What the full yard could not hold went straight into the storehouse.
    expect(stock.storedWeightKg()).toBeCloseTo(stock.capacityKg, 6);
    expect(rooms.yardKg()).toBeCloseTo(YARD_KG, 6);
  });

  it('leaves the harvest that has no room in the field', () => {
    const harvest = (room: number): number => {
      const s = new Settlement(42, world);
      s.state.farms = 4;
      setFoodPool(s.economy, 100);
      s.clock.ticks = 270 * TICKS_PER_DAY - 1;
      s.previousDay = 269;
      s.economy.putBack('stone', (storeRoomsOf(s).freeKg() - room) / unitKg('stone'));
      const before = s.state.food;
      s.tick();
      return s.state.food - before;
    };
    const whole = harvest(4000);
    expect(whole).toBeGreaterThan(300);
    const squeezed = harvest(100);
    expect(squeezed).toBeGreaterThan(50);
    expect(squeezed).toBeLessThanOrEqual(100 + 1e-6);
  });

  it('is never passed in a town that lives a month with full stores', () => {
    stand('storehouse');
    stand('cellar', -6, 4);
    const rooms = storeRoomsOf(town);
    town.economy.putBack('log', 1_000_000);
    for (let hour = 0; hour < 30 * 24; hour++) {
      run(60);
      expect(town.economy.storedKg()).toBeLessThanOrEqual(rooms.capacityKg() + 1e-6);
      for (const { stock } of rooms.rooms())
        expect(stock.storedWeightKg()).toBeLessThanOrEqual(stock.capacityKg + 1e-6);
      expect(rooms.yardKg()).toBeLessThanOrEqual(YARD_KG + 1e-6);
    }
  });
});

describe('haulers', () => {
  it('carry food from the yard into the cellar on their backs, making and losing none', () => {
    const { entity, stock } = stand('cellar');
    town.clock.ticks = 9 * 60 - 1;
    town.previousDay = 0;
    const before = quantityOf('food');
    let seen: string | null = null;
    let shelvedBy = -1;
    for (let i = 0; i < 6 * 60 && shelvedBy < 0; i++) {
      town.tick();
      for (const [e] of town.world.query(Villager)) {
        const trip = storeTrip(town.world, e);
        if (trip?.carrying) seen = `${trip.good} to the ${trip.store}`;
      }
      if ((stock.stacks.get('food')?.quantity ?? 0) > 0) shelvedBy = i;
    }
    expect(seen).toBe('food to the cellar');
    expect(shelvedBy).toBeGreaterThan(0);
    const homes = town.getHomeStocks().reduce((kg, h) => kg + h.foodKg, 0);
    const onTheWayHome = [...town.world.query(Villager)].reduce(
      (kg, [e, v]) =>
        kg + (storeTrip(town.world, e) ? 0 : v.inventory.reduce((n, i) => n + (i.type === 'food' ? i.quantity : 0), 0)),
      0,
    );
    expect(quantityOf('food') + homes + onTheWayHome).toBeCloseTo(before, 1);
    expect(town.world.getComponent(entity, Stockpile)).toBe(stock);
  });

  it('leave logs in the yard until it is nearly full, then bring them in too', () => {
    const { stock } = stand('storehouse');
    setFoodPool(town.economy, 500);
    runWithRoomyYard(3);
    expect(town.economy.getStock('log')).toBeGreaterThan(40);
    expect(stock.storedWeightKg()).toBeGreaterThan(0);
    expect(stock.stacks.has('log')).toBe(false);
    town.economy.putBack('stone', (YARD_KG * 0.9 - storeRoomsOf(town).yardKg()) / unitKg('stone'));
    run(3 * TICKS_PER_DAY);
    expect((stock.stacks.get('log')?.quantity ?? 0) + (stock.stacks.get('stone')?.quantity ?? 0)).toBeGreaterThan(0);
  });

  it('move what keeps longer in the cold from the storehouse to the cellar, and leave the rest', () => {
    const plain = stand('storehouse').stock;
    const cold = stand('cellar', -6, 4).stock;
    setFoodPool(town.economy, 400);
    plain.stacks.set('food', { quantity: 400, spoilageTicks: 0 });
    town.economy.putBack('hay', 100);
    plain.stacks.set('hay', { quantity: 100, spoilageTicks: 0 });
    const from = new Set<string>();
    for (let i = 0; i < 4 * TICKS_PER_DAY; i++) {
      town.tick();
      for (const [e] of town.world.query(Villager)) {
        const trip = storeTrip(town.world, e);
        if (trip?.good === 'food' && trip.store === 'cellar') from.add(trip.from);
      }
    }
    expect([...from]).toContain('storehouse');
    expect(plain.stacks.get('food')?.quantity ?? 0).toBeLessThan(20);
    expect(cold.stacks.get('food')!.quantity).toBeGreaterThan(250);
    expect(cold.stacks.has('hay')).toBe(false);
  });

  it('pass by a storehouse with no room for one more stone, and fill the next', () => {
    const full = stand('storehouse').stock;
    const empty = stand('storehouse', -6, 4).stock;
    // The sites' material loads would take every pair of hands.
    for (const [job] of [...town.world.query(HaulJob)]) town.world.destroyEntity(job);
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    const shelved = (YARD_KG * 0.6 - unitKg('stone') + 1) / unitKg('stone'); // 4 kg left over
    full.stacks.set('stone', { quantity: shelved, spoilageTicks: 0 });
    town.economy.putBack('stone', shelved + (YARD_KG * 0.9) / unitKg('stone'));
    town.clock.ticks = 9 * 60 - 1;
    town.previousDay = 0;
    town.tick();
    const trips = [...town.world.query(Villager)].flatMap(([e]) => storeTrip(town.world, e) ?? []);
    expect(full.freeCapacityKg()).toBeLessThan(unitKg('stone'));
    expect(empty.freeCapacityKg()).toBe(empty.capacityKg);
    expect(trips.map((t) => t.good)).toContain('stone');
  });

  it('fill homes from the cellar once the yard has no food', () => {
    const { stock } = stand('cellar');
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    setFoodPool(town.economy, 1000);
    stock.stacks.set('food', { quantity: 1000, spoilageTicks: 0 });
    run(TICKS_PER_DAY);
    expect(
      town
        .getHomeStocks()
        .filter((h) => h.residents > 0)
        .every((h) => h.foodKg > 0),
    ).toBe(true);
    expect(stock.stacks.get('food')!.quantity).toBeCloseTo(town.state.food, 6);
  });
});

describe("a load on somebody's back", () => {
  const FULL = 1_000_000;
  let yard: Entity;
  beforeEach(() => {
    yard = town.ensureTownStockpile();
  });

  /** Everyone's hands are free, and the town's goods are 200 kg of food. */
  function clear(): void {
    for (const [job, { assignedVillager }] of [...town.world.query(HaulJob)]) {
      if (assignedVillager !== null) town.world.getComponent(assignedVillager, Hauling)!.jobEntity = null;
      town.world.destroyEntity(job);
    }
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    setFoodPool(town.economy, 200);
  }

  /** A `typeId` on order, with nothing on its way to it. */
  function order(typeId: string): Entity {
    placeBuilding(town, typeId, { x: town.camp.x + 6, y: town.camp.y + 6 });
    clear();
    return [...town.world.query(Building)].at(-1)![0];
  }

  /** The first settler, two tiles from `dest` with `quantity` of `typeId`. */
  function carry(
    typeId: string,
    quantity: number,
    source: Entity,
    dest: Entity,
    kind: HaulKind,
  ): { job: HaulJob; villager: Villager; entity: Entity } {
    const [entity, villager] = [...town.world.query(Villager)][0];
    const jobEntity = town.world.createEntity();
    const job = town.world.addComponent(jobEntity, HaulJob, {
      sourceEntity: source,
      destEntity: dest,
      typeId,
      quantity,
      kind,
    });
    Object.assign(job, { assignedVillager: entity, state: 'carrying', pickedUp: quantity });
    villager.inventory = [{ type: typeId, quantity, weightKg: unitKg(typeId) }];
    town.world.getComponent(entity, Hauling)!.jobEntity = jobEntity;
    const at = town.world.getComponent(dest, Position)!;
    Object.assign(town.world.getComponent(entity, Position)!, { x: at.x + 2, y: at.y });
    return { job, villager, entity };
  }

  function finish(job: HaulJob): void {
    for (let i = 0; i < 5; i++) town.haulSystem.tick(town.world);
    expect(job.state).toBe('delivered');
  }

  it('keeps its room: what comes in meanwhile fills the rest, and all of it is put down', () => {
    const { entity: cellar, stock } = stand('cellar');
    clear();
    const { job } = carry('food', 10, yard, cellar, 'store');
    const rooms = storeRoomsOf(town);
    town.economy.putBack('log', FULL);
    expect(town.economy.storedKg()).toBeCloseTo(rooms.capacityKg() - 10, 6);
    stock.stacks.clear();
    stock.stacks.set('log', { quantity: stock.capacityKg / unitKg('log'), spoilageTicks: 0 });
    finish(job); // the cellar itself is full
    expect(town.state.food).toBeCloseTo(210, 9);
    expect(town.economy.storedKg()).toBeCloseTo(rooms.capacityKg(), 6);
  });

  it.each(['store', 'home'] as const)('comes back to the town when its carrier dies on the way to the %s', (to) => {
    const { entity: cellar } = stand('cellar');
    clear();
    const dest = to === 'store' ? cellar : [...town.world.query(HomeStock, Position)][0][0];
    const { job, villager } = carry('food', 10, yard, dest, to);
    villager.dead = true;
    finish(job);
    expect(town.state.food).toBeCloseTo(210, 9);
    expect(villager.inventory).toEqual([]);
  });

  it.each([
    ['the yard filled up meanwhile', false],
    ['its carrier died', true],
  ])('of stone from the quarry enters the books although %s', (_why, dies) => {
    const { job, villager } = carry('stone', 3, order('quarry'), yard, 'goods');
    town.economy.putBack('log', FULL);
    villager.dead = dies;
    finish(job);
    expect(town.economy.getStock('stone')).toBeCloseTo(3, 9);
    expect(town.economy.storedKg()).toBeCloseTo(YARD_KG, 6);
  });

  it('is not picked up while the stores have no room for it', () => {
    const workplace = order('quarry');
    const [entity] = [...town.world.query(Villager)][0];
    town.economy.putBack('log', FULL);
    const setOff = (): number =>
      town.workLoads.setOff(town.world, { entity, workplace }, yard, { type: 'stone', quantity: 3 });
    expect(setOff()).toBe(0);
    town.economy.withdraw('log', 50);
    expect(setOff()).toBe(3);
  });

  it('leaves its room free when it goes out of the stores to a home', () => {
    clear();
    const rooms = storeRoomsOf(town);
    const free = rooms.freeKg();
    const [home] = [...town.world.query(HomeStock, Position)][0];
    carry('food', 10, yard, home, 'home');
    expect(rooms.freeKg()).toBe(free);
  });

  it('is as large as there is room for, and the quarry rests only without room for one stone', () => {
    const workplace = order('quarry');
    town.world.getComponent(workplace, Building)!.state = 'active';
    const [entity, villager] = [...town.world.query(Villager)][0];
    expect(Math.floor(villager.weightLimitKg / unitKg('stone'))).toBeGreaterThan(1);
    town.economy.putBack('log', (storeRoomsOf(town).freeKg() - 1.5 * unitKg('stone')) / unitKg('log'));
    const resting = (): string | null | undefined => stoneworkOf(town)!.restingBecause(workplace);
    expect(resting()).toBeNull();
    town.workLoads.tick(town.world, [{ entity, workplace }], yard);
    expect(villager.inventory.map(({ type, quantity }) => [type, quantity])).toEqual([['stone', 1]]);
    expect(resting()).toMatch(/resting/); // that stone has the last of the room
  });

  it('is as large as its carrier has strength left for', () => {
    const workplace = order('quarry');
    const [entity, villager] = [...town.world.query(Villager)][0];
    villager.inventory = [{ type: 'log', quantity: 1, weightKg: villager.weightLimitKg - 1.5 * unitKg('stone') }];
    expect(town.workLoads.setOff(town.world, { entity, workplace }, yard, { type: 'stone', quantity: 2 })).toBe(1);
    expect(villager.inventory.at(-1)).toMatchObject({ type: 'stone', quantity: 1, weightKg: unitKg('stone') });
  });

  it('is as large as the ground of the yard has room for, which rests the quarry too', () => {
    const workplace = order('quarry');
    town.world.getComponent(workplace, Building)!.state = 'active';
    const [entity, villager] = [...town.world.query(Villager)][0];
    const ground = town.world.getComponent(yard, Stockpile)!;
    ground.capacityKg = ground.storedWeightKg() + 1.5 * unitKg('stone');
    town.workLoads.tick(town.world, [{ entity, workplace }], yard);
    expect(villager.inventory.map(({ type, quantity }) => [type, quantity])).toEqual([['stone', 1]]);
    expect(stoneworkOf(town)!.restingBecause(workplace)).toMatch(/resting/);
  });

  it('for a building site at night leaves its carrier to walk home to bed, not asleep where it put the load down', () => {
    town.clock.ticks = 60;
    town.previousDay = 0;
    const site = order('woodcutter');
    for (const [, job] of town.world.query(HaulJob)) job.state = 'delivered';
    const sleeper = (): Entity | undefined =>
      [...town.world.query(MindComponent)].find(([e, mind]) => town.isAsleep(e, mind))?.[0];
    for (let i = 0; i < 60 && sleeper() === undefined; i++) town.tick();
    const entity = sleeper()!;
    const [pos, dest] = [town.world.getComponent(entity, Position)!, town.world.getComponent(site, Position)!];
    const bed = [pos.x, pos.y];
    town.world.getComponent(yard, Stockpile)!.stacks.set('log', { quantity: 50, spoilageTicks: 0 });
    sendOnTrip(town.world, entity, { kind: 'goods', sourceEntity: yard, destEntity: site, typeId: 'log', quantity: 1 });
    for (let i = 0; i < 100 && town.world.getComponent(entity, Hauling)!.jobEntity !== null; i++) town.tick();
    expect(pos.distanceTo(dest)).toBeLessThanOrEqual(1);
    const wayHome = Math.abs(bed[0] - pos.x) + Math.abs(bed[1] - pos.y);
    expect(wayHome).toBeGreaterThan(1);
    for (let i = 0; i < wayHome + 10; i++) town.tick();
    expect([pos.x, pos.y]).toEqual(bed);
  });

  it('for a building site does not throw its carrier back on the way it was walking before', () => {
    const { job, entity } = carry('log', 5, yard, order('woodcutter'), 'goods');
    const pos = town.world.getComponent(entity, Position)!;
    const path = Array.from({ length: 12 }, (_, i): [number, number] => [pos.x + i, pos.y]);
    Object.assign(town.world.getComponent(entity, Movement)!, { destination: path.at(-1), path, pathIndex: 4 });
    let [x, y] = [pos.x, pos.y];
    let after = 0;
    for (let i = 0; i < 40 && after < 5; i++) {
      town.tick();
      expect(Math.max(Math.abs(pos.x - x), Math.abs(pos.y - y))).toBeLessThanOrEqual(1);
      [x, y] = [pos.x, pos.y];
      if (job.state === 'delivered') after++;
    }
    expect(after).toBe(5);
  });

  it('for a building site goes back to the yard for the next carrier when its own dies', () => {
    const site = order('woodcutter');
    const pile = town.world.getComponent(site, ItemPile)!;
    pile.stacks.clear();
    town.world.getComponent(yard, Stockpile)!.stacks.clear();
    const { job, villager, entity } = carry('log', 5, yard, site, 'goods');
    villager.dead = true;
    for (let i = 0; i < 60; i++) town.haulSystem.tick(town.world);
    expect(job.assignedVillager).not.toBe(entity);
    expect(pile.quantityOf('log')).toBe(5);
  });
});

describe('the books and the shelves', () => {
  /** 1000 kg of food, `inCellar` of them there, out of reach of a camp fire. */
  function shelve(inCellar: number): Stockpile {
    const { stock } = stand('cellar', 30, 4);
    setFoodPool(town.economy, 1000);
    stock.stacks.set('food', { quantity: inCellar, spoilageTicks: 0 });
    return stock;
  }
  const shelved = (): number => storeRoomsOf(town).held('food');

  it('lose the same food at once to a disaster', () => {
    shelve(1000);
    applyDisasterEffects(town, {
      events: [],
      effects: [{ kind: 'foodLoss', target: 'store', x: 0, y: 0, amount: 300 }],
      burning: new Map(),
      burnt: new Set(),
    });
    expect(town.state.food).toBeCloseTo(700, 9);
    expect(shelved()).toBeCloseTo(700, 9);
  });

  /** A disaster at the world tile `at` that costs the town `amount` kg of food. */
  function strikeFoodAt(at: { x: number; y: number }, amount: number): void {
    const { gx: x, gy: y } = town.worldToDisaster(at.x, at.y);
    applyDisasterEffects(town, {
      events: [],
      effects: [{ kind: 'foodLoss', target: 'store', x, y, amount }],
      burning: new Map(),
      burnt: new Set(),
    });
  }

  it("lose the food in the store a disaster strikes first, then the rest of the town's", () => {
    const [yardKg, plainKg, coldKg] = [200, 300, 400];
    const plain = stand('storehouse');
    const cold = stand('cellar', -6, 4);
    setFoodPool(town.economy, yardKg + plainKg + coldKg);
    plain.stock.stacks.set('food', { quantity: plainKg, spoilageTicks: 0 });
    cold.stock.stacks.set('food', { quantity: coldKg, spoilageTicks: 0 });
    const lying = (): number[] => [
      storeRoomsOf(town).inYard('food'),
      ...[plain, cold].map(({ stock }) => stock.stacks.get('food')?.quantity ?? 0),
    ];
    strikeFoodAt({ x: cold.at.x + 1, y: cold.at.y }, 150); // any tile of the cellar
    expect(lying()).toEqual([200, 300, 250]);
    strikeFoodAt(plain.at, 350);
    expect(lying()).toEqual([150, 0, 250]);
    strikeFoodAt({ x: town.camp.x + 40, y: town.camp.y }, 100); // nothing stands there
    expect(lying()).toEqual([50, 0, 250]);
    strikeFoodAt(cold.at, 1e6);
    expect([town.state.food, ...lying()]).toEqual([0, 0, 0, 0]);
  });

  it('are one count: the food in the state cannot be written', () => {
    expect(() => Object.assign(town.state, { food: 5 })).toThrow(TypeError);
    town.economy.putBack('food', 5);
    expect(town.state.food).toBe(town.economy.getStock('food'));
    expect(town.economy.getStocks().get('food')).toBe(town.state.food);
  });

  it("lose the same food at once to the day's meals", () => {
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    shelve(1000);
    for (const [, home] of town.world.query(HomeStock)) home.foodKg = 0;
    town.state.population = 500;
    new FoodSystem().onDay(town.buildContext());
    expect(town.state.food).toBeLessThan(999);
    expect(shelved()).toBeCloseTo(town.state.food, 9);
  });

  it('lose a quarter of the food in the yard to a camp fire, and none in the cellar', () => {
    const cellar = shelve(0);
    const strikeFire = () => strikeDisaster(town, 'fire', { x: town.camp.x, y: town.camp.y });
    strikeFire(); // the cellar catches while it is empty, so the next fire is the camp's
    cellar.stacks.set('food', { quantity: 600, spoilageTicks: 0 });
    expect(strikeFire()).toMatchObject({ type: 'fire', x: town.camp.x - 1, y: town.camp.y - 1 });
    expect(town.state.food).toBeCloseTo(900, 9);
    expect(shelved()).toBe(600);
  });

  it('give out the food pool by the same call as any other good', () => {
    shelve(1000);
    expect(town.economy.withdraw('food', 100)).toBe(100);
    expect(town.state.food).toBeCloseTo(900, 9);
    expect(shelved()).toBeCloseTo(900, 9);
  });

  it.each(['full', 'plain'])('agree after a load of a %s save whose shelves hold more than its books', (kind) => {
    shelve(1000);
    const state = structuredClone(kind === 'full' ? town.saveState() : town.getState());
    town = new Settlement(42, world);
    town.setState(withFoodPool(state, 400));
    expect(shelved()).toBeCloseTo(400, 9);
    state.economy.stocks = state.economy.stocks.filter(([id]) => id !== 'food');
    town.setState(state);
    expect(shelved()).toBe(0);
  });

  it('agree after a day of rot: the shelves hear of every good the books lost', () => {
    const economy = new EconomySystem(
      1,
      new Map([
        ['milk', 50],
        ['grain', 80],
        ['log', 20],
        ['food', 100],
      ]),
    );
    const before = economy.getStocks();
    const heard = new Map(before);
    economy.keepIn({
      freeKg: () => Infinity,
      putAway: (_id, quantity) => quantity,
      held: () => 0,
      settle: (id) => heard.set(id, economy.getStock(id)),
    });
    economy.tick(TICKS_PER_DAY, 1, 0, true, 0, FULL_TABLE);
    for (const id of ['milk', 'grain']) expect(economy.getStock(id), id).toBeLessThan(before.get(id)!);
    expect(economy.getStock('food')).toBe(100); // rots before the day's meals, not here
    expect(heard).toEqual(economy.getStocks());
  });

  it('agree when the economy alone takes over other books', () => {
    shelve(1000);
    town.economy.setState(withFoodPool(town.getState(), 400).economy);
    expect([town.state.food, shelved()]).toEqual([400, 400]);
  });
});

describe('a workshop in a town piled over its capacity', () => {
  it('loses nothing of what it makes', () => {
    town = new Settlement(42, world, { settlers: 0 });
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    town.economy.setBuildingCounts(new Map([['charcoalKiln', 1]]));
    town.economy.staffedBy(() => 1); // a town of nobody, but for its charcoal burner
    town.economy.putBack('log', (YARD_KG * 1.5) / unitKg('log'), 'pile');
    const logs = town.economy.getStock('log');
    const { inputs, outputQuantity } = simData.economy.recipes.find((r) => r.outputId === 'charcoal')!;
    const table = { onRations: () => false, hasYearInStore: () => true, grainWantedKg: () => 0 };
    for (let t = 1; t < TICKS_PER_DAY; t++) town.economy.tick(t, 0, 50, false, 0, table);
    const used = logs - town.economy.getStock('log');
    expect(used).toBeGreaterThan(0);
    expect(town.economy.getStock('charcoal')).toBeCloseTo((used / inputs.log!) * outputQuantity, 6);
  });
});

describe('which store is cold', () => {
  const { storehouse, cellar } = simData.storage;
  afterEach(() => {
    storehouse.coldStorage = false;
    cellar.coldStorage = true;
  });

  it('is read from data/sim.json by the economy, the board and the council', () => {
    const lost = (typeId: string): number => {
      const economy = new EconomySystem(1);
      economy.addBuilding(typeId);
      return economy.foodPoolSpoilageKg(1000, 1);
    };
    const costs = new Map([
      ['storehouse', 1],
      ['cellar', 1],
    ]);
    const ordered = (id: string): string | undefined =>
      storageProject({ id, severity: 1, reasons: [] }, costs)?.projectId;
    const [warm, cold] = [lost('storehouse'), lost('cellar')];
    expect(cold).toBeLessThan(warm);
    storehouse.coldStorage = true;
    cellar.coldStorage = false;
    expect([lost('storehouse'), lost('cellar')]).toEqual([cold, warm]);
    expect([ordered('storage-rot'), ordered('storage-full')]).toEqual(['storehouse', 'cellar']);

    const saves = (): number => town.getBoardKnowledge().storage!.cellarSavesKgPerMonth;
    placeBuilding(town, 'cellar', { x: town.camp.x + 4, y: town.camp.y + 4 });
    expect(saves()).toBeGreaterThan(0);
    placeBuilding(town, 'storehouse', { x: town.camp.x - 6, y: town.camp.y + 4 }); // the cold one is on its way
    expect(saves()).toBe(0);
  });
});

describe('spoilage', () => {
  /** Kilograms of food left of 400 after ten summer days in `place`. */
  function left(place: 'yard' | 'storehouse' | 'cellar'): number {
    town = new Settlement(42, world, { settlers: 0 });
    town.clock.ticks = SUMMER;
    town.previousDay = 90;
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    town.economy.removeAnimals(1e6);
    setFoodPool(town.economy, 400);
    if (place !== 'yard') stand(place).stock.stacks.set('food', { quantity: 400, spoilageTicks: 0 });
    run(10 * TICKS_PER_DAY);
    return town.state.food;
  }

  it('is slower in a cellar than in a storehouse or the yard', () => {
    const [yard, storehouse, cellar] = [left('yard'), left('storehouse'), left('cellar')];
    const rate = simData.economy.foodPoolSpoilagePerDay[1];
    const kept = (perDay: number): number => 400 * (1 - perDay) ** 10;
    expect(yard).toBeCloseTo(kept(rate), 1);
    expect(storehouse).toBeCloseTo(kept(rate), 1);
    expect(cellar).toBeCloseTo(kept(rate * simData.economy.foodPoolCellarMultiplier), 1);
    expect(cellar).toBeGreaterThan(storehouse);
  });

  it('the council hears no more is saved by a cellar than there is to save', () => {
    const saves = (): number => town.getBoardKnowledge().storage!.cellarSavesKgPerMonth;
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    expect(saves()).toBe(0);
    town.economy.putBack('milk', 10);
    expect(saves()).toBeGreaterThan(0);
    expect(saves()).toBeLessThan(10 * unitKg('milk'));
    stand('cellar'); // empty: it takes the milk, a second one would save nothing
    expect(saves()).toBe(0);
  });

  it('a cellar chills only what lies in it', () => {
    town.clock.ticks = SUMMER;
    const { stock } = stand('cellar');
    setFoodPool(town.economy, 1500);
    stock.stacks.set('food', { quantity: 500, spoilageTicks: 0 });
    const rate = simData.economy.foodPoolSpoilagePerDay[1];
    expect(town.economy.foodPoolSpoilageKg(town.state.food - town.economy.inStores('food'), 1)).toBeCloseTo(
      1000 * rate,
      9,
    );
  });
});

describe('a store lost', () => {
  it('to fire takes what lay in it, once, and leaves the yard alone', () => {
    const { stock, at } = stand('storehouse');
    setFoodPool(town.economy, 1000);
    stock.stacks.set('food', { quantity: 300, spoilageTicks: 0 });
    stock.stacks.set('grain', { quantity: 50, spoilageTicks: 0 });
    const grain = town.economy.getStock('grain');
    burnBuildingAt(town, at);
    burnBuildingAt(town, { x: at.x + 1, y: at.y });
    expect(town.state.food).toBeCloseTo(700, 9);
    expect(town.economy.getStock('grain')).toBeCloseTo(grain - 50, 9);
    expect(stock.storedWeightKg()).toBe(0);
  });

  it('keeps repair materials out of the goods it stores', () => {
    const { entity, stock, at } = stand('storehouse');
    setFoodPool(town.economy, 500);
    runWithRoomyYard(5); // the materials ordered with the site are all in
    const building = town.world.getComponent(entity, Building)!;
    Object.assign(building, { state: 'damaged', condition: 0.3 });
    expect(startRepair(town, at)).toBe(true);
    runWithRoomyYard(20, () => building.state !== 'damaged');
    expect(building.state).toBe('active');
    expect(stock.stacks.has('log')).toBe(false);
  });

  it('to ruin takes its goods and its room', () => {
    const { entity, stock } = stand('storehouse');
    setFoodPool(town.economy, 1000);
    stock.stacks.set('food', { quantity: 300, spoilageTicks: 0 });
    town.world.getComponent(entity, Building)!.state = 'ruin';
    storeRoomsOf(town).openAndClose();
    expect(town.state.food).toBeCloseTo(700, 9);
    expect(storeRoomsOf(town).capacityKg()).toBe(YARD_KG);
  });
});

describe('a save', () => {
  it('keeps what lies in each store and the haulers on their way', () => {
    stand('storehouse');
    stand('cellar', -6, 4);
    town.clock.ticks = 9 * 60 - 1;
    town.previousDay = 0;
    const hauling = () => [...town.world.query(Villager)].some(([e]) => storeTrip(town.world, e)?.carrying);
    for (let i = 0; i < 5 * 60 && !hauling(); i++) town.tick();
    expect(hauling()).toBe(true);
    const state = structuredClone(town.getState());
    run(5 * 60);
    const shelves = (s: Settlement) =>
      storeRoomsOf(s)
        .rooms()
        .map(({ stock }) => [stock.type, stock.capacityKg, stock.coldStorage, Math.round(stock.storedWeightKg())]);
    expect(shelves(town).some(([, , , kg]) => (kg as number) > 0)).toBe(true);

    const loaded = new Settlement(42, world);
    loaded.setState(structuredClone(town.getState()));
    expect(shelves(loaded)).toEqual(shelves(town));
    const again = new Settlement(42, world);
    again.setState(state);
    expect(again.getState().construction!.hauls).toEqual(state.construction!.hauls);
  });

  it('plays on from the full save as the town it was saved from', () => {
    stand('storehouse');
    stand('cellar', -6, 4);
    run(2 * TICKS_PER_DAY);
    const loaded = new Settlement(42, world);
    loaded.setState(structuredClone(town.saveState()));
    run(2 * TICKS_PER_DAY);
    run(2 * TICKS_PER_DAY, loaded);
    expect(loaded.getState()).toEqual(town.getState());
  });

  describe('names what each haul is for', () => {
    type Saved = ReturnType<Settlement['getState']>;
    type SavedHaul = { kind?: unknown; household?: unknown };
    const plain = { take: () => town.getState(), hauls: (s: Saved) => s.construction!.hauls as SavedHaul[] };
    const full = {
      take: () => town.saveState(),
      hauls: (s: Saved) => s.live!.world.components.haulJob.map(([, job]) => job as SavedHaul),
    };
    const kinds = (s: Settlement): string[] => [...s.world.query(HaulJob)].map(([, job]) => job.kind);

    beforeEach(() => {
      const { entity: cellar } = stand('cellar');
      const yard = town.ensureTownStockpile();
      const [home] = [...town.world.query(HomeStock, Position)][0];
      const people = [...town.world.query(Villager)];
      const trips = [
        ['food', yard, home, 'home'],
        ['clothing', yard, yard, 'coat'],
        ['food', yard, cellar, 'store'],
      ] as const;
      for (const [i, [typeId, sourceEntity, destEntity, kind]] of trips.entries()) {
        const jobEntity = town.world.createEntity();
        const job = town.world.addComponent(jobEntity, HaulJob, {
          sourceEntity,
          destEntity,
          typeId,
          quantity: 1,
          kind,
        });
        job.assignedVillager = people[i][0];
        town.world.getComponent(people[i][0], Hauling)!.jobEntity = jobEntity;
      }
      expect(new Set(kinds(town))).toEqual(new Set(['goods', 'home', 'coat', 'store']));
    });

    it.each([
      ['plain', plain],
      ['full', full],
    ] as const)('in a %s save, also one from before it did', (_what, { take, hauls }) => {
      const before = kinds(town);
      const older = (haul: SavedHaul): void => {
        haul.household = haul.kind !== 'goods';
        delete haul.kind;
      };
      for (const change of [(): void => undefined, older]) {
        const state = structuredClone(take());
        hauls(state).forEach(change);
        const loaded = new Settlement(42, world);
        loaded.setState(state);
        expect(kinds(loaded)).toEqual(before);
      }
    });

    it.each([
      ['plain', plain],
      ['full', full],
    ] as const)('and a %s save with one nobody knows is refused', (_what, { take, hauls }) => {
      const state = structuredClone(take());
      hauls(state)[0].kind = 'stroll';
      expect(() => new Settlement(42, world).setState(state)).toThrow(/stroll/);
    });
  });

  it.each(['the yard', 'a site', 'a store'])('is refused when %s holds goods nobody knows', (where) => {
    stand('storehouse');
    town.ensureTownStockpile();
    const state = structuredClone(town.getState());
    const { stockpile, buildings } = state.construction!;
    const gold: [string, { quantity: number; spoilageTicks: number }] = ['gold', { quantity: 5, spoilageTicks: 0 }];
    if (where === 'the yard') stockpile!.stacks.push(gold);
    else if (where === 'a site') buildings[0].pile = [gold];
    else buildings[0].store = [gold];
    expect(() => new Settlement(42, world).setState(state)).toThrow(/gold/);
  });

  it.each([
    ['unknown good on a shelf', 'stockpile', ['gold', { quantity: 5, spoilageTicks: 0 }], /gold/],
    ['unknown good in a pile', 'itemPile', ['gold', { quantity: 5, spoilageTicks: 0 }], /gold/],
    ['negative stack', 'stockpile', ['grain', { quantity: -5, spoilageTicks: 0 }], /quantity/],
    ['stack of text', 'stockpile', ['grain', { quantity: 'lots', spoilageTicks: 0 }], /quantity/],
  ] as const)('a full save is refused for an %s', (_what, component, entry, named) => {
    town.ensureTownStockpile();
    placeBuilding(town, 'woodenHouse', { x: town.camp.x + 4, y: town.camp.y + 4 });
    const site = [...town.world.query(Building)].at(-1)![0];
    if (!town.world.hasComponent(site, ItemPile)) town.world.addComponent(site, ItemPile);
    const state = structuredClone(town.saveState());
    const stacks = state.live!.world.components[component][0][1] as { stacks: { $map: unknown[] } };
    stacks.stacks.$map.push(entry);
    expect(() => new Settlement(42, world).setState(state)).toThrow(named);
  });

  it.each([
    ['goods', { typeId: 'gold' }, /gold/],
    ['home', { typeId: 'log' }, /home/],
    ['coat', { typeId: 'food' }, /coat/],
    ['store', { typeId: 'gold' }, /gold/],
    ['store', { destEntity: 999999 }, /store/],
    ['home', { quantity: -1 }, /quantity/],
    ['home', { assignedVillager: null }, /nobody/],
  ] as const)('a full save is refused for a %s haul with %o', (kind, wrong, named) => {
    const yard = town.ensureTownStockpile();
    const { entity: cellar } = stand('cellar');
    const [person] = [...town.world.query(Villager)][0];
    const jobEntity = town.world.createEntity();
    const typeId = kind === 'coat' ? 'clothing' : 'food';
    const destEntity = kind === 'store' ? cellar : yard;
    town.world.addComponent(jobEntity, HaulJob, {
      sourceEntity: yard,
      destEntity,
      typeId,
      quantity: 1,
      kind,
    }).assignedVillager = person;
    town.world.getComponent(person, Hauling)!.jobEntity = jobEntity;
    const state = structuredClone(town.saveState());
    const [, saved] = state.live!.world.components.haulJob.find(([entity]) => entity === jobEntity)!;
    Object.assign(saved as object, wrong);
    expect(() => new Settlement(42, world).setState(state)).toThrow(named);
  });

  it('is refused when a house is said to store goods', () => {
    placeBuilding(town, 'woodenHouse', { x: town.camp.x + 4, y: town.camp.y + 4 });
    const state = town.getState();
    state.construction!.buildings[0].store = [['food', { quantity: 5, spoilageTicks: 0 }]];
    expect(() => new Settlement(42, world).setState(state)).toThrow(/stores no goods/);
  });
});
