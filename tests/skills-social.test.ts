import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Villager } from '../src/sim/villager.js';
import { Settlement } from '../src/sim/settlement.js';
import { init as initWorker, tick as tickWorker } from '../src/worker/lifecycle.js';
import { ww } from '../src/worker/state.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import {
  SkillSocialSystem,
  RelationshipsComponent,
  SkillPracticeComponent,
  relationshipKind,
  relationshipStrength,
  ALL_SKILLS,
  type SkillId,
} from '../src/sim/skills-social.js';
import { createKnowledge, know, observe } from '../src/sim/knowledge.js';

function skillsOver(value: number): Record<SkillId, number> {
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
    skills: skillsOver(0),
    weightLimitKg: 15,
    home: null,
    workplace: null,
  });
  return id;
}

describe('skills', () => {
  it('repeated practice raises a skill from 0 toward max', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const levels: number[] = [];
    for (let t = 0; t < 1000; t++) {
      system.practice(world, a, 'farming', t);
      levels.push(system['speedFactor'](world.getComponent(a, Villager)!.skills.farming, false));
    }
    const v = world.getComponent(a, Villager)!;
    expect(v.skills.farming).toBeGreaterThan(0);
    expect(v.skills.farming).toBeLessThanOrEqual(1);
    expect(levels[levels.length - 1]).toBeGreaterThan(levels[0]);
    // All seven skills are tracked and practice is per-skill.
    for (const skill of ALL_SKILLS) {
      expect(typeof v.skills[skill]).toBe('number');
    }
  });

  it('idling decays a practiced skill', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    system.practice(world, a, 'woodcutting', 0, 5000);
    const practiced = world.getComponent(a, Villager)!.skills.woodcutting;
    expect(practiced).toBeGreaterThan(0);
    // Idle for 100 ticks; decay should reduce the level.
    for (let t = 5001; t <= 5100; t++) {
      system.decay(world, t);
    }
    const decayed = world.getComponent(a, Villager)!.skills.woodcutting;
    expect(decayed).toBeLessThan(practiced);
    // Levels never fall below the minimum.
    expect(decayed).toBeGreaterThanOrEqual(0);
  });

  it('turns a hoard of experience from a hand-edited save into levels at once', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    system.practice(world, a, 'farming', 0);
    world.getComponent(a, SkillPracticeComponent)!.xp.farming = 1e9;
    const started = performance.now();
    expect(system.practice(world, a, 'farming', 1)).toBe(1);
    expect(performance.now() - started).toBeLessThan(200);
    expect(world.getComponent(a, SkillPracticeComponent)!.xp.farming).toBeLessThan(1);
  });

  it('practicing one skill does not raise the others', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    for (let t = 0; t < 500; t++) {
      system.practice(world, a, 'hunting', t);
    }
    const v = world.getComponent(a, Villager)!;
    expect(v.skills.hunting).toBeGreaterThan(0);
    expect(v.skills.farming).toBe(0);
    expect(v.skills.healing).toBe(0);
  });
  it('education makes an adult work faster', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const before = system.speedFactor(world.getComponent(a, Villager)!.skills.building, false);
    system.educate(world, a, 0);
    const after = system.speedFactor(world.getComponent(a, Villager)!.skills.building, true);
    expect(after).toBeGreaterThan(before);
  });
});
describe('relationships', () => {
  const withDiligence = (world: World, name: string, diligence: number): number => {
    const e = spawn(world, name);
    world.getComponent(e, Villager)!.traits.diligence = diligence;
    return e;
  };

  it('a work crew all meet each other: every pair gains affinity and records the meeting', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const [a, b, c] = [spawn(world, 'A'), spawn(world, 'B'), spawn(world, 'C')];
    const loner = spawn(world, 'D');
    system.workTogether(world, [[a, b, c], [loner]], 120);
    for (const [x, y] of [
      [a, b],
      [a, c],
      [b, c],
      [b, a],
      [c, a],
      [c, b],
    ] as const) {
      const rel = world.getComponent(x, RelationshipsComponent)!;
      expect(rel.affinity[y]).toBeGreaterThan(0);
      expect(rel.metAt[y]).toBe(120);
    }
    expect(world.getComponent(loner, RelationshipsComponent)?.affinity ?? {}).toEqual({});
  });

  it('like-minded coworkers become friends; a diligent and an idle one become rivals', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const keen = withDiligence(world, 'Keen', 0.95);
    const keener = withDiligence(world, 'Keener', 0.9);
    const idle = withDiligence(world, 'Idle', 0.05);
    for (let hour = 0; hour < 200; hour++) {
      system.workTogether(
        world,
        [
          [keen, keener],
          [idle, keen],
        ],
        hour * 60,
      );
    }
    const affinity = (x: number, y: number): number => world.getComponent(x, RelationshipsComponent)!.affinity[y]!;
    expect(relationshipKind(affinity(keen, keener), null)).toBe('friend');
    expect(affinity(keen, idle)).toBeLessThan(0);
    expect(affinity(idle, keen)).toBe(affinity(keen, idle));
    expect(relationshipKind(affinity(keen, idle), null)).toBe('rival');
    expect(affinity(keen, idle)).toBeGreaterThanOrEqual(-1);
  });

  it('family ties name the relationship whatever the affinity; others go by affinity', () => {
    expect(relationshipKind(-0.9, 'spouse')).toBe('spouse');
    expect(relationshipKind(0, 'child')).toBe('child');
    expect(relationshipKind(0.9, null)).toBe('friend');
    expect(relationshipKind(0, null)).toBe('acquaintance');
    expect(relationshipKind(-0.9, null)).toBe('rival');
    // A family bond is never weaker than its kind's base strength.
    expect(relationshipStrength(0, 'spouse')).toBeGreaterThan(relationshipStrength(0, 'sibling'));
    expect(relationshipStrength(0.99, 'sibling')).toBe(0.99);
    expect(relationshipStrength(-0.4, null)).toBe(-0.4);
  });

  it('two villagers meeting both gain affinity', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const b = spawn(world, 'B');
    system.meet(world, a, b, 10, false);
    const relsA = world.getComponent(a, RelationshipsComponent)!;
    const relsB = world.getComponent(b, RelationshipsComponent)!;
    expect(relsA.affinity[b]).toBeGreaterThan(0);
    expect(relsB.affinity[a]).toBeGreaterThan(0);
    expect(relsA.metAt[b]).toBe(10);
    expect(relsB.metAt[a]).toBe(10);
  });

  it('meeting at a gathering place gives a larger affinity bump', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const b = spawn(world, 'B');
    const bonusAtGathering = system.meet(world, a, b, 1, true);
    const a2 = spawn(world, 'A2');
    const b2 = spawn(world, 'B2');
    const bonusElsewhere = system.meet(world, a2, b2, 1, false);
    expect(bonusAtGathering).toBeGreaterThan(bonusElsewhere);
  });
});

