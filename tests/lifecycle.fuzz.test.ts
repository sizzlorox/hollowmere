/**
 * Fuzz: edge cases and invalid input for the lifecycle system.
 *
 * Drives the ECS + LifecycleSystem directly (headless Node). The intent is to
 * shake out behaviour on boundary ages, full/over-full homes, missing or
 * inconsistent spouses, homeless conception, and pregnancies that outlive a
 * parent - not on the happy path (covered by tests/lifecycle.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Villager, type Sex } from '../src/sim/villager.js';
import { Building } from '../src/sim/building.js';
import {
  LifeStageComponent,
  PregnancyComponent,
  LifecycleSystem,
} from '../src/sim/lifecycle.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';
import simData from '../data/sim.json';
import type { SimLifecycle } from '../data/sim.d.js';

const tuning = (simData as unknown as { lifecycle: SimLifecycle }).lifecycle;
const HOUSE_CAPACITY: number = (simData as unknown as {
  settlement: { houseCapacity: number };
}).settlement.houseCapacity;

const stageRank: Record<LifeStageComponent['stage'], number> = {
  infant: 0,
  child: 1,
  adult: 2,
  elder: 3,
};

function traits(): Record<string, number> {
  return { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
}
function skills(): Record<string, number> {
  return {
    farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0,
  };
}

/** Spawn a villager with full control over every field the lifecycle reads. */
function spawn(
  world: World,
  {
    name,
    sex,
    ageYears,
    ageDays,
    home = null,
    spouse = null,
    mother = null,
    father = null,
    dead = false,
    stage = 'adult',
  }: {
    name: string;
    sex: Sex;
    ageYears: number;
    ageDays?: number;
    home?: number | null;
    spouse?: number | null;
    mother?: number | null;
    father?: number | null;
    dead?: boolean;
    stage?: LifeStageComponent['stage'];
  },
): number {
  const id = world.createEntity();
  world.addComponent(id, Villager, {
    name,
    sex,
    ageYears,
    mother,
    father,
    spouse,
    children: [],
    traits: traits() as unknown as Record<string, number>,
    skills: skills() as unknown as Record<string, number>,
    weightLimitKg: 15,
    home,
    workplace: null,
    dead,
    causeOfDeath: null,
  });
  world.addComponent(id, LifeStageComponent, {
    stage,
    ageDays,
    lastAgeDay: -1,
  });
  return id;
}

function linkSpouses(world: World, a: number, b: number): void {
  const va = world.getComponent(a, Villager)!;
  const vb = world.getComponent(b, Villager)!;
  va.spouse = b;
  vb.spouse = a;
}

function makeHouse(world: World): number {
  const house = world.createEntity();
  world.addComponent(house, Building, { typeId: 'woodenHouse', state: 'active' });
  return house;
}

function livingOccupants(world: World, home: number): number {
  let n = 0;
  for (const [, v] of world.query(Villager)) {
    if (!v.dead && v.home === home) n++;
  }
  return n;
}

