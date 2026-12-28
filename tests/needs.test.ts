import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import {
  type DeathCause,
  type LifeEnd,
  type NeedsInputs,
  NeedsEngine,
  createNeeds,
} from '../src/sim/needs.js';
import { Settlement, type WorldState } from '../src/sim/settlement.js';
import { ITEM_TYPES } from '../src/sim/items.js';
import { NeedsSystem, Villager, NeedsComponent } from '../src/sim/villager.js';
import simData from '../data/sim.json';
import { withFoodPool } from './food-pool.js';

/** No food anywhere: the pool is bare and so is the granary (the settler
 *  cart's grain), which the town eats once the pool is empty. */
function emptyAllFood(state: WorldState): void {
  state.economy.stocks = withFoodPool(state, 0).economy.stocks.filter(([id]) => !ITEM_TYPES.get(id)?.edible);
}

const TICKS_PER_DAY = 1440;
const tuning = simData.needs as unknown as Record<string, unknown>;
const villagerTuning = simData.villager as unknown as Record<string, unknown>;

/** Tick at which hunger reaches 0 with no food, given the data-driven decay. */
const starvationTick = Math.ceil(
  (1 / (tuning.decayPerDay as Record<string, number>).hunger) * TICKS_PER_DAY,
);

function freshNeeds(): NeedsComponent {
  return new NeedsComponent(createNeeds());
}

function baseInputs(overrides: Partial<NeedsInputs> = {}): NeedsInputs {
  return {
    temperature: (tuning.warmth as Record<string, number>).comfortTemperature,
    sheltered: true,
    homeFirewood: true,
    clothingCondition: 1,
    ate: true,
    drank: true,
    slept: true,
    socialized: true,
    feltSafe: true,
    feltPurposeful: true,
    ageYears: 30,
    ...overrides,
  };
}

function runUntilDead(
  engine: NeedsEngine,
  needs: NeedsComponent,
  inputs: NeedsInputs,
  maxTicks: number,
): { dead: boolean; cause: DeathCause | null; tick: number } {
  for (let t = 1; t <= maxTicks; t++) {
    const result = engine.update(needs, inputs, 1);
    if (result.dead) {
      return { dead: true, cause: result.cause, tick: t };
    }
  }
  return { dead: false, cause: null, tick: maxTicks };
}

describe('needs: starvation (no food)', () => {
  it('reaches hunger 0 and dies of starvation on the data-driven schedule', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    const inputs = baseInputs({ ate: false });

    // One tick before the scheduled starvation: still alive, hunger above 0.
    const before = runUntilDead(engine, needs, inputs, starvationTick - 1);
    expect(before.dead).toBe(false);
    expect(needs.hunger).toBeGreaterThan(0);

    // The starvation tick itself: dead of starvation, hunger at 0.
    const result = engine.update(needs, inputs, 1);
    expect(result.dead).toBe(true);
    expect(result.cause).toBe('starvation');
    expect(needs.hunger).toBe(0);

    // Unmet hunger has already reduced health before death.
    expect(needs.health).toBeLessThan(1);
    expect(needs.health).toBeGreaterThan(0);
  });
});

describe('needs: warmth', () => {
  it('drops in the cold without clothing or firewood and kills by cold', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    const bare = baseInputs({
      temperature: -10,
      sheltered: false,
      homeFirewood: false,
      clothingCondition: 0,
      ate: true, // keep hunger out of this
    });

    // After a few hours in the cold, warmth has dropped below its start.
    for (let t = 0; t < 200; t++) {
      engine.update(needs, bare, 1);
    }
    expect(needs.warmth).toBeLessThan(1);

    // Without clothing or firewood the villager dies of cold within a day.
    const outcome = runUntilDead(engine, needs, bare, TICKS_PER_DAY);
    expect(outcome.dead).toBe(true);
    expect(outcome.cause).toBe('cold');
  });

  it('keeps warmth higher with shelter, firewood and clothing in the same cold', () => {
    const engine = new NeedsEngine();
    const bare = freshNeeds();
    const clothed = freshNeeds();
    const cold = { temperature: -10, sheltered: false, homeFirewood: false, clothingCondition: 0 };
    const warm = { temperature: -10, sheltered: true, homeFirewood: true, clothingCondition: 1 };
    const base = baseInputs();

    let bareDeathTick: number | null = null;
    for (let t = 1; t <= TICKS_PER_DAY; t++) {
      const bareResult = engine.update(bare, { ...base, ...cold }, 1);
      engine.update(clothed, { ...base, ...warm }, 1);
      if (bareResult.dead && bareDeathTick === null) {
        bareDeathTick = t;
        break;
      }
    }
    expect(bareDeathTick).not.toBeNull();
    expect(bare.warmth).toBe(0);
    // Same cold, same duration: clothed villager is still warm and alive.
    expect(clothed.warmth).toBeGreaterThan(0);
    expect(clothed.warmth).toBeGreaterThan(bare.warmth);
  });
});

