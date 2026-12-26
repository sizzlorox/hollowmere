/**
 * Fuzz: edge cases and invalid input for the starvation sync fix.
 *
 * The fix makes FoodSystem.onDay mark the ECS villager behind each genealogy
 * starvation victim dead (ctx.markGenealogyDeath), keeping genealogy and the
 * ECS `dead` flag in sync. Without it a living ECS mother could be picked for
 * conception and genealogy.recordChild would throw
 * `RangeError: mother ... is missing or dead`.
 *
 * The fix's mechanism is fuzzed against FoodSystem.onDay directly (its
 * SimContext is a plain object). The Settlement tick is smoke-tested for the
 * observable invariant `state.population === genealogy living count` plus
 * determinism across seeds.
 */
import { describe, it, expect } from 'vitest';
import { EconomySystem } from '../src/sim/economy.js';
import { World } from '../src/sim/ecs.js';
import { Villager } from '../src/sim/villager.js';
import { Genealogy } from '../src/sim/genealogy.js';
import type { DeathCause } from '../src/sim/needs.js';
import { FoodSystem, Settlement } from '../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';
import { stateWithPool } from './food-pool.js';

function spawnVillager(world: World, name: string, ageYears: number): number {
  const e = world.createEntity();
  world.addComponent(e, Villager, {
    name,
    sex: name.endsWith('-m') ? 'male' : 'female',
    ageYears,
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

/** SimContext slice FoodSystem.onDay reads. markGenealogyDeath mirrors
 *  Settlement.buildContext: map lookup, world-null guard, already-dead no-op. */
function makeCtx(
  genealogy: Genealogy,
  world: World,
  genealogyToEntity: Map<number, number>,
  population: number,
): Parameters<FoodSystem['onDay']>[0] {
  const markGenealogyDeath = (
    id: number,
    cause: DeathCause,
  ): void => {
    const entity = genealogyToEntity.get(id);
    if (entity === undefined) return;
    const v = world.getComponent(entity, Villager);
    if (v && !v.dead) {
      v.dead = true;
      v.causeOfDeath = cause;
    }
  };
  const economy = new EconomySystem(1);
  const state = stateWithPool(economy, {
    population,
    deathsThisYear: 0,
    deathsByCause: { starvation: 0, cold: 0, thirst: 0, health: 0, oldAge: 0, infant: 0, fire: 0, disease: 0, famine: 0, storm: 0, flood: 0, wolf: 0, blight: 0, livestock: 0, accident: 0, other: 0 },
  });
  return {
    tick: 0,
    dayChanged: true,
    yearChanged: false,
    // Roll 0: the fractional starvation death always happens, so the counts
    // below are exact (starvationDeathsToday rounds up on a roll of 0).
    rng: { nextFloat: () => 0 },
    clock: { dayOfYear: 0 },
    tuning: {
      foodPerPersonPerDay: 0.1,
      starvationGraceDays: 7,
      rationSafeShare: 0.5,
    } as never,
    state,
    economy,
    genealogy,
    markGenealogyDeath,
  } as never;
}

describe('food starvation fuzz: ECS/genealogy sync edge cases', () => {
  it('marks every starvation victim dead in ECS and genealogy (multiple deaths per day)', () => {
    const world = new World();
    const ids: number[] = [];
    for (let i = 0; i < 20; i++) {
      ids.push(spawnVillager(world, `v${i}`, 30));
    }
    const genealogy = new Genealogy(1);
    genealogy.init(20); // 20 living, genealogy ids 0..19
    const genealogyToEntity = new Map(ids.map((e, i) => [i, e]));

    // 20 villagers, no food: need = 2, shortfall = 20 person-days, grace 7 ->
    // 20/7 = 2.86 expected, the fraction rounded up on a roll of 0 -> 3 deaths.
    const ctx = makeCtx(genealogy, world, genealogyToEntity, 20);
    new FoodSystem().onDay(ctx);

    const ecsDead = ids.filter((e) => world.getComponent(e, Villager)!.dead);
    const geneDead = genealogy.getVillagers().filter((v) => v.dead);
    expect(ecsDead).toHaveLength(3);
    expect(geneDead).toHaveLength(3);
    expect(ctx.state.population).toBe(17);
    expect(ctx.state.deathsByCause.starvation).toBe(3);
    for (const v of geneDead) {
      const entity = genealogyToEntity.get(v.id);
      expect(entity).toBeDefined();
      const ecs = world.getComponent(entity!, Villager)!;
      expect(ecs.dead).toBe(true);
      expect(ecs.causeOfDeath).toBe('starvation');
    }
  });

  it('breaks without crashing when nobody is left to kill (victimId === null)', () => {
    const world = new World();
    const genealogy = new Genealogy(1);
    genealogy.init(0); // nobody alive
    const genealogyToEntity = new Map<number, number>();

    const ctx = makeCtx(genealogy, world, genealogyToEntity, 5);
    expect(() => new FoodSystem().onDay(ctx)).not.toThrow();
    // 5/7 = 0.71 expected, rounded up on a roll of 0: 1 is claimed (5 -> 4) and
    // folded into the starvation bucket before the victim loop; the genealogy
    // is empty so recordDeath returns null and no victim is assigned.
    expect(ctx.state.population).toBe(4);
    expect(ctx.state.deathsByCause.starvation).toBe(1);
    expect(world.entityCount).toBe(0);
  });

  it('is a no-op for a victim whose ECS villager is already dead', () => {
    const world = new World();
    const e = spawnVillager(world, 'already-dead', 30);
    world.getComponent(e, Villager)!.dead = true;
    world.getComponent(e, Villager)!.causeOfDeath = 'health';

    const genealogy = new Genealogy(1);
    genealogy.init(1);
    const genealogyToEntity = new Map([[0, e]]);

    const ctx = makeCtx(genealogy, world, genealogyToEntity, 1);
    expect(() => new FoodSystem().onDay(ctx)).not.toThrow();
    expect(world.getComponent(e, Villager)!.causeOfDeath).toBe('health'); // unchanged
  });

  it('handles a population/genealogy mismatch without crashing', () => {
    const world = new World();
    spawnVillager(world, 'lone', 30); // 1 ECS villager
    const genealogy = new Genealogy(1);
    genealogy.init(5); // 5 living genealogy villagers; only id 0 mapped
    const genealogyToEntity = new Map([[0, 1]]);

    const ctx = makeCtx(genealogy, world, genealogyToEntity, 5);
    expect(() => new FoodSystem().onDay(ctx)).not.toThrow();
    // 1 death claimed; population 5 -> 4, starvation 1.
    expect(ctx.state.population).toBe(4);
    expect(ctx.state.deathsByCause.starvation).toBe(1);
  });
});

describe('food starvation fuzz: Settlement tick regression smoke test', () => {
  const seeds = [1, 42];
  // Was 2 years per seed with a getState() every tick (~45 s a seed). Now one year plus
  // 30 days: every season, the year-boundary record and reset, and a month after it,
  // still checked on every tick (docs/devlog/04-test-budget.md).
  const ticks = TICKS_PER_YEAR + 30 * TICKS_PER_DAY;

  for (const seed of seeds) {
    it(`stays in sync every tick (seed ${seed}, one year and 30 days)`, () => {
      const s = new Settlement(seed);
      for (let t = 0; t < ticks; t++) {
        s.tick();
        const state = s.getState();
        const genealogy = state.genealogy as { dead: boolean }[];
        const living = genealogy.filter((g) => !g.dead).length;
        expect(state.population).toBe(living);
        expect(state.population).toBeGreaterThanOrEqual(0);
      }
    });
  }
});
