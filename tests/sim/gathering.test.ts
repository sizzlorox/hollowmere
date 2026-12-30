/**
 * BRIEF Work and Ecology: fishers and foragers bring in food from the land
 * near their hut, and "over-fishing depletes local stocks". What a hut brings
 * comes out of the tiles it is worked from, reaches the books when it is
 * carried into the yard, and stops when the ground is worked out.
 */
import { describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { harvestWeather } from '../../src/sim/disasters.js';
import { Ecology } from '../../src/sim/ecology.js';
import { drawFreshFood } from '../../src/sim/food-draw.js';
import { SIDES } from '../../src/sim/flood.js';
import { itemType } from '../../src/sim/items.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';
import { gatheringOf } from '../../src/sim/systems/gathering.js';
import { townStore } from '../../src/sim/town-store.js';
import { Villager } from '../../src/sim/villager.js';
import { FishWaters, WildGreens } from '../../src/sim/wild-stock.js';
import { Xoshiro128StarStar } from '../../src/sim/rng.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { buildingActivity } from '../../src/worker/building-activity.js';
import { directionOf } from '../../src/worker/facing.js';
import { init, tick } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';

const SEED = 42;
const world = generateWorld(SEED);
const HUTS = ['fisherHut', 'foragerHut'] as const;
type Hut = (typeof HUTS)[number];
const GOOD: Record<Hut, string> = { fisherHut: 'fish', foragerHut: 'wildFood' };
const POSE: Record<Hut, string> = { fisherHut: 'fishing', foragerHut: 'foraging' };

interface Town {
  readonly s: Settlement;
  readonly land: Ecology;
  /** Kilograms of `good` entered in the books so far, whatever was then eaten. */
  delivered(good: string): number;
}

/** A town with `huts` standing where its own board would put them. The land
 *  lives no days of its own, so stock can only go by the worker's hand. */
function found(huts: readonly Hut[]): Town {
  const land = new Ecology(SEED, world);
  const s = new Settlement(SEED, world, { forest: land.trees, waters: land.fish });
  for (const hut of huts) {
    const site = s.getBoardKnowledge().gatheringSite!(hut)!;
    s.applyProject({
      decision: hut,
      type: 'project',
      projectId: `build-${hut}`,
      buildingTypeId: hut,
      site,
      budgetSpent: 0,
      reasons: ['test'],
    });
  }
  for (const [, b] of s.world.query(Building)) if (huts.includes(b.typeId as Hut)) b.state = 'active';
  const booked: Record<string, number> = {};
  const putBack = s.economy.putBack.bind(s.economy);
  s.economy.putBack = (id, kg, whenFull) => {
    booked[id] = (booked[id] ?? 0) + kg;
    return putBack(id, kg, whenFull);
  };
  return { s, land, delivered: (good) => booked[good] ?? 0 };
}

function run(s: Settlement, days: number): void {
  for (let t = 0; t < days * TICKS_PER_DAY; t++) s.tick();
}

const hutEntity = (s: Settlement, hut: Hut): number =>
  [...s.world.query(Building)].find(([, b]) => b.typeId === hut)![0];
const crew = (s: Settlement, hut: Hut) => [...s.jobs].filter(([, job]) => job.workplace === hutEntity(s, hut));
const fishLeft = (land: Ecology): number => land.getState().fishStock.reduce((a, b) => a + b, 0);
const isWater = (x: number, y: number): boolean => world.getTile(x, y)?.terrain === 'water';

/** Kilograms of `good` on villagers' backs. */
function carriedKg(s: Settlement, good: string): number {
  let kg = 0;
  for (const [, v] of s.world.query(Villager))
    for (const i of v.inventory) if (i.type === good) kg += i.quantity * itemType(good).weightKg;
  return kg;
}

/** Take every fish out of the water. */
function emptyWaters(land: Ecology): void {
  for (const i of land.getState().waterTileIndices) land.fish.take(i, 1);
}

describe('the catch comes out of the land', () => {
  it('fish: what the water lost is what the books gained, in kilograms', () => {
    const { s, land, delivered } = found(['fisherHut']);
    const before = fishLeft(land);
    run(s, 20);
    const brought = gatheringOf(s)!.brought.fish;
    expect(brought).toBeGreaterThan(5);
    expect((before - fishLeft(land)) * simData.gathering.huts.fisherHut.kgPerTile).toBeCloseTo(brought, 6);
    expect(delivered('fish') + carriedKg(s, 'fish')).toBeCloseTo(brought, 6);
    expect(delivered('fish')).toBeGreaterThan(0);
  }, 60_000);

  it('wild food: what was picked is what the books gained', () => {
    const { s, delivered } = found(['foragerHut']);
    // No regrowth, so every kilogram picked still shows.
    gatheringOf(s)!.onDay = () => {};
    run(s, 20);
    const { picked, brought } = gatheringOf(s)!.saved.take() as {
      picked: Array<[number, number]>;
      brought: Record<string, number>;
    };
    expect(brought.wildFood).toBeGreaterThan(5);
    expect(picked.reduce((sum, [, share]) => sum + share, 0) * simData.gathering.huts.foragerHut.kgPerTile).toBeCloseTo(
      brought.wildFood,
      6,
    );
    expect(delivered('wildFood') + carriedKg(s, 'wildFood')).toBeCloseTo(brought.wildFood, 6);
  }, 60_000);

  it('a camp chore that shows fish or greens puts none in the books', () => {
    const { s } = found(['fisherHut']);
    const store = townStore(s);
    const before = s.economy.getStock('fish');
    store.received('fish', 10, s.townStockpile!);
    expect(s.economy.getStock('fish')).toBe(before);
    store.received('fish', 10, hutEntity(s, 'fisherHut'));
    expect(s.economy.getStock('fish')).toBeCloseTo(before + 10 * itemType('fish').weightKg);
  });
});

describe('where they work', () => {
  it('fishers stand on the bank looking at the water, apart from each other', () => {
    const { s } = found(['fisherHut']);
    run(s, 2);
    const fishers = crew(s, 'fisherHut');
    expect(fishers).toHaveLength(2);
    for (const [
      entity,
      {
        tile: [x, y],
      },
    ] of fishers) {
      expect(isWater(x, y)).toBe(false);
      const pose = gatheringOf(s)!.poseOf(entity)!;
      expect(pose.work).toBe('fishing');
      expect(isWater(pose.faces![0], pose.faces![1])).toBe(true);
      expect(Math.abs(pose.faces![0] - x) + Math.abs(pose.faces![1] - y)).toBe(1);
    }
    expect(fishers[0][1].tile).not.toEqual(fishers[1][1].tile);
  }, 60_000);

  it('fishers walk past a wooded bank to an open one, and use the wooded one when there is no other', () => {
    const stands = (treeAt: (x: number, y: number) => boolean): Array<[number, number]> => {
      const { s, land } = found(['fisherHut']);
      const state = land.getState();
      land.setState({
        ...state,
        treeStage: state.treeStage.map((_, i) => (treeAt(i % world.width, Math.floor(i / world.width)) ? 3 : -1)),
      });
      return gatheringOf(s)!.workGrounds().get(hutEntity(s, 'fisherHut'))! as Array<[number, number]>;
    };
    const [nearest] = stands(() => false);
    const [open] = stands((x, y) => Math.abs(x - nearest[0]) + Math.abs(y - nearest[1]) === 1);
    expect(open).not.toEqual(nearest);
    expect(stands(() => true)[0]).toEqual(nearest); // wooded alike: the nearest
  });

  it('foragers stand in meadow, on wild food or beside an old tree', () => {
    const { s, land } = found(['foragerHut']);
    run(s, 2);
    const foragers = crew(s, 'foragerHut');
    expect(foragers.length).toBeGreaterThan(0);
    for (const [
      entity,
      {
        tile: [x, y],
      },
    ] of foragers) {
      const t = world.getTile(x, y)!;
      const old = [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ].some(([dx, dy]) => land.treeStages()[(y + dy) * world.width + x + dx] >= 4);
      expect(t.meadow || t.wildFood || old, `tile ${x},${y}`).toBe(true);
      expect(gatheringOf(s)!.poseOf(entity)!.work).toBe(POSE.foragerHut);
    }
  }, 60_000);

  it('look for stands again as soon as fish, greens, trees or buildings change, and only then', () => {
    const { s, land } = found([...HUTS]);
    const standsOf = (hut: Hut) => gatheringOf(s)!.workGrounds().get(hutEntity(s, hut))!;
    for (const hut of HUTS) expect(standsOf(hut)).toBe(standsOf(hut));

    // The first stand is fished or picked bare.
    const [[fx, fy]] = standsOf('fisherHut');
    const reach = simData.gathering.huts.fisherHut.castReach;
    for (let y = fy - reach; y <= fy + reach; y++)
      for (let x = fx - reach; x <= fx + reach; x++) land.fish.take(y * world.width + x, 1);
    expect(standsOf('fisherHut')).not.toContainEqual([fx, fy]);
    run(s, 1);
    const [forager, { tile }] = crew(s, 'foragerHut')[0];
    const { source } = gatheringOf(s)!.workOf(forager)!;
    while (gatheringOf(s)!.workOf(forager)!.source!.units > 0) source!.take(1);
    expect(standsOf('foragerHut')).not.toContainEqual(tile);

    // Someone builds on the stand.
    const [[bx, by]] = standsOf('foragerHut');
    s.world.addComponent(s.world.createEntity(), Building, { typeId: 'well', state: 'planned' });
    const well = [...s.world.query(Building)].find(([, b]) => b.typeId === 'well')![0];
    s.world.addComponent(well, Position, { x: bx, y: by });
    expect(standsOf('foragerHut')).not.toContainEqual([bx, by]);

    // A tree grows over a bank and is felled again.
    const plant = (...trees: number[]) =>
      land.setState({
        ...land.getState(),
        treeStage: land.getState().treeStage.map((_, i) => (trees.includes(i) ? 3 : -1)),
      });
    plant();
    const [[ox, oy]] = standsOf('fisherHut');
    const [tx, ty] = SIDES.map(([dx, dy]) => [ox + dx, oy + dy]).find(([x, y]) => !isWater(x, y))!;
    plant(ty * world.width + tx);
    expect(standsOf('fisherHut')[0]).not.toEqual([ox, oy]);
    expect(land.trees.fellTree(tx, ty)).toBe(true);
    expect(standsOf('fisherHut')[0]).toEqual([ox, oy]);
  }, 60_000);

  it('the builder of a hut just finished brings nothing from it', () => {
    const { s } = found(['fisherHut']);
    const [, b] = [...s.world.query(Building)].find(([, x]) => x.typeId === 'fisherHut')!;
    b.state = 'planned';
    const builder = (): number | undefined => crew(s, 'fisherHut').find(([, job]) => job.skill === 'building')?.[0];
    for (let t = 0; t < 10 * TICKS_PER_DAY && builder() === undefined; t++) s.tick();
    const entity = builder()!;
    b.state = 'active';
    expect(gatheringOf(s)!.workOf(entity)).toBeNull();
    expect(gatheringOf(s)!.poseOf(entity)).toBeNull();
  }, 60_000);
});

describe('a year of failed harvests', () => {
  it('leaves less wild food in the meadows, and the fish as they were', () => {
    const { s } = found([...HUTS]);
    run(s, 1);
    const workers = HUTS.map((hut) => [hut, crew(s, hut)[0][0]] as const);
    /** What each hut's worker can bring in one load in the summer of `year`. */
    const loads = (year: number): Record<string, number> => {
      Object.defineProperty(s.clock, 'season', { value: 1, configurable: true });
      Object.defineProperty(s.clock, 'year', { value: year, configurable: true });
      return Object.fromEntries(workers.map(([hut, entity]) => [hut, gatheringOf(s)!.workOf(entity)!.source!.units]));
    };
    const years = Array.from({ length: 200 }, (_, year) => year);
    const good = years.find((y) => !harvestWeather(SEED, y).failed)!;
    const failed = years.find((y) => harvestWeather(SEED, y).failed && harvestWeather(SEED, y).factor < 0.4)!;
    const usual = loads(good);
    const poor = loads(failed);
    expect(usual.foragerHut).toBeGreaterThan(1);
    expect(poor.foragerHut).toBe(
      Math.floor(simData.gathering.huts.foragerHut.unitsPerLoad * harvestWeather(SEED, failed).factor),
    );
    expect(poor.foragerHut).toBeLessThan(usual.foragerHut);
    expect(poor.fisherHut).toBe(usual.fisherHut);
  }, 60_000);
});

describe('ground worked out', () => {
  it('no fish: nobody is sent, the inspector can say why, and they return with the fish', () => {
    const { s, land } = found(['fisherHut']);
    run(s, 1);
    expect(crew(s, 'fisherHut')).toHaveLength(2);
    expect(gatheringOf(s)!.restingBecause(hutEntity(s, 'fisherHut'))).toBeNull();
    const full = land.getState();
    emptyWaters(land);
    run(s, 1);
    expect(crew(s, 'fisherHut')).toHaveLength(0);
    expect(buildingActivity(s, hutEntity(s, 'fisherHut'), { workers: 0, atWork: false }, 0)).toBe(
      'fishing water worked out: waiting for it to recover',
    );
    land.setState(full);
    run(s, 1);
    expect(crew(s, 'fisherHut')).toHaveLength(2);
  }, 60_000);

  it('foragers have no work in winter', () => {
    const { s } = found(['foragerHut']);
    const hut = hutEntity(s, 'foragerHut');
    expect(gatheringOf(s)!.workGrounds().get(hut)!.length).toBeGreaterThan(0);
    Object.defineProperty(s.clock, 'season', { value: 3 });
    expect(gatheringOf(s)!.workGrounds().get(hut)).toEqual([]);
    expect(gatheringOf(s)!.restingBecause(hut)).toMatch(/until spring/);
  });

  // Meadow picked bare grew back one load overnight, and four workers of seed 1
  // changed jobs each morning and evening for it (days 380-382).
  it('a hut that ran out rests until there is more than a scrap, also after a load', () => {
    const { s, land } = found(['fisherHut']);
    const setStock = (l: Ecology, share: number): void => {
      const state = l.getState();
      l.setState({ ...state, fishStock: state.fishStock.map(() => share) });
    };
    const { unitsPerLoad } = simData.gathering.huts.fisherHut;
    const scrap = 1.5 / unitsPerLoad;
    setStock(land, scrap);
    run(s, 1);
    expect(crew(s, 'fisherHut'), 'a scrap is fished while it lasts').toHaveLength(2);
    emptyWaters(land);
    run(s, 1);
    setStock(land, scrap);
    run(s, 1);
    expect(crew(s, 'fisherHut')).toHaveLength(0);

    const land2 = new Ecology(SEED, world);
    const loaded = new Settlement(SEED, world, { forest: land2.trees, waters: land2.fish });
    loaded.setState(JSON.parse(JSON.stringify(s.saveState(), (_k, v) => (v instanceof Map ? [...v] : v))));
    setStock(land2, scrap);
    run(loaded, 1);
    expect(crew(loaded, 'fisherHut')).toHaveLength(0);
    setStock(land2, 2.5 / unitsPerLoad);
    run(loaded, 1);
    expect(crew(loaded, 'fisherHut')).toHaveLength(2);
  }, 60_000);

  it('a load shrinks as the water empties', () => {
    const { s, land } = found(['fisherHut']);
    run(s, 1);
    const [entity] = crew(s, 'fisherHut')[0];
    const units = (): number => gatheringOf(s)!.workOf(entity)!.source!.units;
    const state = land.getState();
    land.setState({ ...state, fishStock: state.fishStock.map(() => 1) });
    expect(units()).toBe(simData.gathering.huts.fisherHut.unitsPerLoad);
    land.setState({ ...state, fishStock: state.fishStock.map(() => 0.5) });
    expect(units()).toBe(simData.gathering.huts.fisherHut.unitsPerLoad / 2);
    emptyWaters(land);
    expect(units()).toBe(0);
  }, 60_000);

  it('fish breed back in good seasons, picked greens grow back outside winter', () => {
    const fish = new FishWaters([7], new Xoshiro128StarStar(1));
    fish.take(7, 0.4);
    const low = fish.shareAt(7);
    for (let d = 0; d < 90; d++) fish.advanceDay(1);
    expect(fish.shareAt(7)).toBeGreaterThan(low);
    fish.take(7, 5);
    expect(fish.shareAt(7)).toBeGreaterThan(0); // never fished to extinction

    const greens = new WildGreens(0.01);
    greens.take(3, 0.5);
    for (let d = 0; d < 20; d++) greens.advanceDay(3);
    expect(greens.shareAt(3)).toBeCloseTo(0.5);
    for (let d = 0; d < 20; d++) greens.advanceDay(0);
    expect(greens.shareAt(3)).toBeCloseTo(0.7);
    for (let d = 0; d < 60; d++) greens.advanceDay(0);
    expect(greens.shareAt(3)).toBe(1);
  });
});

describe('villagers eat it', () => {
  it('fresh food is part of what a home fetches and of the meals at the store', () => {
    const { s } = found([]);
    s.economy.putBack('fish', 10);
    s.economy.putBack('wildFood', 10);
    const pool = s.state.food;
    expect(townStore(s).withdraw('food', 4)).toBeCloseTo(4);
    const { freshShare } = simData.gathering;
    expect(20 - s.economy.getStock('fish') - s.economy.getStock('wildFood')).toBeCloseTo(4 * freshShare);
    expect(pool - s.state.food).toBeCloseTo(4 * (1 - freshShare));
    expect(drawFreshFood(s.economy, 1000, 0)).toBeCloseTo(20 - 4 * freshShare); // no more than there is
  });
});

describe('in the save', () => {
  it('a loaded town gathers on from the same ground', () => {
    const { s, land } = found([...HUTS]);
    run(s, 6);
    const save = JSON.parse(JSON.stringify(s.saveState(), (_k, v) => (v instanceof Map ? [...v] : v)));
    const land2 = new Ecology(SEED, world);
    const loaded = new Settlement(SEED, world, { forest: land2.trees, waters: land2.fish });
    loaded.setState(save);
    land2.setState(land.getState());
    const atSave = { ...gatheringOf(s)!.brought };
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) {
      s.tick();
      loaded.tick();
    }
    expect(gatheringOf(loaded)!.saved.take()).toEqual(gatheringOf(s)!.saved.take());
    expect(land2.getState().fishStock).toEqual(land.getState().fishStock);
    for (const hut of HUTS) expect(gatheringOf(s)!.brought[GOOD[hut]]).toBeGreaterThan(atSave[GOOD[hut]]);
  }, 60_000);

  it('refuses a malformed part, and takes a save from before there were huts', () => {
    const { s } = found([]);
    const state = s.getState();
    for (const gathering of [
      7,
      ...[
        { picked: 'x' },
        { picked: [[-1, 0.5]] },
        { picked: [[1, 2]] },
        { brought: { gold: 1 } },
        { brought: { fish: -1 } },
        { resting: [-1] },
        { resting: 3 },
      ].map((bad) => ({ picked: [], brought: {}, resting: [], ...bad })),
    ]) {
      expect(() => s.setState({ ...state, gathering } as typeof state), JSON.stringify(gathering)).toThrow(RangeError);
    }
    expect(() => s.setState({ ...state, gathering: undefined } as typeof state)).not.toThrow();
  });
});

