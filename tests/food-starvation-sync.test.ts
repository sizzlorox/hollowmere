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
import { FoodSystem, HARVEST_DAY_OF_YEAR, Settlement, type WorldState } from '../src/sim/settlement.js';
import { EconomySystem } from '../src/sim/economy.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { ITEM_TYPES } from '../src/sim/items.js';
import simData from '../data/tuning.js';
import { foundingState } from '../src/sim/town-types.js';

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
  const economy = new EconomySystem(1);
  const state = Object.assign(foundingState(economy, opts.population ?? 1), { bodyReserveDays: 40 });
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
    state,
    economy,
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

/**
 * Towns starved beside a full granary (queue manual:a7c2853c): the settlement
 * food pool (FoodSystem) never drew on the economy's grain, flour and bread.
 * Seed 45 starved from 46 to 6 people holding 1200-2700 kg of grain. A town
 * whose pool is empty eats from its granary before anyone goes hungry.
 */
describe('famine draws on the settlement granary', () => {
  const STARVE_TUNING = { foodPerPersonPerDay: 0.1, starvationGraceDays: 40, rationSafeShare: 0.5 };

  /** FoodSystem for `days` days from `startDay` on an empty pool, beside `economy`. */
  const runOnEmptyPool = (economy: EconomySystem, population: number, days: number, startDay: number) => {
    const genealogy = new Genealogy(7);
    genealogy.init(population);
    const rng = new Xoshiro128StarStar(7);
    const state = Object.assign(foundingState(economy, population), {
      bodyReserveDays: STARVE_TUNING.starvationGraceDays,
    });
    const food = new FoodSystem();
    for (let d = 0; d < days; d++) {
      food.onDay({
        clock: { dayOfYear: (startDay + d) % 360, season: 1 },
        rng: { nextFloat: () => rng.nextFloat() },
        tuning: STARVE_TUNING,
        state,
        genealogy,
        economy,
        markGenealogyDeath: () => {},
      } as never);
    }
    return state;
  };

  it('a town with an empty pool and a full granary loses nobody, and eats the grain', () => {
    // 40 people eat 4 kg a day: 60 days is 240 kg of a 2000 kg granary.
    const economy = new EconomySystem(1, new Map([['grain', 2000]]));
    const state = runOnEmptyPool(economy, 40, 60, HARVEST_DAY_OF_YEAR - 120);
    expect(state.deathsByCause.starvation).toBe(0);
    expect(state.population).toBe(40);
    expect(economy.getStock('grain')).toBeCloseTo(2000 - 60 * 4, 5);
  });

  it('the same town with a bare granary starves, so the granary is what saved it', () => {
    const economy = new EconomySystem(1, new Map());
    const state = runOnEmptyPool(economy, 40, 60, HARVEST_DAY_OF_YEAR - 120);
    expect(state.deathsByCause.starvation).toBeGreaterThan(10);
  });

  it('a thin granary is rationed to the harvest, not eaten at full meals then nothing', () => {
    // 60 days to harvest x 4 kg = 240 kg wanted; 150 kg is 62 % rations, above
    // the safe half (and 60 days of it does not spend the 40-day body reserve).
    // Eaten at full meals, it would be gone in 37 days and 23 bare days kill.
    const economy = new EconomySystem(1, new Map([['grain', 150]]));
    const state = runOnEmptyPool(economy, 40, 60, HARVEST_DAY_OF_YEAR - 60);
    expect(state.deathsByCause.starvation).toBe(0);
    expect(economy.getStock('grain')).toBeLessThan(5);
  });

  it("a dairy's milk does not carry a handful as far as the same weight of grain", () => {
    const starvedOn = (good: string): number =>
      runOnEmptyPool(new EconomySystem(1, new Map([[good, 200]])), 15, 150, HARVEST_DAY_OF_YEAR - 150).deathsByCause
        .starvation;
    expect(starvedOn('grain')).toBe(0);
    expect(starvedOn('milk')).toBeGreaterThan(0);
  });

  it('eats the pool before the granary: grain stays put while the pool feeds the town', () => {
    const economy = new EconomySystem(
      1,
      new Map([
        ['food', 1000],
        ['grain', 500],
      ]),
    );
    const genealogy = new Genealogy(3);
    genealogy.init(10);
    const state = foundingState(economy, 10);
    new FoodSystem().onDay({
      clock: { dayOfYear: HARVEST_DAY_OF_YEAR - 30, season: 1 },
      rng: { nextFloat: () => 0 },
      tuning: STARVE_TUNING,
      state,
      genealogy,
      economy,
      markGenealogyDeath: () => {},
    } as never);
    expect(state.food).toBeCloseTo(999);
    expect(economy.getStock('grain')).toBe(500);
  });
});

