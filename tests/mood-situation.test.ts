import { describe, it, expect } from 'vitest';
import { World, type Entity } from '../src/sim/ecs.js';
import { Villager } from '../src/sim/villager.js';
import { Building, type BuildingState } from '../src/sim/building.js';
import { foodVariety, homeKind, situationMoods } from '../src/sim/mood-situation.js';
import { situationMood } from '../src/sim/mood.js';
import type { Job } from '../src/sim/jobs.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';

const NO_SKILL = { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 };

function villager(world: World, home: number | null, skills: Partial<typeof NO_SKILL> = {}): Entity {
  const e = world.createEntity();
  world.addComponent(e, Villager, {
    name: `V${e}`,
    sex: 'female',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { ...NO_SKILL, ...skills },
    weightLimitKg: 15,
    home,
    workplace: null,
    homeTile: [0, 0],
  });
  return e;
}

function house(world: World, typeId: string, state: BuildingState): Entity {
  const e = world.createEntity();
  world.addComponent(e, Building, { typeId, state });
  return e;
}

function rec(id: number, over: Partial<VillagerRecord> = {}): VillagerRecord {
  return {
    id,
    name: `V${id}`,
    sex: 'female',
    ageDays: 9000,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    dead: false,
    causeOfDeath: null,
    ageAtDeath: null,
    bornTick: 0,
    deathTick: null,
    ...over,
  };
}

describe('homeKind', () => {
  it('reads tents, standing houses by type and unfinished houses from a home index', () => {
    const houses = ['woodenHouse', null, 'stoneHouse'];
    expect(homeKind(null, 3, houses)).toBeNull();
    expect(homeKind(0, 3, houses)).toBe('tent');
    expect(homeKind(2, 3, houses)).toBe('tent');
    expect(homeKind(3, 3, houses)).toBe('woodenHouse');
    expect(homeKind(4, 3, houses)).toBe('unfinished');
    expect(homeKind(5, 3, houses)).toBe('stoneHouse');
    // Ordered but not yet on the map.
    expect(homeKind(6, 3, houses)).toBe('unfinished');
  });
});

describe('foodVariety', () => {
  it('counts edible kinds in store, not quantities or non-food', () => {
    expect(foodVariety(new Map())).toBe(0);
    expect(
      foodVariety(
        new Map([
          ['bread', 50],
          ['milk', 1],
          ['log', 400],
          ['cheese', 0],
        ]),
      ),
    ).toBe(2);
  });
});

describe('situationMoods', () => {
  it('tells apart villagers on one routine by home, housemates, family and job skill', () => {
    const world = new World();
    // Homes: 0 is the one tent; 1 a standing wooden house; 2 a stone house.
    house(world, 'woodenHouse', 'active');
    house(world, 'stoneHouse', 'active');
    house(world, 'woodcutter', 'active'); // not housing: does not shift the home indices
    const wife = villager(world, 1, { crafting: 1 });
    const husband = villager(world, 1, { crafting: 0 });
    const lodger = villager(world, 1);
    const camper = villager(world, 0);
    const lord = villager(world, 2);
    const genealogyOf = new Map<Entity, number>([
      [wife, 0],
      [husband, 1],
      [lodger, 2],
      [camper, 3],
      [lord, 4],
    ]);
    const records = [rec(0, { spouse: 1 }), rec(1, { spouse: 0, sex: 'male' }), rec(2), rec(3), rec(4)];
    const job = { workplace: 0, skill: 'crafting', tile: [0, 0] } as unknown as Job;
    const moods = situationMoods({
      world,
      tents: 1,
      genealogyOf,
      records,
      jobs: new Map([
        [wife, job],
        [husband, job],
      ]),
      stocks: new Map([
        ['bread', 1],
        ['milk', 1],
        ['cheese', 1],
      ]),
    });
    const base = { children: 0, foodVariety: 3 };
    expect(moods.get(wife)).toBeCloseTo(
      situationMood({ ...base, home: 'woodenHouse', strangers: 1, spouse: true, kin: 1, jobSkill: 1 }),
      10,
    );
    expect(moods.get(husband)).toBeCloseTo(
      situationMood({ ...base, home: 'woodenHouse', strangers: 1, spouse: true, kin: 1, jobSkill: 0 }),
      10,
    );
    expect(moods.get(lodger)).toBeCloseTo(
      situationMood({ ...base, home: 'woodenHouse', strangers: 2, spouse: false, kin: 0, jobSkill: null }),
      10,
    );
    expect(moods.get(camper)).toBeCloseTo(
      situationMood({ ...base, home: 'tent', strangers: 0, spouse: false, kin: 0, jobSkill: null }),
      10,
    );
    expect(moods.get(lord)).toBeCloseTo(
      situationMood({ ...base, home: 'stoneHouse', strangers: 0, spouse: false, kin: 0, jobSkill: null }),
      10,
    );
    expect(moods.get(wife)).toBeGreaterThan(moods.get(husband)!);
    expect(moods.get(husband)).toBeGreaterThan(moods.get(lodger)!);
    expect(moods.get(lord)).toBeGreaterThan(moods.get(camper)!);
  });

  it('a spouse housed elsewhere is kin but not company at home', () => {
    const world = new World();
    house(world, 'woodenHouse', 'active');
    house(world, 'woodenHouse', 'active');
    const a = villager(world, 0);
    const b = villager(world, 1);
    const genealogyOf = new Map<Entity, number>([
      [a, 0],
      [b, 1],
    ]);
    const records = [rec(0, { spouse: 1 }), rec(1, { spouse: 0, sex: 'male' })];
    const src = { world, tents: 0, genealogyOf, records, jobs: new Map(), stocks: new Map() };
    const apart = situationMoods(src).get(a)!;
    expect(apart).toBeCloseTo(
      situationMood({
        home: 'woodenHouse',
        strangers: 0,
        spouse: false,
        children: 0,
        kin: 1,
        jobSkill: null,
        foodVariety: 0,
      }),
      10,
    );
    world.getComponent(b, Villager)!.home = 0;
    const together = situationMoods(src).get(a)!;
    expect(together).toBeCloseTo(
      situationMood({
        home: 'woodenHouse',
        strangers: 0,
        spouse: true,
        children: 0,
        kin: 1,
        jobSkill: null,
        foodVariety: 0,
      }),
      10,
    );
    expect(together).toBeGreaterThan(apart);
  });

  it('leaves the dead out', () => {
    const world = new World();
    const e = villager(world, null);
    world.getComponent(e, Villager)!.dead = true;
    const moods = situationMoods({
      world,
      tents: 3,
      genealogyOf: new Map(),
      records: [],
      jobs: new Map(),
      stocks: new Map(),
    });
    expect(moods.has(e)).toBe(false);
  });
});
