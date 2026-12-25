/**
 * Storehouses and cellars (BRIEF Storage): the yard and the stores have a
 * capacity that limits what the town keeps, haulers carry goods from the yard
 * into them, a cellar slows rot for what lies in it, and the goods burn, fall
 * and are saved with the building.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import simData from '../../data/sim.json';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Building } from '../../src/sim/building.js';
import type { Entity } from '../../src/sim/ecs.js';
import { HaulJob, storeTrip } from '../../src/sim/haul.js';
import { Settlement } from '../../src/sim/settlement.js';
import { Stockpile, unitKg } from '../../src/sim/storage.js';
import { storeRoomsOf } from '../../src/sim/systems/stores.js';
import { burnBuildingAt } from '../../src/sim/town-disasters.js';
import { placeBuilding, startRepair } from '../../src/sim/town-projects.js';
import { Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';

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
function stand(typeId: 'storehouse' | 'cellar', dx = 4, dy = 4): { entity: Entity; stock: Stockpile; at: { x: number; y: number } } {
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
    if (trip?.good === id && trip.carrying) carried += v.inventory.reduce((sum, i) => sum + (i.type === id ? i.quantity : 0), 0);
  }
  return carried + (id === 'food' ? s.state.food : s.economy.getStock(id));
}

describe('capacity', () => {
  it('limits what the town keeps: the yard alone, then the yard and a storehouse', () => {
    const rooms = storeRoomsOf(town);
    town.economy.putBack('log', 1_000_000);
    expect(rooms.storedKg()).toBeCloseTo(YARD_KG, 6);
    expect(town.economy.takeIn('food', 50)).toBe(0);
    const logs = town.economy.getStock('log');

    const { stock } = stand('storehouse');
    town.economy.putBack('log', 1_000_000);
    expect(rooms.storedKg()).toBeCloseTo(YARD_KG + simData.storage.storehouse.capacityKg, 6);
    expect(town.economy.getStock('log') - logs).toBeCloseTo(simData.storage.storehouse.capacityKg / unitKg('log'), 6);
    // What the full yard could not hold went straight into the storehouse.
    expect(stock.storedWeightKg()).toBeCloseTo(stock.capacityKg, 6);
    expect(rooms.yardKg()).toBeCloseTo(YARD_KG, 6);
  });

  it('leaves the harvest that has no room in the field', () => {
    const harvest = (room: number): number => {
      const s = new Settlement(42, world);
      s.state.farms = 4;
      s.state.food = 100;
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
      expect(rooms.storedKg()).toBeLessThanOrEqual(rooms.capacityKg() + 1e-6);
      for (const { stock } of rooms.rooms()) expect(stock.storedWeightKg()).toBeLessThanOrEqual(stock.capacityKg + 1e-6);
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
    const onTheWayHome = [...town.world.query(Villager)].reduce((kg, [e, v]) => kg + (storeTrip(town.world, e) ? 0 : v.inventory.reduce((n, i) => n + (i.type === 'food' ? i.quantity : 0), 0)), 0);
    expect(quantityOf('food') + homes + onTheWayHome).toBeCloseTo(before, 1);
    expect(town.world.getComponent(entity, Stockpile)).toBe(stock);
  });

  it('leave logs in the yard until it is nearly full, then bring them in too', () => {
    const { stock } = stand('storehouse');
    town.state.food = 500;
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
    town.state.food = 400;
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
    town.state.food = 0;
    const shelved = (YARD_KG * 0.6 - unitKg('stone') + 1) / unitKg('stone'); // 4 kg left over
    full.stacks.set('stone', { quantity: shelved, spoilageTicks: 0 });
    town.economy.enter('stone', shelved + (YARD_KG * 0.9) / unitKg('stone'));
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
    stock.stacks.set('food', { quantity: 1000, spoilageTicks: 0 });
    town.state.food = 1000;
    for (const id of [...town.economy.stockIds()]) town.economy.withdraw(id, 1e9);
    run(TICKS_PER_DAY);
    expect(town.getHomeStocks().filter((h) => h.residents > 0).every((h) => h.foodKg > 0)).toBe(true);
    expect(stock.stacks.get('food')!.quantity).toBeCloseTo(town.state.food, 6);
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
    town.state.food = 400;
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
    town.state.food = 0;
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
    stock.stacks.set('food', { quantity: 500, spoilageTicks: 0 });
    town.state.food = 1500;
    const rate = simData.economy.foodPoolSpoilagePerDay[1];
    expect(town.economy.foodPoolSpoilageKg(town.state.food - town.economy.inStores('food'), 1)).toBeCloseTo(1000 * rate, 9);
  });
});

describe('a store lost', () => {
  it('to fire takes what lay in it, once, and leaves the yard alone', () => {
    const { stock, at } = stand('storehouse');
    town.state.food = 1000;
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
    town.state.food = 500;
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
    town.state.food = 1000;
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
    const shelves = (s: Settlement) => storeRoomsOf(s).rooms().map(({ stock }) => [stock.type, stock.capacityKg, stock.coldStorage, Math.round(stock.storedWeightKg())]);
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

  it('is refused when a house is said to store goods', () => {
    placeBuilding(town, 'woodenHouse', { x: town.camp.x + 4, y: town.camp.y + 4 });
    const state = town.getState();
    state.construction!.buildings[0].store = [['food', { quantity: 5, spoilageTicks: 0 }]];
    expect(() => new Settlement(42, world).setState(state)).toThrow(/stores no goods/);
  });
});
