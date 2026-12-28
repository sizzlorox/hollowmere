/**
 * BRIEF Ecology and Work: logging thins the forest, and every log exists in
 * the world and is hauled. The economy used to gather a log a minute out of
 * nowhere, so 3000 logs piled up while the forest only grew.
 *
 * Now a load of logs is one mature tree: a villager walks to it, chops, the
 * tree is gone from the ecology (and from the next frame), and the logs reach
 * the town's books when they are carried into the yard.
 */
import { describe, it, expect } from 'vitest';
import { Ecology } from '../../src/sim/ecology.js';
import { TREE_NONE, nearestTree } from '../../src/sim/ecology-trees.js';
import { Settlement } from '../../src/sim/settlement.js';
import { loadWork, loggingOf } from '../../src/sim/systems/logging.js';
import { HaulJob } from '../../src/sim/haul.js';
import { Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { Building } from '../../src/sim/building.js';
import { Position } from '../../src/sim/position.js';
import { campOrigin } from '../../src/sim/camp.js';
import { buildSiteContext } from '../../src/sim/site-context.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { directionOf } from '../../src/worker/facing.js';
import { renderState, streamRenderState } from '../../src/worker/render-state.js';
import simData from '../../data/sim.json';

const SEED = 42;
const world = generateWorld(SEED);
const { logsPerTree, stockCap, staffBelow } = simData.logging;
const MATURE = 3;

interface Town {
  readonly s: Settlement;
  readonly forest: Ecology;
  /** Logs entered in the town's books so far. */
  delivered(): number;
}

/** Count what enters the books, whatever the workshops then use up. */
function countDeliveries(s: Settlement): () => number {
  let logs = 0;
  const putBack = s.economy.putBack.bind(s.economy);
  s.economy.putBack = (id, qty, whenFull) => {
    if (id === 'log') logs += qty;
    return putBack(id, qty, whenFull);
  };
  return () => logs;
}

/** A town with a woodcutter's hut on order. Its forest stands still (no
 *  ecology days), so a tree can go only by the axe. The mature trees within
 *  `bareFor` tiles of the camp are taken out first. */
function found(bareFor = 0): Town {
  const forest = new Ecology(SEED, world);
  const camp = campOrigin(world);
  const near = (i: number): boolean =>
    Math.hypot((i % world.width) - camp.x, Math.floor(i / world.width) - camp.y) < bareFor;
  const state = forest.getState();
  forest.setState({
    ...state,
    treeStage: state.treeStage.map((stage, i) => (stage >= MATURE && near(i) ? TREE_NONE : stage)),
  });
  const s = new Settlement(SEED, world, { forest: forest.trees });
  const free = buildSiteContext(s, world).candidates.find((t) => t.x === camp.x + 6 && t.y >= camp.y)!;
  s.applyProject({
    decision: 'order a woodcutter',
    type: 'project',
    projectId: 'woodcutter',
    buildingTypeId: 'woodcutter',
    site: { x: free.x, y: free.y },
    budgetSpent: 0,
    reasons: ['test'],
  });
  return { s, forest, delivered: countDeliveries(s) };
}

const stagesOf = (forest: Ecology): number[] => Array.from(forest.treeStages());
const logsOnBacks = (s: Settlement): number => {
  let n = 0;
  for (const [, v] of s.agentView().world.query(Villager))
    for (const i of v.inventory) if (i.type === 'log') n += i.quantity;
  return n;
};

it('no tree stands on ground from the moment the town takes it', () => {
  const forest = new Ecology(SEED, world);
  const s = new Settlement(SEED, world, { forest: forest.trees });
  const stageAt = (t: { x: number; y: number }): number => forest.treeStages()[t.y * world.width + t.x];
  const wooded = buildSiteContext(s, world).candidates.find((t) => stageAt(t) !== TREE_NONE)!;
  s.applyProject({
    decision: 'order a woodcutter',
    type: 'project',
    projectId: 'woodcutter',
    buildingTypeId: 'woodcutter',
    site: { x: wooded.x, y: wooded.y },
    budgetSpent: 0,
    reasons: ['test'],
  });
  expect(stageAt(wooded)).toBe(TREE_NONE);
});

describe('a load of logs is a tree felled', () => {
  it('trees gone from the forest match the logs brought in, each one mature', () => {
    const { s, forest, delivered } = found();
    const before = stagesOf(forest);
    for (let t = 0; t < 40 * TICKS_PER_DAY; t++) s.tick();

    const gone = before.flatMap((stage, i) => (forest.treeStages()[i] !== stage ? [{ i, stage }] : []));
    expect(gone.length).toBeGreaterThan(20);
    for (const { i, stage } of gone) {
      expect(stage, `tree at tile ${i}`).toBeGreaterThanOrEqual(MATURE);
      expect(forest.treeStages()[i]).toBe(TREE_NONE);
    }
    // The hut is up long since, so no site materials are on anyone's back.
    expect(s.getBuildingSites()[0].state).toBe('active');
    expect(delivered() + logsOnBacks(s)).toBe(gone.length * logsPerTree);
    expect(loggingOf(s)!.felled).toBe(gone.length);
  }, 60_000);

  it('with no mature tree standing no log is made', () => {
    const { s, forest, delivered } = found(Infinity);
    const before = stagesOf(forest);
    let last = s.economy.getStock('log');
    for (let t = 0; t < 40 * TICKS_PER_DAY; t++) {
      s.tick();
      const now = s.economy.getStock('log');
      if (now > last) throw new Error(`log stock rose ${last} -> ${now} at tick ${t}`);
      last = now;
    }
    expect(s.getBuildingSites()[0].state).toBe('active');
    expect(delivered()).toBe(0);
    expect(stagesOf(forest)).toEqual(before);
  }, 60_000);

  // A builder keeps its job until the next hourly round. On map seed 7 the hut
  // was done with half an hour to go, and its builder brought in 7 logs.
  it('the builder of a hut just finished brings no logs from it', () => {
    const { s } = found(Infinity);
    const { world: ecs } = s.agentView();
    const [hut, building] = [...ecs.query(Building)].find(([, b]) => b.typeId === 'woodcutter')!;
    const builderOf = (): number | undefined =>
      [...s.jobs].find(([, job]) => job.workplace === hut && job.skill === 'building')?.[0];
    for (let t = 0; t < 10 * TICKS_PER_DAY && builderOf() === undefined; t++) s.tick();
    const builder = builderOf()!;
    building.state = 'active';
    expect(loadWork(s, builder)).toBeNull();
  }, 60_000);

  // A town clears the wood around it in about nine years. With loggers kept to
  // 32 steps from the hut the hearths then went out and most of it froze.
  it('a town that has cleared the wood around it logs further out', () => {
    const { s, forest, delivered } = found(50);
    const before = stagesOf(forest);
    for (let t = 0; t < 10 * TICKS_PER_DAY; t++) s.tick();
    expect(delivered()).toBeGreaterThanOrEqual(5 * logsPerTree);
    expect(stagesOf(forest)).not.toEqual(before);
  }, 60_000);

  // A 40-year run stood 28 years without a log: every worker had a job it was
  // better at (the fields), and the hut had nobody.
  it('a town short of logs sends someone to the hut before the work they do best', () => {
    const { s, delivered } = found();
    const { world: ecs } = s.agentView();
    while (s.getBuildingSites()[0].state !== 'active') s.tick();
    const camp = s.getCamp();
    for (let i = 0; i < 6; i++) {
      const lodge = ecs.createEntity();
      ecs.addComponent(lodge, Building, { typeId: 'hunterLodge', state: 'active' });
      ecs.addComponent(lodge, Position, { x: camp.x - 6 + 3 * i, y: camp.y + 9 });
    }
    for (const [, v] of ecs.query(Villager)) Object.assign(v.skills, { hunting: 1, woodcutting: 0 });
    const atHut = (): number =>
      [...s.jobs.values()].filter((job) => job.workplace === s.getBuildingSites()[0].entity).length;

    s.economy.putBack('log', staffBelow * 2);
    for (let t = 0; t < 120; t++) s.tick();
    expect(atHut(), 'with logs in store they do what they are best at').toBe(0);

    const before = delivered();
    for (let t = 0; t < 5 * TICKS_PER_DAY; t++) {
      s.economy.withdraw('log', s.economy.getStock('log'));
      s.tick();
      if (t > 120) expect(atHut(), `minute ${t}`).toBe(1);
    }
    expect(delivered() - before).toBeGreaterThanOrEqual(4 * logsPerTree);
  }, 60_000);

  // Children born in the town have no Position or mind, grown up or not
  // (lifecycle.ts births). One held the last tree near seed 1's hut for a year.
  it('nobody without a body is sent for a tree, however good a woodcutter', () => {
    const { s, delivered } = found();
    const { world: ecs } = s.agentView();
    while (s.getBuildingSites()[0].state !== 'active') s.tick();
    const born = [0, 1].map(() => {
      const entity = ecs.createEntity();
      ecs.addComponent(entity, Villager, {
        ageYears: 20,
        children: [],
        traits: {},
        home: 0,
        homeTile: [s.getCamp().x + 6, s.getCamp().y],
        skills: { ...[...ecs.query(Villager)][0][1].skills, woodcutting: 1 },
      });
      return entity;
    });
    const hut = s.getBuildingSites()[0].entity;
    let staffed = 0;
    for (let t = 0; t < 3 * TICKS_PER_DAY; t++) {
      s.economy.withdraw('log', s.economy.getStock('log'));
      s.tick();
      for (const entity of born) expect(loggingOf(s)!.treeOf(entity)).toBeNull();
      if ([...s.jobs].some(([entity, job]) => job.workplace === hut && !born.includes(entity))) staffed++;
    }
    expect(staffed).toBeGreaterThan(2 * TICKS_PER_DAY);
    expect(delivered()).toBeGreaterThan(0);
  }, 60_000);

  it('a store with logs enough leaves the forest alone, and the woodcutters split firewood at the hut', () => {
    const { s, forest } = found();
    const before = stagesOf(forest);
    const carried = new Set<string>();
    for (let t = 0; t < 30 * TICKS_PER_DAY; t++) {
      // A tree over the cap: what the hut splits this very minute leaves enough.
      s.economy.putBack('log', Math.max(0, stockCap + logsPerTree - s.economy.getStock('log')));
      s.tick();
      const hut = s.getBuildingSites()[0];
      if (hut.state !== 'active') continue;
      for (const [, haul] of s.agentView().world.query(HaulJob))
        if (haul.sourceEntity === hut.entity && haul.state === 'carrying') carried.add(haul.typeId);
    }
    expect(stagesOf(forest)).toEqual(before);
    expect([...carried]).toContain('firewood');
    expect([...carried]).not.toContain('log');
  }, 60_000);

  it('a town loaded mid-chop fells the same trees as the one it was saved from', () => {
    const { s, forest } = found();
    let chopping = false;
    for (let t = 0; t < 10 * TICKS_PER_DAY && !chopping; t++) {
      s.tick();
      chopping = t > 3 * TICKS_PER_DAY && s.getVillagers().some((v) => (loggingOf(s)!.progress(v.entity) ?? 0) > 0.4);
    }
    expect(chopping).toBe(true);

    const save = JSON.parse(JSON.stringify(s.saveState(), (_k, v) => (v instanceof Map ? [...v] : v)));
    const forest2 = new Ecology(SEED, world);
    const loaded = new Settlement(SEED, world, { forest: forest2.trees });
    loaded.setState(save);
    forest2.setState(forest.getState());
    const atSave = stagesOf(forest);
    for (let t = 0; t < 3 * TICKS_PER_DAY; t++) {
      s.tick();
      loaded.tick();
      if (t % 60 === 0) expect(stagesOf(forest2)).toEqual(stagesOf(forest));
    }
    expect(stagesOf(forest)).not.toEqual(atSave);
  }, 60_000);

  it('refuses a save whose felling is malformed, and takes one from before there was any', () => {
    const { s } = found();
    for (let t = 0; t < 10; t++) s.tick();
    const state = s.getState();
    for (const logging of [
      7,
      { felled: -1, crews: [] },
      { felled: 0, crews: [{ worker: 0 }] },
      { felled: 0, crews: 'x' },
    ]) {
      expect(() => s.setState({ ...state, logging } as typeof state), JSON.stringify(logging)).toThrow(RangeError);
    }
    expect(() => s.setState({ ...state, logging: undefined } as typeof state)).not.toThrow();
  });
});

describe('the watcher sees it', () => {
  it('a villager chops beside the tree, facing it, and the frame of its fall no longer has it', () => {
    init(SEED);
    let before = Int8Array.from(ww.ecology!.treeStages());
    streamRenderState();
    for (let t = 0; t < 6 * TICKS_PER_DAY; t++) {
      const choppers =
        t % TICKS_PER_DAY > 6 * 60
          ? ww.settlement!.getVillagers().filter((v) => v.atWork && loggingOf(ww.settlement!)!.treeOf(v.entity))
          : [];
      const drawn = choppers.length > 0 ? renderState({ trees: false }).villagers : [];
      tick();
      if (ww.settlement!.getTickCount() % TICKS_PER_DAY === 0) {
        // The forest's own day: trees grow and die, nobody chops.
        before = Int8Array.from(ww.ecology!.treeStages());
        streamRenderState();
        continue;
      }
      const after = ww.ecology!.treeStages();
      const fallen = before.findIndex((stage, i) => stage !== after[i]);
      if (fallen < 0) continue;
      const tile = { x: fallen % world.width, y: Math.floor(fallen / world.width) };
      const { trees } = streamRenderState();
      expect(trees.full).toBe(false);
      expect(trees.tiles).toContainEqual({ ...tile, stage: TREE_NONE });
      const logger = drawn.find((v) => Math.abs(v.x - tile.x) + Math.abs(v.y - tile.y) === 1)!;
      expect(logger, 'nobody was chopping beside the tree').toBeDefined();
      expect(logger).toMatchObject({
        action: 'work at job',
        work: 'woodcutting',
        direction: directionOf(tile.x - logger.x, tile.y - logger.y, -1),
      });
      expect(logger.workProgress).toBeGreaterThan(0.9);
      const carrying = renderState({ trees: false }).villagers.find((v) => v.id === logger.id)!;
      expect(carrying.carry).toBe('log');
      return;
    }
    throw new Error('no tree was felled in six days');
  }, 60_000);
});

describe('nearestTree', () => {
  const W = 9;
  const at = (x: number, y: number): number => y * W + x;
  const search = (
    trees: Array<[number, number, number]>,
    opts: { water?: (x: number, y: number) => boolean; free?: (x: number, y: number) => boolean; reach?: number } = {},
  ) => {
    const stages = new Int8Array(W * W).fill(TREE_NONE);
    for (const [x, y, stage] of trees) stages[at(x, y)] = stage;
    return nearestTree({ stages, width: W, height: W }, [1, 4], opts.reach ?? 20, {
      walkable: (x, y) => !opts.water?.(x, y),
      free: opts.free ?? (() => true),
    });
  };

  it('takes the nearest mature tree on foot and stands in front of it, never a sapling', () => {
    expect(
      search([
        [2, 4, 2],
        [5, 4, 3],
        [7, 4, 5],
      ]),
    ).toEqual({ tree: [5, 4], stand: [5, 5] });
    expect(search([[2, 4, 2]])).toBeNull();
  });

  it('does not reach over water, nor past its reach', () => {
    const river = (x: number): boolean => x === 3;
    expect(search([[5, 4, 4]], { water: river })).toBeNull();
    expect(search([[5, 4, 4]], { reach: 3 })).toBeNull();
    expect(search([[5, 4, 4]], { reach: 4 })).not.toBeNull();
  });

  it('leaves taken trees and stands to others', () => {
    expect(
      search(
        [
          [5, 4, 3],
          [7, 4, 3],
        ],
        { free: (x, y) => !(x === 5 && y === 4) },
      )!.tree,
    ).toEqual([7, 4]);
    expect(search([[5, 4, 3]], { free: (x, y) => !(x === 5 && y === 5) })!.stand).toEqual([6, 4]);
  });
});
