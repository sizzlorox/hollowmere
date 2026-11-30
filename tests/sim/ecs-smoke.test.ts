import { describe, it, expect } from 'vitest';
import simData from '../../data/sim.json';
import { World } from '../../src/sim/ecs.js';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';
import { GameClock } from '../../src/sim/clock.js';

class Position {
  x = 0;
  y = 0;
  constructor(...args: unknown[]) {
    this.x = Number(args[0]) || 0;
    this.y = Number(args[1]) || 0;
  }
}
class Velocity {
  vx = 0;
  vy = 0;
  constructor(...args: unknown[]) {
    this.vx = Number(args[0]) || 0;
    this.vy = Number(args[1]) || 0;
  }
}
class Age {
  years = 0;
  constructor(...args: unknown[]) {
    this.years = Number(args[0]) || 0;
  }
}

function runWorld(seed: number, ticks: number) {
  const world = new World();
  const clock = new GameClock(simData.calendar);
  // One seeded stream for the weather/movement system; other systems get their own streams in a real sim.
  const weather = new Xoshiro128StarStar(seed);
  const spawned: number[] = [];

  for (let t = 0; t < ticks; t++) {
    clock.step(); // 1 tick = 1 game minute, never skipped

    if (t % 17 === 0) {
      const e = world.createEntity();
      world.addComponent(e, Position, 0, 0);
      world.addComponent(e, Velocity, 0, 0);
      world.addComponent(e, Age, 0);
      spawned.push(e);
    }

    // Movement system: deterministic, entity-index order.
    for (const [, pos, vel] of world.query(Position, Velocity)) {
      pos.x += vel.vx;
      pos.y += vel.vy;
    }

    // Aging system: one year per game day.
    for (const [, age] of world.query(Age)) {
      if (clock.timeOfDay === 0) {
        age.years += 1;
      }
    }

    // Weather system: nudges velocity using its own PRNG stream.
    for (const [, , vel] of world.query(Position, Velocity)) {
      if (weather.nextBoolean(0.2)) {
        vel.vx += weather.nextInt(-1, 1);
        vel.vy += weather.nextInt(-1, 1);
      }
    }
  }

  return { world, clock, weather, spawned };
}

function snapshot(
  world: World,
  clock: GameClock,
  weather: Xoshiro128StarStar,
  spawned: number[],
) {
  const collect = <T>(klass: new (...args: unknown[]) => T): T[] => {
    const rows: T[] = [];
    for (const [, comp] of world.query(klass as never)) {
      rows.push(comp as T);
    }
    return rows;
  };

  return {
    clock: {
      ticks: clock.ticks,
      year: clock.year,
      month: clock.month,
      dayOfMonth: clock.dayOfMonth,
      timeOfDay: clock.timeOfDay,
      season: clock.season,
    },
    position: collect(Position).map((c) => [c.x, c.y]),
    velocity: collect(Velocity).map((c) => [c.vx, c.vy]),
    age: collect(Age).map((c) => [c.years]),
    rng: weather.getState().map(String),
    spawned,
  };
}

