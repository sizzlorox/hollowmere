/**
 * How a load gets there (BRIEF "Pathfinding and movement": river impassable
 * without a bridge or ford, roads fast, carrying weight slows walking). A
 * carrier walks like everyone else (movement.ts): round water and buildings,
 * and a haul nobody can walk is given up instead of tried again every minute.
 */
import { describe, it, expect } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { World, type Entity } from '../../src/sim/ecs.js';
import { HaulJob, Hauling, HaulSystem, ItemPile, postTrip, sendOffLoaded } from '../../src/sim/haul.js';
import { MovementSystem } from '../../src/sim/movement.js';
import { CostGrid, type Pt } from '../../src/sim/pathfind.js';
import { Position, tileKey } from '../../src/sim/position.js';
import { Stockpile } from '../../src/sim/storage.js';
import { Movement, Villager } from '../../src/sim/villager.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

const RIVER_X = 8;
const BRIDGE: Pt = [RIVER_X, 14];

/** 20 x 20 of grass, with a river from top to bottom at RIVER_X. */
const riverLand = (): CostGrid =>
  new CostGrid(20, 20, (x) => ({ walkable: x !== RIVER_X, cost: x === RIVER_X ? 0 : 1 }));
const meadow = (cost = 1): CostGrid => new CostGrid(20, 20, () => ({ walkable: true, cost }));

function addCarrier(world: World, [x, y]: Pt): Entity {
  const entity = world.createEntity();
  world.addComponent(entity, Position, { x, y });
  world.addComponent(entity, Villager, {
    name: 'Carrier',
    sex: 'female',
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
    homeTile: [x, y],
  });
  world.addComponent(entity, Hauling);
  world.addComponent(entity, Movement);
  return entity;
}

function addPile(world: World, [x, y]: Pt, logs: number): Entity {
  const entity = world.createEntity();
  world.addComponent(entity, Position, { x, y });
  world.addComponent(entity, ItemPile, { stacks: { log: { quantity: logs } } });
  return entity;
}

function addYard(world: World, [x, y]: Pt): Entity {
  const entity = world.createEntity();
  world.addComponent(entity, Position, { x, y });
  world.addComponent(entity, Stockpile, { type: 'stockpileYard', capacityKg: 5000, coldStorage: false });
  return entity;
}

function addBuilding(world: World, typeId: string, [x, y]: Pt): Entity {
  const entity = world.createEntity();
  world.addComponent(entity, Position, { x, y });
  world.addComponent(entity, Building, { typeId, state: 'active' });
  return entity;
}

/** The scene every test plays: a carrier, logs `from` here `to` there. */
function scene(grid: CostGrid, { from, to, logs = 2 }: { from: Pt; to: Pt; logs?: number }) {
  const world = new World();
  const movement = new MovementSystem(grid);
  const haul = new HaulSystem(null, movement);
  const carrier = addCarrier(world, from);
  const pile = addPile(world, from, logs);
  const yard = addYard(world, to);
  const jobEntity = postTrip(world, {
    kind: 'goods',
    sourceEntity: pile,
    destEntity: yard,
    typeId: 'log',
    quantity: logs,
  });
  const job = world.getComponent(jobEntity, HaulJob)!;
  const pos = world.getComponent(carrier, Position)!;
  /** Run until the job is delivered, or `most` ticks; every tile stood on. */
  const play = (most = 200): Pt[] => {
    const trail: Pt[] = [[pos.x, pos.y]];
    for (let t = 0; t < most && job.state !== 'delivered'; t++) {
      haul.tick(world);
      const [x, y] = trail.at(-1)!;
      expect(Math.abs(pos.x - x) + Math.abs(pos.y - y), `tiles walked at once from ${x},${y}`).toBeLessThanOrEqual(1);
      trail.push([pos.x, pos.y]);
    }
    return trail;
  };
  const logsIn = (entity: Entity): number =>
    (world.getComponent(entity, Stockpile) ?? world.getComponent(entity, ItemPile))!.stacks.get('log')?.quantity ?? 0;
  return { world, movement, haul, carrier, pile, yard, job, pos, play, logsIn };
}

const tilesOf = (trail: readonly Pt[]): string[] => [...new Set(trail.map(String))];