describe('EconomySystem famine food', () => {
  it('counts every edible stock and nothing else', () => {
    const economy = new EconomySystem(
      1,
      new Map([
        ['grain', 100],
        ['flour', 20],
        ['bread', 5],
        ['log', 400],
        ['firewood', 50],
      ]),
    );
    expect(economy.famineFoodKg()).toBeCloseTo(125);
  });

  it('counts milk, mostly water, for the calories in it and not its weight', () => {
    const milk = ITEM_TYPES.get('milk')!;
    const share = milk.calories / milk.weightKg / simData.settlement.mealCaloriesPerKg;
    expect(share).toBeLessThan(0.5);
    const economy = new EconomySystem(1, new Map([['milk', 100]]));
    expect(economy.famineFoodKg()).toBeCloseTo(100 * share);
    // A meal of milk takes the more of it, and there is no more than there is.
    expect(economy.drawFamineFood(4, 1)).toBeCloseTo(4);
    expect(economy.getStock('milk')).toBeCloseTo(100 - 4 / share);
    expect(economy.drawFamineFood(500, 1)).toBeCloseTo(100 * share - 4);
    expect(economy.getStock('milk')).toBe(0);
  });

  it('draws the most perishable food first and never more than is stored', () => {
    const economy = new EconomySystem(
      1,
      new Map([
        ['grain', 100],
        ['bread', 5],
        ['log', 400],
      ]),
    );
    // Bread rots in days, grain keeps for years: the bread goes first.
    expect(economy.drawFamineFood(3, 1)).toBeCloseTo(3);
    expect(economy.getStock('bread')).toBeCloseTo(2);
    expect(economy.getStock('grain')).toBe(100);
    expect(economy.drawFamineFood(500, 1)).toBeCloseTo(102);
    expect(economy.famineFoodKg()).toBe(0);
    expect(economy.getStock('log')).toBe(400);
  });

  it('draws nothing for a non-positive or non-finite request', () => {
    const economy = new EconomySystem(1, new Map([['grain', 100]]));
    expect(economy.drawFamineFood(0, 0)).toBe(0);
    expect(economy.drawFamineFood(-5, 0)).toBe(0);
    expect(economy.drawFamineFood(Number.NaN, 0)).toBe(0);
    expect(economy.getStock('grain')).toBe(100);
  });
});

describe('Settlement: agent villagers eat from the granary when the pool is empty', () => {
  const EDIBLE = [
    'food',
    'grain',
    'flour',
    'bread',
    'driedFood',
    'milk',
    'cheese',
    'fruit',
    'wildFood',
    'game',
    'fish',
    'eggs',
  ];

  /** Seed 42 with an empty food pool and the given granary, run `days` days. */
  const starvedAfter = (granaryGrainKg: number, days: number): number => {
    const s = new Settlement(42);
    const state: WorldState = s.getState();
    state.economy.stocks = [
      ...state.economy.stocks.filter(([id]) => !EDIBLE.includes(id)),
      ...(granaryGrainKg > 0 ? [['grain', granaryGrainKg] as [string, number]] : []),
    ];
    s.setState(state);
    for (let t = 0; t < days * TICKS_PER_DAY; t++) s.tick();
    return s.getDeathsByCause().starvation;
  };

  it('nobody starves in a week beside a full granary', () => {
    expect(starvedAfter(2000, 7)).toBe(0);
  });

  it('with a bare granary the same town starves within the week', () => {
    expect(starvedAfter(0, 7)).toBeGreaterThan(0);
  });
});