describe('needs: health', () => {
  it('reduces health when a need is unmet', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    needs.thirst = 0; // dehydrated, everything else provided
    const inputs = baseInputs({ drank: false });

    for (let t = 0; t < TICKS_PER_DAY; t++) {
      engine.update(needs, inputs, 1);
    }
    expect(needs.health).toBeLessThan(1);
    expect(needs.health).toBeGreaterThan(0);
  });

  it('does not reduce health when all needs are met', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    const inputs = baseInputs();

    for (let t = 0; t < TICKS_PER_DAY; t++) {
      engine.update(needs, inputs, 1);
    }
    expect(needs.health).toBe(1);
  });

  // BRIEF "Purpose and mood": mood affects work speed, fertility and leaving.
  // Loneliness, fear and idleness lower mood; they do not wound the body.
  it('lonely, unsafe and idle for a season: mood falls, health does not', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    const inputs = baseInputs({ socialized: false, feltSafe: false, feltPurposeful: false });

    const result = runUntilDead(engine, needs, inputs, 90 * TICKS_PER_DAY);
    expect(result.dead).toBe(false);
    expect(needs.social).toBe(0);
    expect(needs.safety).toBe(0);
    expect(needs.purpose).toBe(0);
    expect(needs.mood).toBeLessThan(0.7);
    expect(needs.health).toBe(1);
  });
});

