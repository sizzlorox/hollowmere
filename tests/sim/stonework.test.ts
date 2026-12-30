/**
 * BRIEF: stone houses, and "the council replaces old ones as materials allow,
 * so the town's look changes as it matures". Stone is dug at a quarry on a
 * deposit and carried to the yard; a wooden house comes down, a stone one goes
 * up in its place, and its people move back in and burn less firewood.
 */
import { describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { Building, buildingType, type BuildingState } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { ConstructionSystem } from '../../src/sim/construction.js';
import { Ecology } from '../../src/sim/ecology.js';
import type { Entity } from '../../src/sim/ecs.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';
import { stoneworkOf } from '../../src/sim/systems/stonework.js';
import { townStore } from '../../src/sim/town-store.js';
import { tuning } from '../../src/sim/town-types.js';
import { Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { buildingActivity } from '../../src/worker/building-activity.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';

const SEED = 42;
const world = generateWorld(SEED);
const { stockCap } = simData.stonework;
const MATERIALS = buildingType('stoneHouse').materials;

const found = (): Settlement => {
  const land = new Ecology(SEED, world);
  return new Settlement(SEED, world, { forest: land.trees, waters: land.fish });
};
function run(s: Settlement, ticks: number, each?: () => void): void {
  for (let t = 0; t < ticks; t++) {
    s.tick();
    each?.();
  }
}
function order(s: Settlement, typeId: string, site: { x: number; y: number }, verb = 'build'): boolean {
  return s.applyProject({
    decision: typeId,
    type: 'project',
    projectId: `${verb}-${typeId}`,
    buildingTypeId: typeId,
    site,
    budgetSpent: 0,
    reasons: ['test'],
  });
}
const rebuild = (s: Settlement, site: { x: number; y: number }): boolean => order(s, 'stoneHouse', site, 'rebuild');
const setState = (s: Settlement, typeId: string, state: BuildingState): void => {
  for (const [, b] of s.world.query(Building)) if (b.typeId === typeId) b.state = state;
};
const only = (s: Settlement, typeId: string): [Entity, Building] => {
  const all = [...s.world.query(Building)].filter(([, b]) => b.typeId === typeId);
  expect(all).toHaveLength(1);
  return all[0];
};

/** A town with a finished quarry on the deposit its board names. */
function withQuarry(): Settlement {
  const s = found();
  order(s, 'quarry', s.getBoardKnowledge().quarrySite!()!);
  setState(s, 'quarry', 'active');
  return s;
}

/** Two wooden houses, everyone living in them, and stone and planks for one upgrade. */
const HOUSES = [
  { x: 6, y: 0 },
  { x: -6, y: 0 },
].map((d) => {
  const { x, y } = found().camp;
  return { x: x + d.x, y: y + d.y };
});
function withHouses(): Settlement {
  const s = found();
  for (const site of HOUSES) order(s, 'woodenHouse', site);
  setState(s, 'woodenHouse', 'active');
  s.rebalanceHomes();
  for (const [id, qty] of MATERIALS) s.economy.putBack(id, qty);
  run(s, 60);
  return s;
}
const residents = (s: Settlement, house: number): number[] =>
  [...s.world.query(Villager)]
    .filter(([, v]) => !v.dead && v.home === tuning.startingHouses + house)
    .map(([e]) => s.entityToGenealogy.get(e)!);
/** Run until the upgrade stands. */
function finishUpgrade(s: Settlement): void {
  for (let day = 0; day < 40; day++) {
    if (only(s, 'stoneHouse')[1].state === 'active') return;
    run(s, TICKS_PER_DAY);
  }
  throw new Error(`the stone house was still '${only(s, 'stoneHouse')[1].state}' after 40 days`);
}

describe('the quarry', () => {
  it('is sited on the stone deposit nearest the camp on foot', () => {
    const site = found().getBoardKnowledge().quarrySite!()!;
    expect(world.getTile(site.x, site.y)!.deposit).toBe('stone');
    const { camp } = found();
    const far = (t: { x: number; y: number }): number => Math.abs(t.x - camp.x) + Math.abs(t.y - camp.y);
    const nearest = Math.min(...world.tiles.filter((t) => t.deposit === 'stone').map(far));
    expect(far(site)).toBeLessThanOrEqual(nearest + 10); // a detour on foot at most
  });

  it('has a quarryman, whose stone enters the books only once it is carried into the yard', () => {
    const s = withQuarry();
    const [quarry] = only(s, 'quarry');
    const yard = (): number => s.economy.getStock('stone');
    let carriedOut = 0;
    let dug = 0;
    run(s, 4 * TICKS_PER_DAY, () => {
      let onBacks = 0;
      for (const [e, v] of s.world.query(Villager)) {
        for (const i of v.inventory) if (i.type === 'stone') onBacks += i.quantity;
        if (s.jobs.get(e)?.workplace === quarry) dug++;
      }
      if (onBacks > 0 && yard() === 0) carriedOut++;
    });
    expect(dug).toBeGreaterThan(0);
    expect(carriedOut).toBeGreaterThan(20); // the walk back, with nothing booked yet
    expect(yard()).toBeGreaterThan(0);
    expect(yard() % 1).toBe(0);
  }, 60_000);

  it('keeps a worker when the fields could take everybody', () => {
    const s = withQuarry();
    const { camp } = s;
    // Five sown fields: a farmer each, and a second place for everyone else.
    for (let i = 0; i < 5; i++) {
      order(s, 'field', { x: camp.x - 6 + i, y: camp.y + 8 });
      s.economy.addField('grain');
    }
    setState(s, 'field', 'active');
    run(s, 61);
    const [quarry] = only(s, 'quarry');
    expect([...s.jobs.values()].filter((j) => j.workplace === quarry)).toHaveLength(1);
  });

  it('rests while the yard has enough stone, and says so', () => {
    const s = withQuarry();
    s.economy.putBack('stone', stockCap);
    run(s, 61);
    const [quarry] = only(s, 'quarry');
    expect([...s.jobs.values()].some((j) => j.workplace === quarry)).toBe(false);
    expect(buildingActivity(s, quarry, { workers: 0, atWork: false }, 0)).toBe('enough stone in store: resting');
    s.economy.withdraw('stone', 1);
    run(s, 60);
    expect([...s.jobs.values()].some((j) => j.workplace === quarry)).toBe(true);
  });

  it('a camp chore that shows stone puts none in the books', () => {
    const s = withQuarry();
    townStore(s).received('stone', 3, s.townStockpile!);
    expect(s.economy.getStock('stone')).toBe(0);
    townStore(s).received('stone', 3, only(s, 'quarry')[0]);
    expect(s.economy.getStock('stone')).toBe(3);
  });
});

describe('a wooden house replaced by a stone one', () => {
  it('takes the materials out of the store, and only when they are all there', () => {
    const s = withHouses();
    s.economy.withdraw('stone', 1);
    const [stone, plank] = [s.economy.getStock('stone'), s.economy.getStock('plank')];
    expect(rebuild(s, HOUSES[0])).toBe(false);
    expect([s.economy.getStock('stone'), s.economy.getStock('plank')]).toEqual([stone, plank]);
    s.economy.putBack('stone', 1);
    expect(rebuild(s, HOUSES[0])).toBe(true);
    expect(s.economy.getStock('stone')).toBe(stone + 1 - MATERIALS.get('stone')!);
    expect(s.economy.getStock('plank')).toBe(plank - MATERIALS.get('plank')!);
  });

  it('is paid for by the same rule on fresh ground, where a wooden house costs the store nothing', () => {
    const s = withHouses();
    const { x, y } = s.camp;
    const stock = (): number[] => ['stone', 'plank', 'log'].map((id) => s.economy.getStock(id));
    const [stone, plank, log] = stock();
    order(s, 'woodenHouse', { x: x + 6, y: y + 4 });
    expect(stock()).toEqual([stone, plank, log]);
    expect(order(s, 'stoneHouse', { x: x - 6, y: y + 4 })).toBe(true);
    expect(stock()).toEqual([stone - MATERIALS.get('stone')!, plank - MATERIALS.get('plank')!, log]);
    const houses = s.state.houses;
    expect(order(s, 'stoneHouse', { x: x - 6, y: y - 4 })).toBe(false);
    expect(s.state.houses).toBe(houses);
    only(s, 'stoneHouse');
  });

  it('only where a wooden house stands', () => {
    const s = withHouses();
    expect(rebuild(s, { x: HOUSES[0].x + 1, y: HOUSES[0].y + 5 })).toBe(false);
    expect(s.economy.getStock('stone')).toBe(MATERIALS.get('stone'));
  });

  it('goes up on the same spot, counts as one house, and its people live elsewhere until they move back in', () => {
    const s = withHouses();
    const [house] = [...s.world.query(Building, Position)].find(
      ([, b, p]) => b.typeId === 'woodenHouse' && p.x === HOUSES[0].x,
    )!;
    const family = residents(s, 0);
    const houses = s.state.houses;
    expect(family.length).toBeGreaterThan(0);
    expect(rebuild(s, HOUSES[0])).toBe(true);
    expect(residents(s, 0)).toEqual([]);
    expect(only(s, 'stoneHouse')).toMatchObject([house, { state: 'planned' }]);
    expect(s.state.houses).toBe(houses);
    expect(
      s
        .getBuildings()
        .map((b) => b.typeId)
        .sort(),
    ).toEqual(['stoneHouse', 'woodenHouse']);
    // Everybody still has a roof: the other house, or a tent.
    for (const [, v] of s.world.query(Villager)) expect(v.home).not.toBeNull();

    finishUpgrade(s);
    run(s, 60);
    expect(residents(s, 0)).toEqual(family);
  }, 60_000);

  it('is a new building on the same entity, worn at the rate of stone from then on', () => {
    const s = withHouses();
    const [house, wooden] = [...s.world.query(Building)].find(([, b]) => b.typeId === 'woodenHouse')!;
    const wornBy = (b: Building): number => {
      const before = b.condition;
      new ConstructionSystem().tick(s.world, { season: 1, temperature: 15, precipitation: 0 });
      return (before - b.condition) * TICKS_PER_DAY;
    };
    expect(wornBy(wooden)).toBeCloseTo(buildingType('woodenHouse').conditionDecayPerDay, 9);
    rebuild(s, HOUSES[0]);
    // Whatever was worked out from the wooden house keeps a wooden house: the
    // change of type is one the world reports.
    expect(wooden.typeId).toBe('woodenHouse');
    const stone = s.world.getComponent(house, Building)!;
    expect(stone.typeId).toBe('stoneHouse');
    stone.state = 'active';
    expect(wornBy(stone)).toBeCloseTo(buildingType('stoneHouse').conditionDecayPerDay, 9);
  });

  it('not while a repair of it is under way', () => {
    const s = withHouses();
    const [house] = [...s.world.query(Building)].map(([, b]) => b);
    [house.state, house.condition] = ['damaged', 0.3];
    house.orderRepair();
    expect(rebuild(s, HOUSES[0])).toBe(false);
    expect(house).toMatchObject({ typeId: 'woodenHouse', state: 'damaged' });
  });

  it('gives what the family had at home back to the store', () => {
    const s = withHouses();
    const home = s.households.stockOf(tuning.startingHouses)!;
    [home.foodKg, home.firewoodKg] = [7, 5];
    const [food, wood] = [s.state.food, s.economy.getStock('firewood')];
    rebuild(s, HOUSES[0]);
    expect(s.state.food).toBeCloseTo(food + 7, 9);
    expect(s.economy.getStock('firewood')).toBeCloseTo(wood + 5, 9);
  });

  it('burns less firewood than a wooden one for as many people', () => {
    const s = withHouses();
    rebuild(s, HOUSES[0]);
    setState(s, 'stoneHouse', 'active');
    s.rebalanceHomes();
    const burnt = [0, 1].map((k) => {
      const stock = s.households.stockOf(tuning.startingHouses + k)!;
      stock.firewoodKg = 100;
      return stock;
    });
    const people = [0, 1].map((k) => residents(s, k).length);
    s.households.burnDay(s.state.population);
    const [stone, wooden] = burnt.map((stock, k) => (100 - stock.firewoodKg) / people[k]);
    expect(wooden).toBeCloseTo(simData.economy.consumptionPerPersonPerDay.firewoodKg, 9);
    expect(stone / wooden).toBeCloseTo(simData.buildings.find((b) => b.id === 'stoneHouse')!.firewoodShare!, 9);
    expect(stone).toBeLessThan(wooden);
  });

  it("counts the stone house's smaller hearth in the days of firewood shown", () => {
    const s = withHouses();
    rebuild(s, HOUSES[0]);
    setState(s, 'stoneHouse', 'active');
    s.rebalanceHomes();
    const perPerson = simData.economy.consumptionPerPersonPerDay.firewoodKg;
    const share = buildingType('stoneHouse').firewoodShare;
    const living = residents(s, 0).length;
    s.households.stockOf(tuning.startingHouses)!.firewoodKg = living * perPerson * share * 10;
    s.economy.putBack('firewood', 500);
    ww.settlement = s;
    try {
      const house = s.getBuildingSites().findIndex((b) => b.typeId === 'stoneHouse');
      expect(buildingAgent(house)!.homeStock!.firewoodDays).toBe(10);
      const hearths = (s.state.population - living * (1 - share)) * perPerson;
      expect(renderState({ trees: false }).stocks!.firewoodDays).toBeCloseTo(
        s.economy.getStock('firewood') / hearths,
        9,
      );
    } finally {
      ww.settlement = null;
    }
  });

  it('the board offers the most worn of the old wooden houses, never a new one or one under repair', () => {
    const s = withHouses();
    const houses = [...s.world.query(Building)].map(([, b]) => b);
    expect(s.getBoardKnowledge().oldHouse!()).toBeNull();
    houses[0].condition = simData.stonework.wornBelow;
    expect(s.getBoardKnowledge().oldHouse!()).toBeNull();
    houses[0].condition = 0.65;
    houses[1].condition = 0.6;
    expect(s.getBoardKnowledge().oldHouse!()).toEqual(HOUSES[1]);
    houses[1].state = 'damaged';
    houses[1].condition = 0.3;
    houses[1].orderRepair();
    expect(s.getBoardKnowledge().oldHouse!()).toEqual(HOUSES[0]);
    houses[0].state = 'ruin';
    expect(s.getBoardKnowledge().oldHouse!()).toBeNull();
  });
});

describe('a save made while the house is rebuilt', () => {
  it('moves the same family back in, from a full save and from a plain state', () => {
    const s = withHouses();
    const family = residents(s, 0);
    rebuild(s, HOUSES[0]);
    run(s, 200);
    for (const save of [s.saveState(), s.getState()]) {
      const loaded = found();
      loaded.setState(structuredClone(save));
      expect(residents(loaded, 0)).toEqual([]);
      finishUpgrade(loaded);
      run(loaded, 60);
      expect(residents(loaded, 0)).toEqual(family);
    }
  }, 60_000);

  it('goes on exactly as the town that was saved', () => {
    const s = withHouses();
    rebuild(s, HOUSES[0]);
    run(s, 200);
    const loaded = found();
    loaded.setState(structuredClone(s.saveState()));
    for (const t of [s, loaded]) run(t, 6 * TICKS_PER_DAY);
    expect(loaded.getState()).toEqual(s.getState());
  }, 60_000);

  it('loads from before there was stonework, and refuses a malformed part unchanged', () => {
    const s = withHouses();
    const { stonework: _, ...old } = s.getState() as unknown as Record<string, unknown>;
    expect(() => found().setState(old as never)).not.toThrow();
    const bad = [
      null,
      {},
      { movedOut: 3 },
      { movedOut: [null] },
      { movedOut: [{ x: 1.5, y: 0, family: [] }] },
      { movedOut: [{ x: 1, y: 0, family: [-1] }] },
    ];
    for (const stonework of bad) {
      const before = JSON.stringify(s.getState());
      expect(() => s.setState({ ...s.getState(), stonework } as never), JSON.stringify(stonework)).toThrow(RangeError);
      expect(JSON.stringify(s.getState())).toBe(before);
    }
  });

  it('forgets the family of a house that fell to ruin before it was done', () => {
    const s = withHouses();
    rebuild(s, HOUSES[0]);
    expect(stoneworkOf(s)!.saved.take()).toMatchObject({ movedOut: [HOUSES[0]] });
    only(s, 'stoneHouse')[1].state = 'ruin';
    run(s, 60);
    expect(stoneworkOf(s)!.saved.take()).toEqual({ movedOut: [] });
  });
});
