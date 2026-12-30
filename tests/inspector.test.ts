/**
 * The building inspector's activity line (BRIEF: "for any building, its
 * workers, its stock and what it is doing now"), read off a real town: each
 * case puts a building into the world, sets the state the sim itself acts on
 * and reads the line the panel shows.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../data/tuning.js';
import { Building, type BuildingProps } from '../src/sim/building.js';
import type { Entity } from '../src/sim/ecs.js';
import { Hauling, ItemPile } from '../src/sim/haul.js';
import { HomeStock } from '../src/sim/home-stock.js';
import { jobSkillOf } from '../src/sim/jobs.js';
import { MindComponent } from '../src/sim/mind.js';
import { Position } from '../src/sim/position.js';
import { Villager } from '../src/sim/villager.js';
import { inspectorHtml } from '../src/ui/inspector.js';
import type { SimBindings } from '../src/ui/types.js';
import { buildingAgent, init, tick } from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';

const town = () => ww.settlement!;
const world = () => town().agentView().world;
const economy = () => town()['economy'];

/** The Doing row of the panel for building `entity`. */
function doing(entity: Entity): string | undefined {
  // The record by the id buildingAgent goes by: these buildings are placed
  // straight into the world, not ordered by the council.
  const sites = town().getBuildingSites();
  const id = sites.findIndex((s) => s.entity === entity);
  const sim = { building: () => ({ id, ...sites[id] }), buildingDetail: buildingAgent } as unknown as SimBindings;
  const html = inspectorHtml({ sim, selection: { kind: 'building', id, x: null, y: null } });
  return /<b>Doing:<\/b> ([^<]*)</.exec(html)?.[1];
}

function place(props: BuildingProps, pile: Record<string, number> = {}): { entity: Entity; b: Building } {
  const entity = world().createEntity();
  world().addComponent(entity, Position, { x: 2, y: 2 });
  world().addComponent(entity, Building, props);
  world().addComponent(entity, ItemPile, {
    stacks: Object.fromEntries(Object.entries(pile).map(([id, quantity]) => [id, { quantity }])),
  });
  return { entity, b: world().getComponent(entity, Building)! };
}

/** Give the first living villager a job at `entity`. */
function staff(entity: Entity): void {
  const [, v] = [...world().query(Villager)].find(([, x]) => !x.dead)!;
  v.workplace = entity;
}

/** Have that villager stand at its job at `entity`, working. */
function putToWork(entity: Entity): void {
  staff(entity);
  const [worker] = [...world().query(Villager)].find(([, x]) => !x.dead)!;
  const { x, y } = world().getComponent(worker, Position)!;
  world().removeComponent(worker, Hauling); // nor may a haul
  world().getComponent(worker, MindComponent)!.currentGoalId = 'work';
  town().jobs = new Map([[worker, { workplace: entity, skill: 'crafting', tile: [x, y] }]]);
}

function setStock(id: string, quantity: number): void {
  economy().withdraw(id, economy().getStock(id));
  if (quantity > 0) economy().putBack(id, quantity);
}

const bakery = (): Entity => place({ typeId: 'bakery', state: 'active' }).entity;

