import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { Settlement } from '../../src/sim/settlement.js';
import { Villager, type Sex } from '../../src/sim/villager.js';
import {
  LifeStageComponent,
  PregnancyComponent,
  GraveComponent,
  GriefMemoryComponent,
  LifecycleSystem,
} from '../../src/sim/lifecycle.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import type { CouncilDecision } from '../../src/sim/council.js';

function project(projectId: string, site?: { x: number; y: number }): CouncilDecision {
  return {
    projectId,
    type: 'project',
    site: site ?? undefined,
    buildingTypeId: projectId === 'build-house' ? 'woodenHouse' : undefined,
    budgetSpent: 0,
    reasons: [],
  };
}

import type { VillagerRecord } from '../../src/sim/genealogy.js';
function runYears(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

function isLiving(g: unknown): boolean {
  if (typeof g !== 'object' || g === null) return false;
  const record = g as { dead: boolean };
  return typeof record.dead === 'boolean' && !record.dead;
}



describe('settlement: lifecycle is the sole population driver', () => {
  it('population stays in sync with the genealogy living count across seeds and years', () => {
    for (const seed of [1, 2, 42]) {
      const state = runYears(seed, 1).getState();
      expect(state.population).toBe((state.genealogy as unknown[]).filter(isLiving).length);
    }
  });

  it('is deterministic: same seed yields identical yearly records', () => {
    const a = runYears(11, 1).snapshot().records;
    const b = runYears(11, 1).snapshot().records;
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('yearly records sum deaths by cause to the total deaths', () => {
    const s = runYears(7, 1);
    for (const record of s.snapshot().records) {
      expect(record.births).toBeGreaterThanOrEqual(0);
      expect(record.deaths).toBeGreaterThanOrEqual(0);
      expect(record.population).toBeGreaterThanOrEqual(0);
      expect(record.deathsByCause.starvation + record.deathsByCause.cold + record.deathsByCause.other).toBe(
        record.deaths,
      );
    }
  });

  it('population change equals recorded births minus deaths, not unexplained drift', () => {
    for (const seed of [1, 42]) {
      const s = new Settlement(seed);
      const initial = s.getState().population;
      for (let t = 0; t < TICKS_PER_YEAR; t++) {
        s.tick();
      }
      const state = s.getState();
      const records = s.snapshot().records;
      const births = records.reduce((sum, r) => sum + r.births, 0);
      const deaths = records.reduce((sum, r) => sum + r.deaths, 0);
      // Every net change in population is accounted for by lifecycle births and
      // deaths recorded in the genealogy — never by aggregate randomness.
      expect(state.population - initial).toBe(births - deaths);
      expect(state.population).toBe((state.genealogy as unknown[]).filter(isLiving).length);
    }
  });

  it('a newborn is mirrored into the genealogy with its mother', () => {
    // Free a housing slot so a couple can conceive; without it the town is at
    // capacity (2 houses x 4 slots = 8 founders) and no birth can occur.
    const s = new Settlement(1);
    s.applyProject(project('build-house', { x: 5, y: 5 }));
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      s.tick();
    }
    const state = s.getState();
    const genealogy = state.genealogy as unknown as VillagerRecord[];
    // Note: infant mortality is high in this tuning, so a newborn may not
    // survive to the end of the year. The wiring assertion is that the birth
    // event was attributed to a specific mother in the genealogy.
    const children = genealogy.filter((g) => (g as { bornTick: number }).bornTick !== 0);
    expect(children.length).toBeGreaterThan(0); // a lifecycle birth actually occurred
    const child = children[0] as { mother: number | null };
    expect(child.mother).not.toBeNull();
  });
});

describe('lifecycle: courtship, marriage, birth and burial change the population', () => {
  it('a couple marries, conceives with a free house, gives birth, and an elder dies leaving a grave and grief', () => {
    function traits(): Record<string, number> {
      return { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
    }
    function skills(): Record<string, number> {
      return {
        farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0,
      };
    }
    function spawn(
      world: World,
      name: string,
      sex: Sex,
      ageYears: number,
      home: number | null = null,
    ): number {
      const id = world.createEntity();
      world.addComponent(id, Villager, {
        name,
        sex,
        ageYears,
        mother: null,
        father: null,
        spouse: null,
        children: [],
        traits: traits() as unknown as Record<string, number>,
        skills: skills() as unknown as Record<string, number>,
        weightLimitKg: 15,
        home,
        workplace: null,
      });
      world.addComponent(id, LifeStageComponent, { stage: 'adult' });
      return id;
    }

    const world = new World();
    const system = new LifecycleSystem(42);
    let tick = 0;
    const step = (n: number): void => {
      for (let i = 0; i < n; i++) {
        system.tick(world, tick);
        tick += 1;
      }
    };

    const husband = spawn(world, 'Hagen', 'male', 30);
    const wife = spawn(world, 'Freya', 'female', 28);

    // Courtship and marriage (no house yet, so no pregnancy is possible).
    step(Math.floor(0.5 * TICKS_PER_YEAR));
    expect(world.getComponent(husband, Villager)!.spouse).toBe(wife);
    expect(world.getComponent(wife, Villager)!.spouse).toBe(husband);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);

    // A free house appears: conception can now occur.
    const house = world.createEntity();
    world.addComponent(house, Building, { typeId: 'woodenHouse', state: 'active' });
    world.getComponent(husband, Villager)!.home = house;
    world.getComponent(wife, Villager)!.home = house;
    step(Math.floor(0.5 * TICKS_PER_YEAR));
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(true);

    // The pregnancy comes to term and the child is born with its parents.
    // The birth fires on the tick where `tick >= dueTick`, so step one past it.
    const pregnancy = world.getComponent(wife, PregnancyComponent)!;
    step(pregnancy.dueTick - tick + 1);
    const childEntry = Array.from(world.query(Villager)).find(
      ([, v]) => v.mother === wife || v.father === wife,
    );
    expect(childEntry).toBeDefined();
    const childId = childEntry![0];
    const childV = world.getComponent(childId, Villager)!;
    expect(childV.mother).toBe(wife);
    expect(childV.father).toBe(husband);
    expect(world.getComponent(wife, Villager)!.children).toContain(childId);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);

    // An elder dies of old age, leaving a grave and a spouse grief memory.
    const elder = spawn(world, 'Olaf', 'male', 80);
    const elderSpouse = spawn(world, 'Astrid', 'female', 78);
    world.getComponent(elder, Villager)!.spouse = elderSpouse;
    world.getComponent(elderSpouse, Villager)!.spouse = elder;
    step(1);
    const elderV = world.getComponent(elder, Villager)!;
    expect(elderV.dead).toBe(true);
    expect(elderV.causeOfDeath).toBe('oldAge');

    const grave = Array.from(world.query(GraveComponent)).find(
      ([, g]) => g.deceasedName === 'Olaf',
    );
    expect(grave).toBeDefined();
    expect(grave![1].buried).toBe(true);

    const grief = world.getComponent(elderSpouse, GriefMemoryComponent);
    expect(grief).toBeDefined();
    expect(grief!.memories.some((m) => m.relationship === 'spouse' && m.deceasedName === 'Olaf')).toBe(
      true,
    );
  });
});
