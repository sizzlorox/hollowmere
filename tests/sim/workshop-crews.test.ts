/**
 * BRIEF: every good is made by people's labour. The economy used to multiply
 * each recipe by the workshops standing, so an empty mill ground flour all
 * night. Watched here minute by minute in a real town: a workshop's work moves
 * on exactly when someone who holds a job there is at it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../../data/sim.json';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { countCrews, crewOf } from '../../src/sim/crews.js';
import { dayHours } from '../../src/sim/climate.js';
import type { Entity } from '../../src/sim/ecs.js';
import type { Job } from '../../src/sim/jobs.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Position } from '../../src/sim/position.js';
import { Villager } from '../../src/sim/villager.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

const RECIPES = simData.economy.recipes;
const town = () => ww.settlement!;
const progressOf = (outputId: string): number => town().economy.getState().recipeProgress.find(([id]) => id === outputId)![1];
const typeOf = (entity: Entity): string | undefined => town().world.getComponent(entity, Building)?.typeId;

describe('seed 42, two days in the second spring', () => {
  /** For each recipe, the minutes its work moved on with nobody / somebody there. */
  const moved = new Map<string, { empty: number; manned: number }>();
  let mannedMinutes = 0;
  let emptyMinutes = 0;

  beforeAll(() => {
    init(42);
    fastForward(400 * TICKS_PER_DAY);
    const standing = new Set(town().getBuildingSites().map((s) => s.typeId));
    const recipes = RECIPES.filter((r) => standing.has(r.building));
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) {
      // The economy ticks before anyone moves: it sees the town as it stands here.
      const manned = new Set(
        town()
          .getVillagers()
          .filter((v) => !v.dead && v.atWork)
          .map((v) => typeOf(town().jobs.get(v.entity)!.workplace)),
      );
      const before = recipes.map((r) => progressOf(r.outputId));
      tick();
      recipes.forEach((r, i) => {
        const here = manned.has(r.building);
        if (here) mannedMinutes++;
        else emptyMinutes++;
        if (progressOf(r.outputId) === before[i]) return;
        const count = moved.get(r.outputId) ?? { empty: 0, manned: 0 };
        count[here ? 'manned' : 'empty']++;
        moved.set(r.outputId, count);
      });
    }
  }, 240_000);

  it('no workshop makes anything while nobody is at it', () => {
    expect(emptyMinutes).toBeGreaterThan(TICKS_PER_DAY);
    expect([...moved].filter(([, { empty }]) => empty > 0)).toEqual([]);
  });

  it('a workshop with somebody at it makes its goods', () => {
    expect(mannedMinutes).toBeGreaterThan(0);
    expect([...moved.values()].reduce((sum, { manned }) => sum + manned, 0)).toBeGreaterThan(60);
  });
});

describe('seed 42, the firewood runs out with logs in the yard', () => {
  it('the woodcutter\'s hut has a worker from the next job round on', () => {
    init(42);
    fastForward(100 * TICKS_PER_DAY + 10 * 60 + 58);
    const { economy } = town();
    const hut = town().getBuildingSites().find((s) => s.typeId === 'woodcutter')!.entity;
    const staffed = (): boolean => [...town().jobs.values()].some((job) => job.workplace === hut && job.skill !== 'building');
    economy.withdraw('firewood', economy.getStock('firewood'));
    economy.putBack('log', 400, 'pile'); // more than loggers are called out for (logging.staffBelow)
    // Everyone would rather do anything else.
    for (const [, v] of town().world.query(Villager)) v.skills.woodcutting = 0;
    for (let t = 0; t < 5; t++) tick();
    expect(staffed()).toBe(true);
  }, 120_000);
});

describe('seed 9, a worker whose bench moves at the job round', () => {
  it('walks over to the new one at once, instead of standing at the old one', () => {
    init(9);
    fastForward(155 * TICKS_PER_DAY + 10 * 60 + 58);
    const { world, jobs } = town();
    const shops = new Set(RECIPES.map((r) => r.building).filter((id) => id !== 'woodcutter'));
    // As if the round before had dealt each of them the tile where the other one stands now.
    const crews = new Map<Entity, Entity[]>();
    for (const [entity, { workplace }] of jobs) {
      const mind = world.getComponent(entity, MindComponent);
      if (!shops.has(typeOf(workplace) ?? '') || !mind || !town().isAtWork(entity, mind)) continue;
      crews.set(workplace, [...(crews.get(workplace) ?? []), entity]);
    }
    const moved = [...crews.values()].filter((crew) => crew.length === 2);
    expect(moved.length).toBeGreaterThan(0);
    for (const [a, b] of moved) {
      const [jobA, jobB] = [jobs.get(a)!, jobs.get(b)!];
      jobs.set(a, { ...jobA, tile: jobB.tile });
      jobs.set(b, { ...jobB, tile: jobA.tile });
      const [posA, posB] = [world.getComponent(a, Position)!, world.getComponent(b, Position)!];
      [posA.x, posA.y, posB.x, posB.y] = [posB.x, posB.y, posA.x, posA.y];
    }
    const tileOf = (entity: Entity): string => JSON.stringify(world.getComponent(entity, Position));
    const from = new Map(moved.flat().map((entity) => [entity, tileOf(entity)]));
    tick();
    tick(); // the job round deals them their own benches back
    const waiting = new Set([...from.keys()].filter((entity) => {
      const { tile } = town().jobs.get(entity)!;
      return JSON.stringify({ x: tile[0], y: tile[1] }) !== from.get(entity);
    }));
    expect(waiting.size).toBeGreaterThan(0);
    for (let t = 0; t < 5; t++) {
      tick();
      for (const entity of waiting) if (tileOf(entity) !== from.get(entity)) waiting.delete(entity);
    }
    expect([...waiting]).toEqual([]);
  }, 120_000);
});

