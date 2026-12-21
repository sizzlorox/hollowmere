/**
 * Regression test for the starvation desync fixed in the FoodSystem.
 *
 * Bug: FoodSystem.onDay called genealogy.recordDeath('starvation'), which killed
 * the genealogy record but left the matching ECS villager alive (unlike
 * Settlement.applyKill, which marks both). A living ECS mother could then still
 * conceive, and at birth reconcileLifecycle called genealogy.recordChild(...)
 * which throws RangeError("mother ... is missing or dead").
 *
 * Fix: FoodSystem.onDay now also calls ctx.markGenealogyDeath(victimId, ...),
 * which marks the ECS villager dead, keeping genealogy and ECS in sync.
 *
 * This test is deterministic: a single living genealogy villager means
 * recordDeath('starvation') always picks her (genealogy id 0), and one day of
 * zero food with a single villager produces exactly one starvation death.
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Villager } from '../src/sim/villager.js';
import { Genealogy } from '../src/sim/genealogy.js';
import { starvationDeathsToday, type DeathCause } from '../src/sim/needs.js';
import { Xoshiro128StarStar } from '../src/sim/rng.js';
import { FoodSystem } from '../src/sim/settlement.js';

function spawnMother(world: World): number {
  const e = world.createEntity();
  world.addComponent(e, Villager, {
    name: 'mother',
    sex: 'female',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: {},
    weightLimitKg: 15,
    home: null,
    workplace: null,
    homeTile: [0, 0],
  });
  return e;
}

/** Minimal SimContext slice that FoodSystem.onDay reads. */
function makeCtx(
  genealogy: Genealogy,
  markGenealogyDeath: (id: number, cause: DeathCause) => void,
  opts: { population?: number; roll?: () => number } = {},
): Parameters<FoodSystem['onDay']>[0] {
  return {
    tick: 0,
    dayChanged: true,
    yearChanged: false,
    rng: { nextFloat: opts.roll ?? (() => 0) },
    clock: { dayOfYear: 0 },
    tuning: {
      foodPerPersonPerDay: 0.1,
      starvationGraceDays: 40,
      rationSafeShare: 0.5,
    } as never,
    state: {
      population: opts.population ?? 1,
      food: 0,
      deathsThisYear: 0,
      deathsByCause: { starvation: 0, cold: 0, thirst: 0, health: 0, oldAge: 0, infant: 0, fire: 0, disease: 0, famine: 0, storm: 0, flood: 0, wolf: 0, blight: 0, livestock: 0, accident: 0, other: 0 },
    } as never,
    genealogy,
    markGenealogyDeath,
  } as never;
}

describe('FoodSystem starvation keeps genealogy and ECS in sync', () => {
  it('marks the ECS villager dead when a starvation death occurs', () => {
    const world = new World();
    const mother = spawnMother(world);
    expect(world.getComponent(mother, Villager)!.dead).toBe(false);

    const genealogy = new Genealogy(1);
    genealogy.init(1); // exactly one living villager, genealogy id 0

    // genealogy id 0 -> ECS entity `mother`, mirroring Settlement's map.
    const genealogyToEntity = new Map([[0, mother]]);

    let markedId: number | null = null;
    const markGenealogyDeath = (id: number, cause: DeathCause): void => {
      markedId = id;
      const entity = genealogyToEntity.get(id);
      if (entity === undefined) return;
      const v = world.getComponent(entity, Villager);
      if (v && !v.dead) {
        v.dead = true;
        v.causeOfDeath = cause;
      }
    };

    const foodSystem = new FoodSystem();
    const ctx = makeCtx(genealogy, markGenealogyDeath);
    foodSystem.onDay(ctx);

    expect(markedId).toBe(0);
    expect(world.getComponent(mother, Villager)!.dead).toBe(true);
    expect(world.getComponent(mother, Villager)!.causeOfDeath).toBe('starvation');
    expect(genealogy.getVillagers()[0].dead).toBe(true);
    expect(ctx.state.population).toBe(0);
    expect(ctx.state.deathsByCause.starvation).toBe(1);
  });
});

describe('starvationDeathsToday: hunger thins a town, it does not erase it in a week', () => {
  it('expects unfed / survivalDays deaths, the fraction settled by one roll', () => {
    expect(starvationDeathsToday(20, 40, 0.49)).toBe(1); // 0.5 expected, roll below it
    expect(starvationDeathsToday(20, 40, 0.51)).toBe(0);
    expect(starvationDeathsToday(100, 40, 0.99)).toBe(2); // 2.5 expected
    expect(starvationDeathsToday(100, 40, 0.0)).toBe(3);
  });

  it('never kills on a fed day, nor more people than went unfed', () => {
    expect(starvationDeathsToday(0, 40, 0)).toBe(0);
    expect(starvationDeathsToday(-5, 40, 0)).toBe(0);
    expect(starvationDeathsToday(3, 0.5, 0)).toBe(3);
  });
});

describe('FoodSystem: a town that runs out of food', () => {
  const starve = (population: number, days: number, seed: number): number => {
    const genealogy = new Genealogy(seed);
    genealogy.init(population);
    const rng = new Xoshiro128StarStar(seed);
    const ctx = makeCtx(genealogy, () => undefined, { population, roll: () => rng.nextFloat() });
    const food = new FoodSystem();
    for (let d = 0; d < days; d++) food.onDay(ctx);
    expect(ctx.state.deathsByCause.starvation).toBe(population - ctx.state.population);
    return ctx.state.population;
  };

  it('does not take one death a day whatever the size: a hamlet of 8 lives through ten hungry days', () => {
    for (const seed of [1, 2, 3, 4, 5]) expect(starve(8, 10, seed)).toBeGreaterThanOrEqual(4);
  });

  it('a month without food kills many but leaves survivors to rebuild', () => {
    const left = [1, 2, 3, 4, 5].map((seed) => starve(40, 30, seed));
    for (const n of left) {
      expect(n).toBeGreaterThan(8);
      expect(n).toBeLessThan(36);
    }
  });

  it('a whole year without food kills everyone', () => {
    expect(starve(40, 360, 9)).toBe(0);
  });
});
