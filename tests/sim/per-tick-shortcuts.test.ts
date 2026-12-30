import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { Villager } from '../../src/sim/villager.js';
import { LifeStageComponent, LifecycleSystem, PregnancyComponent } from '../../src/sim/lifecycle.js';
import { SkillSocialSystem, SkillPracticeComponent, ALL_SKILLS, type SkillId } from '../../src/sim/skills-social.js';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import { TileOccupancy } from '../../src/sim/movement.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

/**
 * The per-tick work skipped or cached to make a game-year cheaper (tests/perf.test.ts)
 * must not change what the simulation does. A full year of seed 42 hashes the
 * same before and after; these cases pin the edges a shortcut could get wrong.
 */

function skillsAt(value: number): Record<SkillId, number> {
  return {
    farming: value,
    woodcutting: value,
    building: value,
    hunting: value,
    crafting: value,
    healing: value,
    teaching: value,
  };
}

function spawn(world: World, ageYears: number, stage: LifeStageComponent['stage']): number {
  const id = world.createEntity();
  world.addComponent(id, Villager, {
    name: `v${id}`,
    sex: 'female',
    ageYears,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: skillsAt(0),
    weightLimitKg: 15,
    home: null,
    workplace: null,
  });
  world.addComponent(id, LifeStageComponent, { stage });
  return id;
}

describe('lifecycle: ages pass once a day, but a villager who arrives mid-day is seen at once', () => {
  // Mid-day ticks of day 3: neither is a day boundary.
  const day3 = 3 * TICKS_PER_DAY;

  it('a newcomer gets the stage of its age on the next tick, not at the next day', () => {
    const world = new World();
    const lifecycle = new LifecycleSystem(1);
    spawn(world, 30, 'adult');
    lifecycle.tick(world, day3 + 100);
    lifecycle.tick(world, day3 + 101); // same day, nothing changed: no age pass
    const child = spawn(world, 5, 'adult'); // labelled adult, but five years old
    lifecycle.tick(world, day3 + 102);
    expect(world.getComponent(child, LifeStageComponent)!.stage).toBe('child');
  });

  it('a newcomer past the maximum age dies of old age on the next tick', () => {
    const world = new World();
    const lifecycle = new LifecycleSystem(1);
    spawn(world, 30, 'adult');
    lifecycle.tick(world, day3 + 100);
    const old = spawn(world, simData.lifecycle.maxAgeYears + 1, 'elder');
    const { deaths } = lifecycle.tick(world, day3 + 101);
    expect(deaths).toEqual([{ entity: old, cause: 'oldAge' }]);
    expect(world.getComponent(old, Villager)!.dead).toBe(true);
  });

  it('a child born mid-day starts its age on the next tick, like any newcomer', () => {
    const world = new World();
    const lifecycle = new LifecycleSystem(1);
    const mother = spawn(world, 25, 'adult');
    lifecycle.tick(world, day3 + 99);
    world.addComponent(mother, PregnancyComponent, { mother, father: null, dueTick: day3 + 100 });
    const { births } = lifecycle.tick(world, day3 + 100);
    expect(births).toHaveLength(1);
    lifecycle.tick(world, day3 + 101);
    // Its first age pass: ageDays from its age (0), plus the current day.
    expect(world.getComponent(births[0], LifeStageComponent)!.ageDays).toBe(1);
  });

  it('everyone ages exactly one day per day, however many ticks it has', () => {
    const world = new World();
    const lifecycle = new LifecycleSystem(1);
    const v = spawn(world, 30, 'adult');
    for (let t = day3; t < day3 + TICKS_PER_DAY; t++) lifecycle.tick(world, t);
    const ageDays = world.getComponent(v, LifeStageComponent)!.ageDays!;
    lifecycle.tick(world, day3 + TICKS_PER_DAY); // day 4 begins
    expect(world.getComponent(v, LifeStageComponent)!.ageDays).toBe(ageDays + 1);
    for (let t = day3 + TICKS_PER_DAY + 1; t < day3 + TICKS_PER_DAY + 50; t++) lifecycle.tick(world, t);
    expect(world.getComponent(v, LifeStageComponent)!.ageDays).toBe(ageDays + 1);
  });
});

describe('skills: decay reaches every skill', () => {
  it('each of the seven skills, unpracticed, drops one step; one practiced this tick is spared', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const v = spawn(world, 30, 'adult');
    world.getComponent(v, Villager)!.skills = skillsAt(0.5);
    world.addComponent(v, SkillPracticeComponent, {});
    const tick = 1000;
    system.decay(world, tick);
    const step = simData.skills.decayPerTickUnpracticed;
    const levels = world.getComponent(v, Villager)!.skills;
    for (const skill of ALL_SKILLS) expect([skill, levels[skill]]).toEqual([skill, 0.5 - step]);

    world.getComponent(v, SkillPracticeComponent)!.practicedAt.teaching = tick + 1;
    system.decay(world, tick + 1);
    expect(levels.teaching).toBe(0.5 - step);
    expect(levels.healing).toBe(0.5 - 2 * step);
  });
});

describe('economy: the list of working recipes follows the buildings', () => {
  it('a workshop lost after it has produced stops producing', () => {
    const econ = new EconomySystem(1, new Map([['log', 1000]]));
    econ.setBuildingCounts(new Map([['woodcutter', 2]]));
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) econ.tick(t, 1, 10, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
    const made = econ.getStock('firewood');
    expect(made).toBeGreaterThan(0);
    econ.setBuildingCounts(new Map());
    const start = 2 * TICKS_PER_DAY;
    for (let t = start; t < start + TICKS_PER_DAY - 1; t++) econ.tick(t, 1, 10, false, undefined, FULL_TABLE);
    expect(econ.getStock('firewood')).toBe(made);
  });
});

describe('movement: villagers per tile', () => {
  it('counts villagers sharing a tile, and a new tick starts empty', () => {
    const occ = new TileOccupancy(4, 3);
    occ.reset();
    occ.enter(1, 2);
    occ.enter(1, 2);
    occ.leave(1, 2);
    expect(occ.has(1, 2)).toBe(true);
    occ.leave(1, 2);
    expect(occ.has(1, 2)).toBe(false);
    occ.enter(3, 0);
    expect(occ.has(3, 0)).toBe(true);
    expect(occ.has(0, 3)).toBe(false); // a different tile, not a wrapped index
    occ.reset();
    expect(occ.has(3, 0)).toBe(false);
  });

  it('a position off the grid is counted on its own, never on a grid tile', () => {
    const occ = new TileOccupancy(4, 3);
    occ.reset();
    occ.enter(4, 0); // one past the right edge: index 4 would be tile (0, 1)
    occ.enter(-1, 5);
    expect(occ.has(4, 0)).toBe(true);
    expect(occ.has(0, 1)).toBe(false);
    expect(occ.has(-1, 5)).toBe(true);
    occ.leave(4, 0);
    expect(occ.has(4, 0)).toBe(false);
    occ.reset();
    expect(occ.has(-1, 5)).toBe(false);
  });
});