describe('needs system (ECS integration)', () => {
  it('kills a villager of starvation through the world query', () => {
    const world = new World();
    const villager = world.createEntity();
    world.addComponent(
      villager,
      Villager,
      {
        name: 'Ada',
        sex: 'female',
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
        weightLimitKg: (villagerTuning as Record<string, number>).weightLimitKg,
        home: null,
        workplace: null,
      },
    );
    world.addComponent(villager, NeedsComponent, createNeeds());

    const system = new NeedsSystem(new NeedsEngine());
    let deaths: { entity: number; cause: DeathCause }[] = [];
    for (let t = 0; t < starvationTick; t++) {
      deaths = system.tick(world, 10, (_e, v, _n, _c) => ({
        ...baseInputs({ ate: false }),
        ageYears: v.ageYears,
      }));
      if (deaths.length > 0) {
        break;
      }
    }
    expect(deaths.length).toBe(1);
    expect(deaths[0].cause).toBe('starvation');

    const v = world.getComponent(villager, Villager)!;
    expect(v.dead).toBe(true);
    expect(v.causeOfDeath).toBe('starvation');
  });
});
describe('needs: invalid dtTicks (boundary validation)', () => {
  it('rejects negative dtTicks without mutating needs', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    needs.hunger = 0.1;
    const inputs = baseInputs({ ate: false });
    expect(() => engine.update(needs, inputs, -1440)).toThrow(RangeError);
    // validation happens before any mutation: needs are unchanged
    expect(needs.hunger).toBe(0.1);
    expect(needs.health).toBe(1);
  });

  it('rejects NaN dtTicks', () => {
    const engine = new NeedsEngine();
    expect(() => engine.update(freshNeeds(), baseInputs(), NaN)).toThrow(RangeError);
  });

  it('rejects Infinity dtTicks', () => {
    const engine = new NeedsEngine();
    expect(() => engine.update(freshNeeds(), baseInputs(), Infinity)).toThrow(RangeError);
  });

  it('rejects non-numeric dtTicks (null, undefined, string, object)', () => {
    const engine = new NeedsEngine();
    const inputs = baseInputs();
    for (const bad of [null, undefined, '10', {}]) {
      expect(() => engine.update(freshNeeds(), inputs, bad as unknown as number)).toThrow(RangeError);
    }
  });

  it('accepts dtTicks 0 as a no-op tick', () => {
    const engine = new NeedsEngine();
    const needs = freshNeeds();
    needs.hunger = 0.1;
    const inputs = baseInputs({ ate: false });
    const result = engine.update(needs, inputs, 0);
    expect(result.dead).toBe(false);
    expect(needs.hunger).toBe(0.1);
  });

  it('NeedsSystem.tick rejects negative dtTicks before any villager is mutated', () => {
    const world = new World();
    const entity = world.createEntity();
    world.addComponent(entity, Villager, {
      name: 'Ada',
      sex: 'female',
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
    world.addComponent(entity, NeedsComponent, createNeeds());

    const system = new NeedsSystem(new NeedsEngine());
    expect(() =>
      system.tick(world, -5, (_e, v, _n, _c) => baseInputs({ ageYears: v.ageYears })),
    ).toThrow(RangeError);

    const v = world.getComponent(entity, Villager)!;
    expect(v.dead).toBe(false);
    expect(v.causeOfDeath).toBeNull();
  });
});

describe('settlement: per-villager needs wired into the tick (M2)', () => {
  it('spawns 8 villager entities with Needs after init', () => {
    const s = new Settlement(42);
    const villagers = s.getVillagers();
    expect(villagers).toHaveLength(8);
    expect(s.getPopulation()).toBe(8);
    for (const v of villagers) {
      expect(v.dead).toBe(false);
      expect(v.causeOfDeath).toBeNull();
      expect(v.health).toBeGreaterThanOrEqual(0);
      expect(v.health).toBeLessThanOrEqual(1);
      expect(v.hunger).toBeGreaterThanOrEqual(0);
      expect(v.hunger).toBeLessThanOrEqual(1);
    }
  });

  it('updates needs every tick', () => {
    const s = new Settlement(3);
    const state = s.getState();
    emptyAllFood(state); // unfed: hunger must decay, so needs demonstrably update
    // Today's day block already ran, so no famine is declared yet and nobody
    // is on famine rations: the empty store means nobody eats.
    state.tickCount = TICKS_PER_DAY;
    s.setState(state);
    const before = s.getVillagers()[0];
    for (let t = 0; t < 100; t++) s.tick();
    const after = s.getVillagers()[0];
    expect(after.entity).toBe(before.entity);
    expect(after.hunger).toBeLessThan(before.hunger);
    expect(after.hunger).toBeGreaterThanOrEqual(0);
      expect(after.health).toBeGreaterThanOrEqual(0);
    expect(after.health).toBeLessThanOrEqual(1);
  });

  it('starves a settler deterministically per seed when there is no food', () => {
    // An empty store is a famine: the food system's daily hazard picks who
    // starves (needs.ts starvationDeathsToday), so the first death takes days.
    const starveToDeath = (seed: number): { deathTick: number; cause: LifeEnd } => {
      const s = new Settlement(seed);
      const state = s.getState();
      emptyAllFood(state);
      s.setState(state);
      let deathTick = 0;
      let cause: LifeEnd | null = null;
      // Spring: no harvest falls inside the 60 days, so the store stays empty.
      for (let day = 1; day <= 60 && cause === null; day++) {
        for (let t = 0; t < TICKS_PER_DAY; t++) s.tick();
        const victim = s.getVillagers().find((v) => v.dead);
        if (victim) {
          deathTick = s.getTickCount();
          cause = victim.causeOfDeath ?? null;
        }
      }
      expect(cause).not.toBeNull();
      return { deathTick, cause: cause! };
    };

    // Same seed => same death tick and cause: deterministic per seed.
    expect(starveToDeath(1)).toEqual(starveToDeath(1));
    expect(starveToDeath(1).cause).toBe('starvation');

    // On famine rations the needs engine does not starve everyone in two
    // days: hunger reaches 0 at ~tick 2880 for a villager who eats nothing.
    const s = new Settlement(2);
    const state = s.getState();
    emptyAllFood(state);
    s.setState(state);
    for (let t = 0; t < 4 * TICKS_PER_DAY; t++) s.tick();
    // Rations are the famine's doing: the empty store was declared one.
    expect(s.getDisasterEvents().some((e) => e.type === 'famine')).toBe(true);
    const alive = s.getVillagers().filter((v) => !v.dead);
    expect(alive.length).toBeGreaterThan(0);
    for (const v of alive) expect(v.hunger).toBeGreaterThan(0.2);
  });
});
describe('settlement: needs survive save/load (M2)', () => {
  it('restores per-villager needs from setState instead of resetting to full', () => {
    const s = new Settlement(7);
    const state = s.getState();
    emptyAllFood(state); // unfed: needs decay
    state.tickCount = TICKS_PER_DAY; // day block already ran: no famine rations yet
    s.setState(state);
    for (let t = 0; t < 600; t++) s.tick(); // ~8.3h, hunger decays below 1

    const before = s.getVillagers();
    const saved = s.getState();

    const s2 = new Settlement(999);
    s2.setState(saved);
    const after = s2.getVillagers();

    expect(after).toHaveLength(before.length);
    // At least one villager is genuinely hungry, so the test is not vacuous.
    expect(before.some((v) => v.hunger < 0.99)).toBe(true);
    for (let i = 0; i < before.length; i++) {
      expect(after[i].hunger).toBeCloseTo(before[i].hunger, 6);
      expect(after[i].thirst).toBeCloseTo(before[i].thirst, 6);
      expect(after[i].warmth).toBeCloseTo(before[i].warmth, 6);
      expect(after[i].rest).toBeCloseTo(before[i].rest, 6);
      expect(after[i].health).toBeCloseTo(before[i].health, 6);
    }
  });
});
describe('settlement: population stays in sync with ECS after non-needs deaths', () => {
  it('marks ECS villagers dead when consumeDailyFood starves them', () => {
    const s = new Settlement(1);
    const state = s.getState();
    emptyAllFood(state); // no food: the next day change starves via consumeDailyFood
    state.tickCount = 0; // force the day block to run on the very next tick
    s.setState(state as never);

    // Starvation is a daily hazard (needs.ts starvationDeathsToday): tick day
    // by day until it claims someone.
    s.tick();
    for (let day = 1; day < 60 && s.getPopulation() === 8; day++) {
      for (let t = 0; t < TICKS_PER_DAY; t++) s.tick();
    }

    const alive = s.getPopulation();
    expect(alive).toBeLessThan(8);
    expect(s.getDeathsByCause().starvation).toBe(8 - alive);
    // Every death must be reflected in the ECS dead flag, otherwise the needs
    // tick re-processes "dead" villagers and save/load swaps who is dead.
    expect(s.getVillagers().filter((v) => !v.dead)).toHaveLength(alive);
    expect(s.getVillagers().filter((v) => v.dead)).toHaveLength(8 - alive);
  });
});

describe('settlement: needs-driven deaths keep ECS and genealogy in sync', () => {
  it('marks ECS and genealogy dead for a needs death, and keeps it after save/load', () => {
    const s = new Settlement(1);
    const state = s.getState();
    emptyAllFood(state); // foodAvailable=false → ate=false
    state.tickCount = TICKS_PER_DAY; // day already processed; keep consumeDailyFood from running
    const needs = state.needs;
    needs[0].hunger = 0; // already at 0 → starvation on the next tick
    s.setState(state as never);

    s.tick();

    const dead = s.getVillagers().filter((v) => v.dead);
    expect(dead).toHaveLength(1);
    expect(dead[0].causeOfDeath).toBe('starvation');
    expect(s.getPopulation()).toBe(7);

    // Save/load must preserve who is dead (no desync swap).
    const saved = s.getState();
    const s2 = new Settlement(999);
    s2.setState(saved);
    const dead2 = s2.getVillagers().filter((v) => v.dead);
    expect(dead2).toHaveLength(1);
    expect(dead2[0].causeOfDeath).toBe('starvation');
    expect(s2.getPopulation()).toBe(7);
  });
});