describe('a haul across a river', () => {
  it('goes over the bridge and never enters a water tile', () => {
    const s = scene(riverLand(), { from: [4, 4], to: [13, 4] });
    s.movement.setTile(...BRIDGE, { walkable: true, cost: 0.75 });
    const trail = s.play();
    expect(s.job.state).toBe('delivered');
    expect(s.logsIn(s.yard)).toBe(2);
    expect(tilesOf(trail.filter(([x]) => x === RIVER_X))).toEqual([String(BRIDGE)]);
  });

  it('is left alone while there is no way over, and is done once a bridge opens', () => {
    const s = scene(riverLand(), { from: [4, 4], to: [13, 4] });
    const trail = s.play(50);
    expect(tilesOf(trail)).toEqual(['4,4']);
    expect(s.job).toMatchObject({ state: 'assigned', assignedVillager: null });
    expect(s.world.getComponent(s.carrier, Hauling)!.jobEntity).toBeNull();
    expect(s.logsIn(s.pile)).toBe(2);

    s.movement.setTile(...BRIDGE, { walkable: true, cost: 0.75 });
    s.play();
    expect(s.job.state).toBe('delivered');
  });

  it('is given up when the bridge is lost on the way: the load is back at its pile, the carrier free', () => {
    const s = scene(riverLand(), { from: [4, 4], to: [13, 4] });
    s.job.destEntity = addPile(s.world, [13, 4], 0); // a building site's
    s.movement.setTile(...BRIDGE, { walkable: true, cost: 0.75 });
    s.play(6);
    expect(s.job.state).toBe('carrying');
    s.movement.setTile(...BRIDGE, { walkable: false, cost: 0 });
    const trail = s.play(60);
    expect(trail.some(([x]) => x === RIVER_X)).toBe(false);
    expect(s.job).toMatchObject({ state: 'assigned', assignedVillager: null, pickedUp: 0 });
    expect(s.world.getComponent(s.carrier, Hauling)!.jobEntity).toBeNull();
    expect(s.world.getComponent(s.carrier, Villager)!.inventory).toEqual([]);
    expect(s.logsIn(s.pile)).toBe(2);
  });

  it('is left to a carrier on the right bank, however near one on the wrong bank is', () => {
    const s = scene(riverLand(), { from: [9, 4], to: [13, 4] });
    Object.assign(s.pos, { x: 7, y: 4 });
    const neighbour = addCarrier(s.world, [18, 18]);
    s.haul.tick(s.world);
    expect(s.job.assignedVillager).toBe(neighbour);
  });

  it('gets a carrier whose bridge is gone from under it ashore on the side it is bound for', () => {
    const s = scene(riverLand(), { from: [4, 4], to: [13, 4] });
    s.movement.setTile(...BRIDGE, { walkable: true, cost: 0.75 });
    for (let t = 0; t < 100 && s.pos.x !== RIVER_X; t++) s.haul.tick(s.world);
    expect([s.pos.x, s.pos.y]).toEqual(BRIDGE);
    s.movement.setTile(...BRIDGE, { walkable: false, cost: 0 });
    const trail = s.play();
    expect(s.job.state).toBe('delivered');
    expect(tilesOf(trail.filter(([x]) => x === RIVER_X))).toEqual([String(BRIDGE)]);
  });
});

describe('a haul through a town', () => {
  it('goes round the buildings in its way', () => {
    const s = scene(meadow(), { from: [2, 5], to: [14, 5] });
    const walls = new Set<number>();
    const houses: Pt[] = [
      [6, 4],
      [6, 6],
      [10, 5],
    ];
    for (const [x, y] of houses) {
      const { footprint } = s.world.getComponent(addBuilding(s.world, 'woodenHouse', [x, y]), Building)!;
      for (const f of footprint) walls.add(tileKey(x + f.dx, y + f.dy));
    }
    const trail = s.play();
    expect(s.job.state).toBe('delivered');
    expect(trail.filter(([x, y]) => walls.has(tileKey(x, y)))).toEqual([]);
  });

  it('goes round a house put up across its way after it set off', () => {
    const s = scene(meadow(), { from: [2, 5], to: [14, 5] });
    s.play(4);
    addBuilding(s.world, 'woodenHouse', [9, 5]);
    const trail = s.play();
    expect(s.job.state).toBe('delivered');
    expect(trail.filter(([x, y]) => (x === 9 || x === 10) && (y === 5 || y === 6))).toEqual([]);
  });

  it('crosses open ground such as a field', () => {
    const s = scene(meadow(), { from: [2, 5], to: [14, 5] });
    for (let y = 0; y < 20; y++) addBuilding(s.world, 'field', [8, y]);
    const trail = s.play();
    expect(s.job.state).toBe('delivered');
    expect(tilesOf(trail)).toHaveLength(13);
  });

  it('gets into a storehouse', () => {
    const s = scene(meadow(), { from: [2, 5], to: [18, 18] });
    const store = addBuilding(s.world, 'storehouse', [10, 5]);
    s.world.addComponent(store, Stockpile, { type: 'storehouse', capacityKg: 100, coldStorage: false });
    s.job.destEntity = store;
    s.play();
    expect(s.logsIn(store)).toBe(2);
  });

  it('gets to a yard that buildings shut in on every side', () => {
    const s = scene(meadow(), { from: [2, 5], to: [14, 5] });
    const around: Pt[] = [
      [13, 5],
      [15, 5],
      [14, 4],
      [14, 6],
    ];
    for (const at of around) addBuilding(s.world, 'woodcutter', at);
    s.play();
    expect(s.job.state).toBe('delivered');
  });

  it('sets off on a long trip from inside the house that is its only way on', () => {
    // A strip of land two tiles deep, the rest water; the house fills its width.
    const strip = new CostGrid(48, 8, (_x, y) => ({ walkable: y < 2, cost: y < 2 ? 1 : 0 }));
    const s = scene(strip, { from: [7, 0], to: [45, 0] });
    addBuilding(s.world, 'woodenHouse', [7, 0]);
    s.play();
    expect(s.logsIn(s.yard)).toBe(2);
  });
});