describe('gossip', () => {
  it('two villagers meeting at a gathering place both learn a gossip item one of them knew', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    const b = spawn(world, 'B');
    const knowA = createKnowledge();
    const knowB = createKnowledge();
    observe(knowA, 'wolf-at-north-ridge', true, 5);
    // b knows nothing of the item yet.
    expect(know(knowB, 'wolf-at-north-ridge')).toBeUndefined();

    system.meet(world, a, b, 10, true);
    system.exchangeGossip(knowA, knowB, 10);

    // both now know the item: A observed it ('seen'), B learned it via gossip ('told').
    const entryA = know(knowA, 'wolf-at-north-ridge');
    const entryB = know(knowB, 'wolf-at-north-ridge');
    expect(entryA?.value).toBe(true);
    expect(entryA?.source).toBe('seen');
    expect(entryA?.learnedAt).toBe(5);
    expect(entryB?.value).toBe(true);
    expect(entryB?.source).toBe('told');
    expect(entryB?.learnedAt).toBe(10);
  });
});

describe('mood', () => {
  it('mood moves from 0.5 after recent events and fades out of the memory window', () => {
    const world = new World();
    const system = new SkillSocialSystem();
    const a = spawn(world, 'A');
    expect(system.moodScore(world, a, 0)).toBe(0.5);
    system.recordEvent(world, a, 10, 'festival', 1);
    expect(system.moodScore(world, a, 10)).toBeGreaterThan(0.5);
    // well outside the memory window (4320 ticks) it returns to baseline.
    expect(system.moodScore(world, a, 5000)).toBe(0.5);
  });
  describe('settlement wiring: skills, mood and relationships are stepped each tick', () => {
    it('skills rise with work practice across settlement ticks and mood is computed', () => {
      // The full worker town: its council builds workplaces on the map and
      // villagers walk to them. A worker practises only at a job (src/sim/jobs.ts).
      initWorker(42);
      const ticks = 30 * TICKS_PER_DAY; // one month of game minutes
      for (let t = 0; t < ticks; t++) {
        tickWorker();
      }
      const settlement = ww.settlement!;
      const villagers = settlement.getVillagers();
      expect(villagers.length).toBeGreaterThan(0);
      // Every living villager exposes a full skill record and a mood score.
      for (const v of villagers) {
        if (v.dead) continue;
        for (const skill of ALL_SKILLS) {
          expect(typeof v.skills[skill]).toBe('number');
          expect(Number.isFinite(v.skills[skill])).toBe(true);
          expect(v.skills[skill]).toBeGreaterThanOrEqual(0);
          expect(v.skills[skill]).toBeLessThanOrEqual(1);
        }
        expect(typeof v.mood).toBe('number');
        expect(v.mood).toBeGreaterThanOrEqual(0);
        expect(v.mood).toBeLessThanOrEqual(1);
      }
      // Villagers that keep the 'work' goal practice their trade skill each tick,
      // so at least one skill should have risen above its starting 0.
      const anySkillRaised = villagers.some((v) => !v.dead && ALL_SKILLS.some((skill) => v.skills[skill] > 0));
      expect(anySkillRaised).toBe(true);
    });

    it('settlement is deterministic with skills wired in', () => {
      const run = (seed: number) => {
        const settlement = new Settlement(seed);
        for (let t = 0; t < 5 * TICKS_PER_DAY; t++) {
          settlement.tick();
        }
        return settlement.getVillagers().map((v) => [v.entity, v.skills.farming, v.skills.woodcutting, v.mood]);
      };
      // Same seed always yields the same skills, mood and entity ordering.
      expect(run(11)).toEqual(run(11));
    });
  });
});
