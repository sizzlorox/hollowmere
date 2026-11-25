import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Villager } from '../src/sim/villager.js';
import {
  SkillSocialSystem,
  ALL_SKILLS,
  type SkillId,
} from '../src/sim/skills-social.js';

function spawn(world: World, name: string): number {
  const id = world.createEntity();
  world.addComponent(id, Villager, {
    name,
    sex: 'male',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: {
      farming: 0,
      woodcutting: 0,
      building: 0,
      hunting: 0,
      crafting: 0,
      healing: 0,
      teaching: 0,
    },
    weightLimitKg: 15,
    home: null,
    workplace: null,
  });
  return id;
}

function skillsInRange(world: World, entity: number): void {
  const v = world.getComponent(entity, Villager)!;
  for (const skill of ALL_SKILLS) {
    const level = v.skills[skill];
    expect(Number.isFinite(level)).toBe(true);
    expect(level).toBeGreaterThanOrEqual(0);
    expect(level).toBeLessThanOrEqual(1);
  }
}

describe('skills fuzz', () => {
  it('practice keeps skills finite and in [0,1] across extreme dtTicks', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const dtTicksList = [0, 1, 50, 1440, 1e5, 1e6];
    let tick = 0;
    for (const dt of dtTicksList) {
      for (let i = 0; i < 10; i++) {
        system.practice(world, a, 'farming', tick, dt);
        tick++;
      }
    }
    skillsInRange(world, a);
  });

  it('practice with an invalid skill string does not crash and leaves known skills in range', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    system.practice(world, a, 'not-a-skill' as SkillId, 0, 1);
    // Known skills must remain valid; no crash.
    skillsInRange(world, a);
  });

  it('decay keeps skills finite and in [0,1] over many ticks, including never-practiced skills', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    system.practice(world, a, 'farming', 0, 5000);
    for (let t = 1; t <= 1_000_000; t++) {
      system.decay(world, t);
    }
    skillsInRange(world, a);
    // Never-practiced skills must stay at 0 (never-practiced is not "idle decay").
    const v = world.getComponent(a, Villager)!;
    for (const skill of ALL_SKILLS) {
      if (skill !== 'farming') expect(v.skills[skill]).toBe(0);
    }
  });

  it('mood stays in [0,1] and finite across many events and large nowTick', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const kinds: Array<'festival' | 'gathering' | 'variety' | 'event'> = [
      'festival',
      'gathering',
      'variety',
      'event',
    ];
    let tick = 0;
    for (let i = 0; i < 1000; i++) {
      system.recordEvent(world, a, tick, kinds[i % 4], Math.sin(i) * 2);
      tick += 17;
    }
    for (const nowTick of [0, 100, 4320, 4321, 1e6, 1e9]) {
      const m = system.moodScore(world, a, nowTick);
      expect(Number.isFinite(m)).toBe(true);
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThanOrEqual(1);
    }
  });

  it('meet is safe for same entity and out-of-range entities', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const b = spawn(world, 'B');
    expect(system.meet(world, a, a, 0)).toBe(0);
    expect(system.meet(world, a, 999999, 0)).toBe(0);
    expect(system.meet(world, 999999, b, 0)).toBe(0);
    expect(system.meet(world, -1, b, 0)).toBe(0);
    expect(system.meet(world, a, b, 0)).toBeGreaterThan(0);
  });

  it('recordEvent clamps intensity and mood stays valid', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    system.recordEvent(world, a, 0, 'festival', 1e9);
    system.recordEvent(world, a, 1, 'event', -1e9);
    system.recordEvent(world, a, 2, 'gathering', NaN);
    const m = system.moodScore(world, a, 2);
    expect(Number.isFinite(m)).toBe(true);
    expect(m).toBeGreaterThanOrEqual(0);
    expect(m).toBeLessThanOrEqual(1);
  });

  it('tick validation throws on negative / non-finite tick', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    expect(() => system.practice(world, a, 'farming', -1, 1)).toThrow(RangeError);
    expect(() => system.practice(world, a, 'farming', NaN, 1)).toThrow(RangeError);
    expect(() => system.decay(world, -1)).toThrow(RangeError);
    expect(() => system.moodScore(world, a, -1)).toThrow(RangeError);
    expect(() => system.meet(world, a, spawn(world, 'B'), -1)).toThrow(RangeError);
  });
});