describe('a load on the back', () => {
  /** Ticks from the pile to the yard, 12 tiles on. */
  const ticksWith = (logs: number, grid = meadow()): number =>
    scene(grid, { from: [2, 5], to: [14, 5], logs }).play().length;

  it('slows the walk, a heavier one more', () => {
    const heavy = ticksWith(7); // 14 of the 15 kg it can carry
    expect(heavy).toBeGreaterThan(ticksWith(1));
    expect(heavy).toBeGreaterThanOrEqual(12 * 1.5);
  });

  it('is carried faster along a road', () => {
    expect(ticksWith(7, meadow(0.75))).toBeLessThan(ticksWith(7));
  });

  it('leaves nothing of its way with the carrier once it is put down', () => {
    const s = scene(meadow(), { from: [2, 5], to: [14, 5], logs: 7 });
    s.play();
    expect(s.world.getComponent(s.carrier, Movement)).toEqual(new Movement());
  });
});

it('in a real river town, ten days of hauling keep out of the water', () => {
  init(45); // its founders' wood lies across the river
  const onWater = new Set<string>();
  let hauled = 0;
  for (let t = 0; t < 10 * TICKS_PER_DAY; t++) {
    tick();
    const { world } = ww.settlement!;
    let bridges: Set<number> | null = null;
    for (const [, hauling, pos] of world.query(Hauling, Position)) {
      if (hauling.jobEntity === null) continue;
      hauled++;
      if (ww.currentWorld!.getTile(pos.x, pos.y)?.terrain !== 'water') continue;
      bridges ??= new Set(
        world
          .query(Building, Position)
          .flatMap(([, building, at]) =>
            building.typeId === 'bridge' ? building.footprint.map(({ dx, dy }) => tileKey(at.x + dx, at.y + dy)) : [],
          ),
      );
      if (!bridges.has(tileKey(pos.x, pos.y))) onWater.add(`${pos.x},${pos.y}`);
    }
  }
  expect(hauled).toBeGreaterThan(1000);
  expect([...onWater]).toEqual([]);
});

it('nobody walks two tiles in a tick, handed a haul on the way somewhere else or not', () => {
  init(42);
  fastForward(28 * TICKS_PER_DAY); // day 29: someone is handed a haul in the middle of a walk
  const places = () => new Map(ww.settlement!.getVillagerPositions().map((p) => [p.entity, p]));
  let last = places();
  const leaps: string[] = [];
  for (let t = 0; t < 2 * TICKS_PER_DAY; t++) {
    tick();
    const now = places();
    for (const [entity, at] of now) {
      const was = last.get(entity);
      if (was && Math.abs(at.x - was.x) + Math.abs(at.y - was.y) > 1)
        leaps.push(`${entity} at tick ${t}: ${was.x},${was.y} to ${at.x},${at.y}`);
    }
    last = now;
  }
  expect(leaps).toEqual([]);
});

it('a worker with no way to the yard for its load is free again and walks nowhere', () => {
  const world = new World();
  const haul = new HaulSystem(null, new MovementSystem(riverLand()));
  const worker = addCarrier(world, [4, 5]);
  const hut = addBuilding(world, 'woodcutter', [4, 4]);
  const yard = addYard(world, [13, 4]);
  sendOffLoaded(world, worker, { kind: 'goods', sourceEntity: hut, destEntity: yard, typeId: 'log', quantity: 3 });
  haul.tick(world);
  expect(world.getComponent(worker, Hauling)!.jobEntity).toBeNull();
  expect(world.getComponent(worker, Villager)!.inventory).toEqual([]);
  expect(world.getComponent(worker, Position)).toMatchObject({ x: 4, y: 5 });
});