describe('the watcher sees it', () => {
  it("a fisher works at the water's edge, facing the water, and walks home with fish", () => {
    init(SEED);
    const s = ww.settlement!;
    const site = s.getBoardKnowledge().gatheringSite!('fisherHut')!;
    s.applyProject({
      decision: 'fisherHut',
      type: 'project',
      projectId: 'build-fisherHut',
      buildingTypeId: 'fisherHut',
      site,
      budgetSpent: 0,
      reasons: ['test'],
    });
    for (const [, b] of s.world.query(Building)) if (b.typeId === 'fisherHut') b.state = 'active';
    let fished = false;
    let carried = false;
    for (let t = 0; t < 3 * TICKS_PER_DAY && !(fished && carried); t++) {
      tick();
      if (t % 10 !== 0) continue;
      for (const v of renderState({ trees: false }).villagers) {
        if (v.carry === 'fish') carried = true;
        // A work bar is drawn only over someone standing at its work.
        if (v.work !== 'fishing' || v.workProgress === undefined) continue;
        const ahead = SIDES.filter(([dx, dy]) => isWater(v.x + dx, v.y + dy)).map(([dx, dy]) =>
          directionOf(dx, dy, -1),
        );
        expect(ahead, `fisher at ${v.x},${v.y}`).toContain(v.direction);
        fished = true;
      }
    }
    expect({ fished, carried }).toEqual({ fished: true, carried: true });
  }, 60_000);
});

describe('where a hut could stand', () => {
  it('beside its ground, clear of water, buildings and roads, and no longer posted once it is ordered', () => {
    const { s } = found([]);
    const posted = (town: Settlement): Hut[] =>
      HUTS.filter((hut) => town.getBoardKnowledge().gatheringSite!(hut) !== null);
    const { x, y } = s.getBoardKnowledge().gatheringSite!('fisherHut')!;
    expect(isWater(x, y)).toBe(false);
    expect(posted(s)).toEqual([...HUTS]);
    const { s: built } = found(['fisherHut']);
    expect(posted(built)).toEqual(['foragerHut']);
  });
});