function collectErrors(
  world: World,
  tick: number,
  previousStage: Map<number, number>,
): string[] {
  const errors: string[] = [];
  const occupants = new Map<number, number>();

  for (const [e, v] of world.query(Villager)) {
    // Home capacity: no living villager may push a home over capacity.
    if (!v.dead && v.home !== null) {
      occupants.set(v.home, (occupants.get(v.home) ?? 0) + 1);
    }

    const ls = world.getComponent(e, LifeStageComponent);
    if (!v.dead && ls) {
      const rank = stageRank[ls.stage];
      const before = previousStage.get(e);
      if (before !== undefined && rank < before) {
        errors.push(
          `${tick}: entity ${e} (${v.name}) stage regressed ${ls.stage} from rank ${before}`,
        );
      }
      previousStage.set(e, rank);
      // Stage must match the age-derived stage.
      const age = v.ageYears;
      let expected: LifeStageComponent['stage'];
      if (age < tuning.infantMaxYears) expected = 'infant';
      else if (age < tuning.childMaxYears) expected = 'child';
      else if (age >= tuning.elderMinYears) expected = 'elder';
      else expected = 'adult';
      if (ls.stage !== expected) {
        errors.push(
          `${tick}: entity ${e} (${v.name}) stage ${ls.stage} inconsistent with age ${age}`,
        );
      }
    }

    if (world.hasComponent(e, PregnancyComponent)) {
      if (v.sex !== 'female') {
        errors.push(`${tick}: pregnant entity ${e} is not female`);
      }
      if (v.dead) {
        errors.push(`${tick}: pregnant entity ${e} is dead`);
      }
      if (v.spouse === null) {
        errors.push(`${tick}: pregnant entity ${e} has no spouse`);
      } else {
        const spouse = world.getComponent(v.spouse, Villager);
        if (!spouse) {
          errors.push(`${tick}: pregnant entity ${e}'s spouse ${v.spouse} has no Villager`);
        } else if (spouse.dead) {
          errors.push(`${tick}: pregnant entity ${e}'s spouse ${v.spouse} is dead`);
        }
      }
      if (v.ageYears < tuning.pregnancyMinAgeYears || v.ageYears > tuning.pregnancyMaxAgeYears) {
        errors.push(
          `${tick}: pregnant entity ${e} (age ${v.ageYears}) outside fertile range`,
        );
      }
    }
  }

  for (const [home, occ] of occupants) {
    if (occ > HOUSE_CAPACITY) {
      errors.push(`${tick}: home ${home} has ${occ} living occupants > capacity ${HOUSE_CAPACITY}`);
    }
  }

  // Child links: every child in a villager's children array points back to them.
  for (const [e, v] of world.query(Villager)) {
    for (const childId of v.children) {
      const child = world.getComponent(childId, Villager);
      if (!child) {
        errors.push(`${tick}: entity ${e} references nonexistent child ${childId}`);
      } else if (child.mother !== e && child.father !== e) {
        errors.push(
          `${tick}: entity ${e} references child ${childId} who does not link back`,
        );
      }
    }
  }

  return errors;
}