describe('who counts as at work', () => {
  let smithy: Entity;
  const atNoon = 12 * 60;
  const counts = new Map<string, number>();
  const crewAt = (settlement: ReturnType<typeof town>, typeId: string): number => {
    countCrews(settlement, counts);
    return counts.get(typeId) ?? 0;
  };

  /** Give villager `entity` the smithy's job, on tile `tile`. */
  const hire = (entity: Entity, skill: Job['skill'] = 'crafting'): void => {
    town().jobs = new Map([[entity, { workplace: smithy, skill, tile: [3, 3] }]]);
  };

  beforeAll(() => {
    init(42);
    fastForward(atNoon);
    const { world } = town();
    smithy = world.createEntity();
    world.addComponent(smithy, Position, { x: 2, y: 2 });
    world.addComponent(smithy, Building, { typeId: 'smithy', state: 'active' });
  });

  it('nobody, when nobody holds a job there', () => {
    town().jobs = new Map();
    expect(crewAt(town(), 'smithy')).toBe(0);
    expect(crewOf(town(), smithy)).toBe(0);
  });

  it('someone born in the town, who has no body to walk there, by daylight only', () => {
    const { world, clock } = town();
    const child = world.createEntity();
    const parent = [...world.query(Villager)][0][1];
    world.addComponent(child, Villager, { ...parent, name: 'Grown', dead: false });
    hire(child);
    expect(crewAt(town(), 'smithy')).toBe(1);
    expect(crewOf(town(), smithy)).toBe(1);

    const { dusk } = dayHours(clock.dayOfYear);
    while (clock.timeOfDay < dusk) clock.step();
    expect(crewAt(town(), 'smithy')).toBe(0);

    while (clock.timeOfDay !== atNoon) clock.step();
    expect(crewAt(town(), 'smithy')).toBe(1);
    world.getComponent(child, Villager)!.dead = true;
    expect(crewAt(town(), 'smithy')).toBe(0);
    world.getComponent(child, Villager)!.dead = false;
  });

  it('not whoever mends the smithy, nor anyone once it is a ruin', () => {
    const { world } = town();
    const [grown] = [...world.query(Villager)].find(([, v]) => v.name === 'Grown')!;
    const building = world.getComponent(smithy, Building)!;
    building.state = 'damaged';
    building.repair = { materials: new Map([['plank', 2]]), stocked: true };
    hire(grown, 'building');
    expect(crewAt(town(), 'smithy')).toBe(0);
    building.repair = null;
    hire(grown);
    expect(crewAt(town(), 'smithy')).toBe(1); // damaged, it keeps working
    building.state = 'ruin';
    expect(crewAt(town(), 'smithy')).toBe(0);
    building.state = 'active';
  });

  it('counts a builder alike before and after a load, when the repair is done mid-hour', () => {
    const { world } = town();
    const [grown] = [...world.query(Villager)].find(([, v]) => v.name === 'Grown')!;
    const building = world.getComponent(smithy, Building)!;
    building.state = 'damaged';
    building.repair = { materials: new Map([['plank', 2]]), stocked: true };
    hire(grown, 'building');
    expect(crewAt(town(), 'smithy')).toBe(0);
    building.repair = null;
    building.state = 'active';
    const running = crewAt(town(), 'smithy');
    // A load deals the saved jobs into a new map and remembers nothing else.
    town().jobs = new Map(town().jobs);
    expect(crewAt(town(), 'smithy')).toBe(running);
    expect(running).toBe(0); // a builder's job until the next job round
  });

  it('the inspector says "no worker" at the empty smithy and shows the forging at the manned one', () => {
    const { world, economy } = town();
    const id = town().getBuildingSites().findIndex((s) => s.entity === smithy);
    economy.putBack('iron', 50);
    economy.withdraw('tool', economy.getStock('tool'));
    for (const [, v] of world.query(Villager)) if (v.workplace === smithy) v.workplace = null;
    town().jobs = new Map();
    expect(buildingAgent(id)!.activity).toBe('no worker');

    const [grown, villager] = [...world.query(Villager)].find(([, v]) => v.name === 'Grown')!;
    hire(grown);
    villager.workplace = smithy;
    expect(buildingAgent(id)!.activity).toMatch(/^forging iron into tools, \d+%$/);
  });
});