describe('what a building is doing now', () => {
  beforeAll(() => init(42));

  it('a staffed workshop with its inputs shows the work and its progress, which moves with the sim', () => {
    const entity = bakery();
    economy().addBuilding('bakery');
    setStock('flour', 50);
    setStock('firewood', 50);
    setStock('bread', 0);
    staff(entity);
    const progress = (): number => Number(/^baking flour into bread, (\d+)%/.exec(doing(entity)!)![1]);
    const { ticksPerBatch } = simData.economy.recipes.find((r) => r.outputId === 'bread')!;
    const before = progress();
    for (let t = 0; t < ticksPerBatch / 4; t++) {
      putToWork(entity); // before every minute: the job market and its needs may call the villager away
      tick();
    }
    putToWork(entity);
    const after = progress();
    expect(after - before).toBeGreaterThanOrEqual(24);
    expect(after - before).toBeLessThanOrEqual(26);
    expect(doing(entity)).not.toContain('away');

    // The baker gone home, the bread waits.
    for (let t = 0; t < ticksPerBatch / 4; t++) {
      town().jobs = new Map();
      tick();
    }
    staff(entity);
    town().jobs = new Map();
    expect(progress()).toBe(after);
    expect(doing(entity)).toMatch(/ \(workers away\)$/);
  });

  it('a workshop short of an input names what it waits for', () => {
    const entity = bakery();
    staff(entity);
    setStock('bread', 0);
    setStock('flour', 1); // a batch takes 2
    setStock('firewood', 50);
    expect(doing(entity)).toBe('waiting for flour');
    setStock('firewood', 0);
    expect(doing(entity)).toBe('waiting for flour and firewood');
    setStock('firewood', 50);
    setStock('flour', 2);
    expect(doing(entity)).toMatch(/^baking flour into bread/);
  });

  it('a workshop whose store is full rests', () => {
    const entity = bakery();
    staff(entity);
    setStock('flour', 50);
    setStock('bread', 10_000);
    expect(doing(entity)).toBe('enough bread in store; resting');
  });

  it('a workplace nobody holds a job at says so, inputs or not', () => {
    setStock('flour', 50);
    setStock('bread', 0);
    expect(doing(bakery())).toBe('no worker');
    expect(doing(place({ typeId: 'quarry', state: 'active' }).entity)).toBe('no worker');
  });

  it('a site counts the materials brought, those already built in included', () => {
    const { entity, b } = place({ typeId: 'woodenHouse', state: 'cleared' }, { log: 4 });
    expect(doing(entity)).toBe('under construction: 4/20 logs, 0/10 planks delivered');
    b.state = 'under construction';
    b.progress = 0.25; // all the planks on site are built in: no work for a builder
    b.consumed.set('log', 5);
    b.consumed.set('plank', 2.5);
    expect(doing(entity)).toBe('under construction: 9/20 logs, 2/10 planks delivered');
  });

  it('a supplied site shows the build, and whether a builder is on it', () => {
    const { entity, b } = place({ typeId: 'woodenHouse', state: 'under construction' }, { log: 20, plank: 10 });
    b.progress = 0.4;
    expect(doing(entity)).toBe('under construction: building, 40%; no builder');
    staff(entity);
    expect(doing(entity)).toBe('under construction: building, 40%; builder away');
  });

  it('a damaged building under a repair order shows the repair', () => {
    const { entity, b } = place({ typeId: 'bakery', state: 'damaged', condition: 0.3 }, { plank: 3 });
    b.repair = {
      materials: new Map([
        ['plank', 7],
        ['stone', 4],
      ]),
      stocked: false,
    };
    expect(doing(entity)).toBe('under repair: 3/7 planks, 0/4 stone delivered');
    b.repair.stocked = true;
    staff(entity);
    expect(doing(entity)).toMatch(/^under repair: condition 30%/);
  });

  it('a house shows whether its hearth is lit', () => {
    init(42); // a town with no other house to move into
    const { entity } = place({ typeId: 'woodenHouse', state: 'active' });
    expect(doing(entity)).toBe('standing empty');
    town()['state'].houses += 1; // the council's count of homes: the settlers move in
    town()['rebalanceHomes']();
    const clock = town()['clock'];
    const ticks = clock.ticks;
    expect(doing(entity)).toBe('hearth out until winter');
    clock.ticks = ticks + simData.calendar.ticksPerDay * 300;
    expect(clock.season).toBe(3);
    const stock = world().getComponent(entity, HomeStock)!;
    stock.lit = false;
    stock.firewoodKg = 0;
    expect(doing(entity)).toBe('hearth cold: no firewood');
    stock.firewoodKg = 5;
    expect(doing(entity)).toBe('hearth lit');
    clock.ticks = ticks;
  });

  it('a damaged house still lived in does not claim its household is out of wood', () => {
    init(42);
    const { entity, b } = place({ typeId: 'woodenHouse', state: 'active' });
    town()['state'].houses += 1;
    town()['rebalanceHomes']();
    b.state = 'damaged'; // no repair ordered yet: the household stays on
    town()['rebalanceHomes']();
    const clock = town()['clock'];
    const ticks = clock.ticks;
    clock.ticks = ticks + simData.calendar.ticksPerDay * 300;
    const stock = town()['households'].stockIn(entity)!; // the sim counts it a home
    stock.lit = true;
    stock.firewoodKg = 5;
    expect(
      buildingAgent(
        town()
          .getBuildingSites()
          .findIndex((s) => s.entity === entity),
      )!.residents.length,
    ).toBeGreaterThan(0);
    expect(doing(entity)).toBe('hearth lit');
    stock.lit = false;
    stock.firewoodKg = 0;
    expect(doing(entity)).toBe('hearth cold: no firewood');
    clock.ticks = ticks;
  });

  it('a founder at the hunting ground is seen hunting, and away from it is not', () => {
    init(42);
    const { entity } = place({ typeId: 'hunterLodge', state: 'active' });
    staff(entity);
    expect(doing(entity)).toBe('workers away'); // midnight of day 0: asleep
    let hunting = false;
    for (let t = 0; t < simData.calendar.ticksPerDay && !hunting; t++) {
      tick();
      hunting = doing(entity) === 'hunting game';
    }
    expect(hunting).toBe(true);
  });

  it('a worker who dies at the job is no longer seen working there', () => {
    init(42);
    const { entity } = place({ typeId: 'hunterLodge', state: 'active' });
    staff(entity);
    for (let t = 0; t < simData.calendar.ticksPerDay && doing(entity) !== 'hunting game'; t++) tick();
    expect(doing(entity)).toBe('hunting game');
    const dying = town()
      .getVillagers()
      .filter((v) => v.atWork && world().getComponent(v.entity, Villager)!.workplace === entity);
    // A second hunter who is elsewhere at this moment.
    const other = town()
      .getVillagers()
      .find((v) => !v.dead && !v.atWork && !dying.includes(v))!;
    world().getComponent(other.entity, Villager)!.workplace = entity;
    for (const v of dying) world().getComponent(v.entity, Villager)!.dead = true; // as the sim's deaths do
    expect(doing(entity)).toBe('workers away');
  });

  it('every building in the data has a line of its own, never the fallback', () => {
    for (const { id } of simData.buildings) {
      const { entity } = place({ typeId: id, state: 'active' });
      if (jobSkillOf(id, 'active') !== null) staff(entity);
      for (const r of simData.economy.recipes.filter((x) => x.building === id)) {
        setStock(r.outputId, 0);
        for (const input of Object.keys(r.inputs)) setStock(input, 50);
      }
      const line = doing(entity);
      expect(line, id).toBeTruthy();
      expect(line, id).not.toMatch(/^(in use|at work|making )/);
    }
  });
});