describe('lifecycle fuzz: edge cases and invalid input', () => {
  it('runs many ticks over randomized worlds without throwing or breaking invariants', () => {
    const seeds = [1, 2, 3, 4, 5];
    for (const seed of seeds) {
      const world = new World();
      const system = new LifecycleSystem(seed);
      const previousStage = new Map<number, number>();

      const houseA = makeHouse(world);
      const houseB = makeHouse(world);

      // Villagers spread across boundary ages and homes, keeping each home at
      // or below capacity (4) at spawn.
      const profiles: Array<{ ageYears: number; home: number | null; sex: Sex }> = [
        { ageYears: 30, home: houseA, sex: 'male' }, // adult, married below
        { ageYears: 28, home: houseA, sex: 'female' }, // adult, married above
        { ageYears: 0, home: houseA, sex: 'female' }, // newborn
        { ageYears: 1.99, home: houseA, sex: 'male' }, // infant boundary
        { ageYears: 12.99, home: houseB, sex: 'female' }, // child boundary
        { ageYears: 59.99, home: houseB, sex: 'male' }, // adult boundary
        { ageYears: 60, home: houseB, sex: 'female' }, // elder boundary
        { ageYears: 16, home: houseB, sex: 'male' }, // marriage/pregnancy min
        { ageYears: 79.99, home: null, sex: 'male' }, // near max age, homeless
        { ageYears: 80, home: null, sex: 'female' }, // old age, homeless
        { ageYears: 45, home: null, sex: 'female' }, // pregnancy max, homeless
      ];
      const villagers: number[] = profiles.map((p, i) =>
        spawn(world, { name: `v${i}`, sex: p.sex, ageYears: p.ageYears, home: p.home }),
      );

      // Marry the two adults in houseA so conception can be exercised.
      linkSpouses(world, villagers[0], villagers[1]);

      const ticks = Math.floor(1.5 * TICKS_PER_YEAR);
      for (let t = 0; t < ticks; t++) {
        system.tick(world, t);
        const errors = collectErrors(world, t, previousStage);
        if (errors.length > 0) {
          throw new Error(errors.join('\n'));
        }
      }
    }
  });

  it('a birth never pushes a mother\'s home over capacity, even with several concurrent pregnancies', () => {
    const world = new World();
    const system = new LifecycleSystem(99);
    const previousStage = new Map<number, number>();

    const house = makeHouse(world); // capacity 4

    // 3 living occupants + 1 slot. Two married women both in the house.
    const w1 = spawn(world, { name: 'w1', sex: 'female', ageYears: 30, home: house });
    const w2 = spawn(world, { name: 'w2', sex: 'female', ageYears: 30, home: house });
    const h1 = spawn(world, { name: 'h1', sex: 'male', ageYears: 30, home: house });
    const h2 = spawn(world, { name: 'h2', sex: 'male', ageYears: 30, home: null });
    linkSpouses(world, w1, h1);
    linkSpouses(world, w2, h2);

    // Run long enough for both pregnancies to come due (gestation = 129600 ticks).
    const ticks = tuning.gestationTicks + TICKS_PER_YEAR;
    for (let t = 0; t < ticks; t++) {
      system.tick(world, t);
      const errors = collectErrors(world, t, previousStage);
      if (errors.length > 0) {
        throw new Error(errors.join('\n'));
      }
    }

    expect(livingOccupants(world, house)).toBeLessThanOrEqual(HOUSE_CAPACITY);
  });

  it('a villager whose spouse is missing or invalid does not crash the system', () => {
    const world = new World();
    const system = new LifecycleSystem(5);

    // Female married to an entity that has no Villager component.
    const ghostSpouse = world.createEntity();
    const wife = spawn(world, { name: 'wife', sex: 'female', ageYears: 30, home: null });
    world.getComponent(wife, Villager)!.spouse = ghostSpouse;

    // Female married to herself.
    const selfSpouse = spawn(world, { name: 'self', sex: 'female', ageYears: 30, home: null });
    world.getComponent(selfSpouse, Villager)!.spouse = selfSpouse;

    // Female married to a dead villager.
    const deadHusband = spawn(world, { name: 'dead', sex: 'male', ageYears: 85, home: null });
    world.getComponent(deadHusband, Villager)!.dead = true;
    const widow = spawn(world, { name: 'widow', sex: 'female', ageYears: 30, home: null });
    world.getComponent(widow, Villager)!.spouse = deadHusband;

    const ticks = Math.floor(0.5 * TICKS_PER_YEAR);
    for (let t = 0; t < ticks; t++) {
      expect(() => system.tick(world, t)).not.toThrow();
    }
  });

  it('an overdue pregnancy (dueTick already past) gives birth on the next tick', () => {
    const world = new World();
    const system = new LifecycleSystem(7);
    const previousStage = new Map<number, number>();

    const wife = spawn(world, { name: 'wife', sex: 'female', ageYears: 30, home: null });
    const husband = spawn(world, { name: 'husband', sex: 'male', ageYears: 30, home: null });
    linkSpouses(world, wife, husband);

    // Manually plant an already-due pregnancy.
    world.addComponent(wife, PregnancyComponent, {
      mother: wife,
      father: husband,
      dueTick: 0,
    });

    system.tick(world, 0);
    const errors = collectErrors(world, 0, previousStage);
    expect(errors).toEqual([]);
    const born = Array.from(world.query(Villager)).filter(
      ([, v]) => v.mother === wife || v.father === wife,
    );
    expect(born.length).toBeGreaterThanOrEqual(1);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);
  });

  it('a dead mother does not give birth', () => {
    const world = new World();
    const system = new LifecycleSystem(7);

    const wife = spawn(world, { name: 'wife', sex: 'female', ageYears: 30, home: null });
    const husband = spawn(world, { name: 'husband', sex: 'male', ageYears: 30, home: null });
    linkSpouses(world, wife, husband);

    // Plant an already-due pregnancy, then kill the mother before birth.
    world.addComponent(wife, PregnancyComponent, {
      mother: wife,
      father: husband,
      dueTick: 0,
    });
    world.getComponent(wife, Villager)!.dead = true;
    world.getComponent(wife, Villager)!.causeOfDeath = 'health';

    system.tick(world, 0);

    const children = Array.from(world.query(Villager)).filter(
      ([, v]) => v.mother === wife || v.father === wife,
    );
    expect(children).toHaveLength(0);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);
  });
});