describe('M0 sim core: ECS, per-system PRNG, fixed tick', () => {
  it('runs 10,000 ticks headless in Node and is deterministic across repeated runs', () => {
    const ticks = 10_000;
    const w1 = runWorld(42, ticks);
    const w2 = runWorld(42, ticks);
    expect(snapshot(w1.world, w1.clock, w1.weather, w1.spawned)).toEqual(
      snapshot(w2.world, w2.clock, w2.weather, w2.spawned),
    );
  });

  it('produces a different history for a different seed', () => {
    const ticks = 10_000;
    const w1 = runWorld(1, ticks);
    const w2 = runWorld(2, ticks);
    expect(snapshot(w1.world, w1.clock, w1.weather, w1.spawned)).not.toEqual(
      snapshot(w2.world, w2.clock, w2.weather, w2.spawned),
    );
  });

  it('advances the fixed clock one game-minute per tick', () => {
    const { clock } = runWorld(7, 10_000);
    expect(clock.ticks).toBe(10_000);
    expect(clock.timeOfDay).toBe(10_000 % simData.calendar.ticksPerDay);
    expect(clock.year).toBe(
      Math.floor(
        10_000 /
          simData.calendar.ticksPerDay /
          simData.calendar.daysPerMonth /
          simData.calendar.monthsPerYear,
      ),
    );
  });

  it('ECS: query stays in entity-id order when components are added out of id order', () => {
    const world = new World();
    const [a, b, c, d] = [1, 2, 3, 4].map(() => world.createEntity());
    world.addComponent(d, Position);
    world.addComponent(b, Position);
    world.addComponent(c, Position);
    world.addComponent(a, Position);
    expect([...world.query(Position)].map(([e]) => e)).toEqual([a, b, c, d]);
  });

  it('ECS: a removed then re-added component keeps queries in entity-id order', () => {
    const world = new World();
    const [a, b, c] = [1, 2, 3].map(() => world.createEntity());
    world.addComponent(a, Velocity);
    world.addComponent(b, Velocity);
    world.addComponent(c, Velocity);
    world.removeComponent(a, Velocity);
    world.addComponent(a, Velocity); // now last in insertion order
    expect([...world.query(Velocity)].map(([e]) => e)).toEqual([a, b, c]);
    // Multi-component query iterating the re-ordered set as the smallest one.
    world.addComponent(a, Position);
    world.addComponent(b, Position);
    world.addComponent(c, Position);
    world.removeComponent(b, Velocity);
    expect([...world.query(Position, Velocity)].map(([e]) => e)).toEqual([a, c]);
  });

  it('ECS: add, query, remove and destroy components in entity order', () => {
    const world = new World();
    const a = world.createEntity();
    const b = world.createEntity();
    expect(a).toBeGreaterThan(0);
    expect(b).toBe(a + 1);

    world.addComponent(a, Position, 1, 2);
    world.addComponent(b, Position, 3, 4);
    world.addComponent(a, Velocity, 10, 20);

    const moved: number[] = [];
    for (const [e, pos] of world.query(Position)) {
      moved.push(e);
      if (e === a) {
        expect(pos.x).toBe(1);
        expect(pos.y).toBe(2);
      }
      if (e === b) {
        expect(pos.x).toBe(3);
        expect(pos.y).toBe(4);
      }
    }
    expect(moved).toEqual([a, b]); // entity-id order, deterministic

    // Query with an archetype filter: only entities having all components.
    const withVelocity: number[] = [];
    for (const [e] of world.query(Position, Velocity)) {
      withVelocity.push(e);
    }
    expect(withVelocity).toEqual([a]);

    world.removeComponent(a, Velocity);
    const afterRemove: number[] = [];
    for (const [e] of world.query(Position, Velocity)) {
      afterRemove.push(e);
    }
    expect(afterRemove).toEqual([]);

    world.destroyEntity(b);
    expect(world.isAlive(b)).toBe(false);
    const afterDestroy: number[] = [];
    for (const [e] of world.query(Position)) {
      afterDestroy.push(e);
    }
    expect(afterDestroy).toEqual([a]);
  });
});

describe('RNG setState validation (invalid input)', () => {
  it('rejects non-finite, out-of-32-bit, non-integer, and all-zero state', () => {
    const rng = new Xoshiro128StarStar(1);
    const bad: unknown[][] = [
      [NaN, 0, 0, 0],
      [0, NaN, 0, 0],
      [Infinity, 0, 0, 0],
      [-0x80000001, 0, 0, 0], // below signed int32 min
      [0, 0, 0, 4294967296],
      [1.5, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    for (const state of bad) {
      expect(() =>
        rng.setState(state as [number, number, number, number]),
      ).toThrow(RangeError);
    }
  });

  it('accepts and restores a valid state produced by getState', () => {
    const rng = new Xoshiro128StarStar(9);
    const before = rng.getState();
    const expected = rng.nextUint32(); // value immediately after `before`
    rng.nextUint32();
    rng.nextUint32();
    rng.setState(before);
    expect(rng.getState()).toEqual(before);
    expect(rng.nextUint32()).toBe(expected); // restored stream reproduces the same value
  });
});
