/**
 * The brief's civic buildings (BRIEF Construction: school, chapel or gathering
 * hall, burial ground, town board, bridge): each is a data/sim.json building
 * type the council demands from what the town board knows, builders put up
 * like any other site, and that changes the town once it stands:
 *
 *  - town board: posts stock levels; villagers learn them as 'town-board' facts;
 *  - burial ground: the dead are buried; without one, a town with dead mourns
 *    (a mood penalty for the living);
 *  - school: children of school age become educated, and educated builders
 *    work faster;
 *  - chapel: a gathering every few days (a mood event, and villagers who meet
 *    there grow closer);
 *  - bridge: a water crossing becomes walkable.
 */
import { describe, it, expect } from 'vitest';
import simData from '../../data/tuning.js';
import { BUILDING_TYPES, Building, type BuildingState } from '../../src/sim/building.js';
import { Council, type TownBoardKnowledge, type CouncilDecision } from '../../src/sim/council.js';
import { World, type Entity } from '../../src/sim/ecs.js';
import { Position } from '../../src/sim/position.js';
import { Villager, type SkillSet } from '../../src/sim/villager.js';
import { CivicSystem, CIVIC_TYPES, findBridgeSite } from '../../src/sim/civic.js';
import { SkillSocialSystem, EducationComponent, MoodComponent } from '../../src/sim/skills-social.js';
import { KnowledgeComponent, know } from '../../src/sim/knowledge.js';
import { GraveComponent } from '../../src/sim/lifecycle.js';
import { ConstructionSystem, type Weather } from '../../src/sim/construction.js';
import { CostGrid } from '../../src/sim/pathfind.js';
import { MovementSystem } from '../../src/sim/movement.js';
import { Movement } from '../../src/sim/villager.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Settlement } from '../../src/sim/settlement.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { setFoodPool } from '../food-pool.js';

const civic = (simData as unknown as { civic: Record<string, number> }).civic;
const CLEAR: Weather = { season: 1, temperature: 18, precipitation: 0 };

// ---------------------------------------------------------------- helpers

/** A house, a food building, a woodcutter and a well stand: the council orders
 *  no civic building before the camp can shelter, feed and warm itself. */
const SETTLED: ReadonlyArray<[string, number]> = [
  ['woodenHouse', 1],
  ['hunterLodge', 1],
  ['woodcutter', 1],
  ['well', 1],
];

/** A healthy small town: food in surplus, housing with room, below every
 *  civic threshold, so each test raises exactly the demand it is about. */
function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  return {
    tick: 0,
    year: 3,
    month: 5,
    season: 1,
    population: 5,
    stocks: new Map([['food', 5000]]),
    consumptionPerMonth: new Map([['food', 100]]),
    productionPerMonth: new Map([['food', 400]]),
    housingCapacity: 60,
    housingOccupied: 30,
    children: 0,
    dead: 0,
    standing: new Map(SETTLED),
    underway: new Map(),
    bridgeSite: null,
    ...over,
  };
}

function ordered(b: TownBoardKnowledge): CouncilDecision[] {
  const council = new Council(1);
  const problems = council.prioritise(council.assess(b), b);
  return council.act(b.tick, b, problems).filter((d) => d.type === 'project');
}
const orderedTypes = (b: TownBoardKnowledge): string[] => ordered(b).map((d) => d.buildingTypeId ?? d.projectId ?? '');

const SKILLS: SkillSet = {
  farming: 0,
  woodcutting: 0,
  building: 0.5,
  hunting: 0,
  crafting: 0,
  healing: 0,
  teaching: 0,
};

function addVillager(world: World, ageYears: number, x = 0, y = 0): Entity {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, Villager, {
    name: `V${e}`,
    sex: 'female',
    ageYears,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { ...SKILLS },
    weightLimitKg: 30,
    home: null,
    workplace: null,
    homeTile: [x, y],
  });
  world.addComponent(e, KnowledgeComponent);
  return e;
}

function addBuilding(world: World, typeId: string, x: number, y: number, state: BuildingState = 'active'): Building {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  return world.addComponent(e, Building, { typeId, state });
}

function system(open?: (x: number, y: number, walkable: boolean) => void): CivicSystem {
  return new CivicSystem(new SkillSocialSystem(), open);
}
const day = (n: number) => ({
  tick: n * TICKS_PER_DAY,
  day: n,
  stocks: new Map([
    ['food', 1234],
    ['log', 56],
  ]),
  dead: 0,
});

// ---------------------------------------------------------------- data

describe('civic buildings: data', () => {
  it.each(['townBoard', 'burialGround', 'school', 'chapel', 'bridge'])(
    '%s is a building type with labour, materials and a council cost',
    (id) => {
      expect(CIVIC_TYPES).toContain(id);
      const type = BUILDING_TYPES.get(id);
      expect(type, id).toBeDefined();
      expect(type!.labourTicks).toBeGreaterThan(0);
      expect(type!.materials.size).toBeGreaterThan(0);
      expect((simData.council.projectCost as Record<string, number>)[id]).toBeGreaterThan(0);
    },
  );
});

// ---------------------------------------------------------------- council demand

describe('civic buildings: the council demands each from what the board knows', () => {
  it('orders a town board once the town is big enough, and only one', () => {
    expect(orderedTypes(board({ population: civic.townBoardMinPopulation }))).toContain('townBoard');
    expect(orderedTypes(board({ population: civic.townBoardMinPopulation - 1 }))).not.toContain('townBoard');
    const big = civic.townBoardMinPopulation;
    expect(orderedTypes(board({ population: big, standing: new Map([...SETTLED, ['townBoard', 1]]) }))).not.toContain(
      'townBoard',
    );
    expect(orderedTypes(board({ population: big, underway: new Map([['townBoard', 1]]) }))).not.toContain('townBoard');
  });

  it('orders a burial ground once someone has died, not before', () => {
    expect(orderedTypes(board({ dead: civic.burialGroundMinDead }))).toContain('burialGround');
    expect(orderedTypes(board({ dead: 0 }))).not.toContain('burialGround');
    expect(orderedTypes(board({ dead: 5, standing: new Map([...SETTLED, ['burialGround', 1]]) }))).not.toContain(
      'burialGround',
    );
  });

  it('orders a school once there are enough children', () => {
    expect(orderedTypes(board({ children: civic.schoolMinChildren }))).toContain('school');
    expect(orderedTypes(board({ children: civic.schoolMinChildren - 1 }))).not.toContain('school');
    expect(orderedTypes(board({ children: 20, standing: new Map([...SETTLED, ['school', 1]]) }))).not.toContain(
      'school',
    );
  });

  it('orders a chapel (gathering hall) once the town is big enough', () => {
    expect(orderedTypes(board({ population: civic.chapelMinPopulation }))).toContain('chapel');
    expect(orderedTypes(board({ population: civic.chapelMinPopulation - 1 }))).not.toContain('chapel');
  });

  it('orders a bridge on the water crossing the board knows of, with no road onto the river', () => {
    const site = { x: 40, y: 12 };
    const withSite = board({ population: civic.bridgeMinPopulation, bridgeSite: site });
    const bridge = ordered(withSite).find((d) => d.buildingTypeId === 'bridge');
    expect(bridge?.site).toEqual(site);
    expect(bridge?.roadTiles).toBeUndefined();
    expect(orderedTypes(board({ population: civic.bridgeMinPopulation, bridgeSite: null }))).not.toContain('bridge');
    expect(orderedTypes(board({ population: civic.bridgeMinPopulation - 1, bridgeSite: site }))).not.toContain(
      'bridge',
    );
  });

  it('a grown town asks for the town board and burial ground before the costlier chapel', () => {
    const council = new Council(1);
    const b = board({ population: 30, dead: 2, children: 5, bridgeSite: { x: 1, y: 1 } });
    const civicIds = council
      .prioritise(council.assess(b), b)
      .map((p) => p.id)
      .filter((id) => id.startsWith('civic-'));
    expect(civicIds).toEqual([
      'civic-townBoard',
      'civic-burialGround',
      'civic-school',
      'civic-chapel',
      'civic-bridge',
      'civic-tradingPost',
      'civic-tavern',
    ]);
  });

  it('asks for nothing civic when the board does not post which buildings stand', () => {
    const blind = board({ population: 40, children: 10, dead: 3, standing: undefined });
    const ids = new Council(1).prioritise([], blind).map((p) => p.id);
    expect(ids.filter((id) => id.startsWith('civic-'))).toEqual([]);
  });

  it('builds nothing civic while food is about to run out', () => {
    const famine = board({
      population: 40,
      children: 10,
      dead: 3,
      bridgeSite: { x: 1, y: 1 },
      stocks: new Map([['food', 50]]),
      consumptionPerMonth: new Map([['food', 400]]),
      productionPerMonth: new Map([['food', 0]]),
    });
    const civicOrders = orderedTypes(famine).filter((t) => (CIVIC_TYPES as readonly string[]).includes(t));
    expect(civicOrders).toEqual([]);
  });

  it('explains each civic order in the chronicle', () => {
    const council = new Council(1);
    const b = board({ dead: 2 });
    council.act(0, b, council.prioritise(council.assess(b), b));
    const entry = council.chronicle().find((e) => e.projectId === 'burialGround');
    expect(entry?.reasons.join(' ')).toMatch(/2 dead/);
  });
});

// ---------------------------------------------------------------- effects

describe('town board: posts stock levels', () => {
  it('every living villager learns the posted stocks as town-board facts', () => {
    const world = new World();
    const a = addVillager(world, 30);
    addBuilding(world, 'townBoard', 5, 5);
    system().onDay(world, day(1));
    const fact = know(world.getComponent(a, KnowledgeComponent)!, 'stock:food');
    expect(fact).toEqual({ value: 1234, source: 'town-board', learnedAt: TICKS_PER_DAY });
  });

  it('posts nothing without a standing board (planned or ruined ones do not count)', () => {
    const world = new World();
    const a = addVillager(world, 30);
    addBuilding(world, 'townBoard', 5, 5, 'under construction');
    addBuilding(world, 'townBoard', 6, 6, 'ruin');
    system().onDay(world, day(1));
    expect(know(world.getComponent(a, KnowledgeComponent)!, 'stock:food')).toBeUndefined();
  });
});

describe('burial ground: the dead are buried', () => {
  it('a town with dead and no burial ground mourns; a burial ground ends it and buries the graves', () => {
    const world = new World();
    const grave = world.addComponent(world.createEntity(), GraveComponent, { deceasedName: 'Ada', buried: false });
    const civicSys = system();
    civicSys.onDay(world, { ...day(1), dead: 1 });
    expect(civicSys.burialMoodPenalty()).toBe(civic.missingBurialMoodPenalty);
    expect(civic.missingBurialMoodPenalty).toBeGreaterThan(0);
    expect(grave.buried).toBe(false);

    addBuilding(world, 'burialGround', 3, 3);
    civicSys.onDay(world, { ...day(2), dead: 1 });
    expect(civicSys.burialMoodPenalty()).toBe(0);
    expect(grave.buried).toBe(true);
  });

  it('no one mourns a missing burial ground before anyone has died', () => {
    const civicSys = system();
    civicSys.onDay(new World(), { ...day(1), dead: 0 });
    expect(civicSys.burialMoodPenalty()).toBe(0);
  });
});

describe('school: children are educated, educated builders work faster', () => {
  it('educates school-age children while a school stands, not infants or adults', () => {
    const world = new World();
    const child = addVillager(world, simData.civic.schoolStartAgeYears + 1);
    const infant = addVillager(world, 1);
    const adult = addVillager(world, 30);
    addBuilding(world, 'school', 4, 4);
    system().onDay(world, day(1));
    expect(world.getComponent(child, EducationComponent)?.educated).toBe(true);
    expect(world.getComponent(infant, EducationComponent)?.educated ?? false).toBe(false);
    expect(world.getComponent(adult, EducationComponent)?.educated ?? false).toBe(false);
  });

  it('educates no one without a school', () => {
    const world = new World();
    const child = addVillager(world, 8);
    system().onDay(world, day(1));
    expect(world.getComponent(child, EducationComponent)?.educated ?? false).toBe(false);
  });

  /** Ticks for one builder (educated or not, same skill) to clear a planned site. */
  function ticksToClear(educated: boolean): number {
    const world = new World();
    const builder = addVillager(world, 30, 10, 10);
    if (educated) new SkillSocialSystem().educate(world, builder, 0);
    const site = addBuilding(world, 'woodenHouse', 10, 10, 'planned');
    const construction = new ConstructionSystem();
    let t = 0;
    while (site.state === 'planned' && t < 10_000) {
      construction.tick(world, CLEAR);
      t++;
    }
    return t;
  }

  it('an educated builder clears a site faster than an unschooled one of the same skill', () => {
    const schooled = ticksToClear(true);
    const unschooled = ticksToClear(false);
    expect(schooled).toBeLessThan(unschooled);
    expect(unschooled / schooled).toBeCloseTo(1 + simData.skills.educationSpeedBonus, 1);
  });
});

describe('chapel: the town gathers', () => {
  it('on a gathering day every living villager gets a gathering mood event, and meeting there counts as a gathering place', () => {
    const world = new World();
    const a = addVillager(world, 30);
    addBuilding(world, 'chapel', 2, 2);
    const civicSys = system();
    const interval = simData.civic.gatheringIntervalDays;
    civicSys.onDay(world, day(interval * 3));
    const events = world.getComponent(a, MoodComponent)?.events ?? [];
    expect(events.map((e) => e.kind)).toEqual(['gathering']);
    expect(events[0].intensity).toBe(simData.civic.gatheringMoodIntensity);
    expect(civicSys.atGatheringPlace()).toBe(true);
  });

  it('no gathering between gathering days, and none at all without a chapel', () => {
    const world = new World();
    const a = addVillager(world, 30);
    const interval = simData.civic.gatheringIntervalDays;
    const noChapel = system();
    noChapel.onDay(world, day(interval * 3));
    expect(world.getComponent(a, MoodComponent)?.events ?? []).toEqual([]);
    expect(noChapel.atGatheringPlace()).toBe(false);

    addBuilding(world, 'chapel', 2, 2);
    system().onDay(world, day(interval * 3 + 1));
    expect(world.getComponent(a, MoodComponent)?.events ?? []).toEqual([]);
  });
});

describe('bridge: crossing water', () => {
  /** 9x5 map: land, with a 1-tile river at x = 6 and a 3-tile lake at x = 0..2 on row 0. */
  function tinyWorld() {
    const terrain = (x: number, y: number): string => (x === 6 || (y === 0 && x <= 2) ? 'water' : 'grass');
    return {
      width: 9,
      height: 5,
      getTile: (x: number, y: number) =>
        x < 0 || y < 0 || x >= 9 || y >= 5 ? undefined : { x, y, terrain: terrain(x, y) },
    };
  }

  it('the board knows the nearest one-tile crossing within reach of the camp', () => {
    expect(findBridgeSite(tinyWorld(), { x: 4, y: 2 }, 10)).toEqual({ x: 6, y: 2 });
    expect(findBridgeSite(tinyWorld(), { x: 4, y: 4 }, 10)).toEqual({ x: 6, y: 4 });
    expect(findBridgeSite(tinyWorld(), { x: 0, y: 4 }, 3)).toBeNull(); // the river is out of reach
  });

  it('opens the crossing once the bridge stands, and closes it again when the bridge is ruined', () => {
    const calls: string[] = [];
    const world = new World();
    const bridge = addBuilding(world, 'bridge', 6, 2, 'under construction');
    const civicSys = system((x, y, open) => calls.push(`${x},${y}:${open}`));
    // Builders must stand on the site, so the tile opens with the unfinished bridge.
    civicSys.onDay(world, day(1));
    expect(calls).toEqual(['6,2:true']);
    bridge.state = 'active';
    civicSys.onDay(world, day(2));
    civicSys.onDay(world, day(3));
    expect(calls).toEqual(['6,2:true']);
    bridge.state = 'ruin';
    civicSys.onDay(world, day(4));
    expect(calls).toEqual(['6,2:true', '6,2:false']);
  });

  it('a villager can path across the river only once its tile is opened', () => {
    const grid = new CostGrid(5, 3, (x) => ({ walkable: x !== 2, cost: 1 }));
    const movement = new MovementSystem(grid);
    expect(movement.route([0, 1], [4, 1]).found).toBe(false);
    movement.setTile(2, 1, { walkable: true, cost: 0.75 });
    const path = movement.route([0, 1], [4, 1]);
    expect(path.found).toBe(true);
    expect(path.path).toContainEqual([2, 1]);
  });
});

// ---------------------------------------------------------------- wired into the settlement

describe('bridge: builders can reach the unbuilt bridge', () => {
  it('a builder with no job walks to an unfinished bridge on a water tile and stands on it', () => {
    const world = new World();
    const bridge = addBuilding(world, 'bridge', 6, 2, 'planned');
    expect(bridge.wantsBuilder()).toBe(true);
    const v = world.createEntity();
    world.addComponent(v, Position, { x: 4, y: 2 });
    world.addComponent(v, Villager, {
      name: 'builder',
      sex: 'male',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 15,
      home: null,
      workplace: null,
      homeTile: [4, 2],
    });
    world.addComponent(v, Movement, { destination: null });
    world.addComponent(v, MindComponent, 60);
    world.getComponent(v, MindComponent)!.currentPlan = [{ actionId: 'work at job' }];
    // 9x5 land with a one-tile river at x = 6 (impassable until bridged).
    const grid = new CostGrid(9, 5, (x) => ({ walkable: x !== 6, cost: 1 }));
    const movement = new MovementSystem(grid);
    const open = (x: number, y: number, walkable: boolean): void =>
      movement.setTile(x, y, { walkable, cost: walkable ? 1 : 0 });
    system(open).onDay(world, day(1));
    for (let t = 0; t < 10; t++) movement.tick(world);
    const pos = world.getComponent(v, Position)!;
    expect([pos.x, pos.y]).toEqual([6, 2]);
  });
});

describe('civic buildings: wired into the settlement', () => {
  it('the board reports children, the dead, standing buildings and the bridge crossing', () => {
    const s = new Settlement(1);
    const b = s.getBoardKnowledge();
    expect(typeof b.children).toBe('number');
    expect(b.dead).toBe(0);
    expect(b.standing).toBeInstanceOf(Map);
    expect(b.bridgeSite).toBeNull(); // no map bound: no water to cross
  });

  it('nobody who stands on a bridge site the day it is ordered is stranded there, loaded or not', () => {
    const map = generateWorld(42);
    const s = new Settlement(42, map);
    for (let t = 0; t < 20 * 60; t++) s.tick();
    const site = s.getBoardKnowledge().bridgeSite!;
    expect(map.getTile(site.x, site.y)!.terrain).toBe('water');
    s.applyProject({
      decision: 'Council orders bridge',
      type: 'project',
      projectId: 'build-bridge',
      buildingTypeId: 'bridge',
      site,
      budgetSpent: 1,
      reasons: ['test'],
    });
    const saved = s.getState();
    const at = saved.construction!.positions.findIndex(([id]) => id === 0);
    saved.construction!.positions[at] = [0, site.x, site.y];
    const loaded = new Settlement(42, map);
    loaded.setState(saved);
    Object.assign(s.agentView().world.getComponent(s.agentView().entityOf(0)!, Position)!, site);
    for (const town of [s, loaded]) {
      for (let t = 0; t < 3.5 * 60; t++) town.tick(); // 23:30, before the daily civic round
      const { world, entityOf } = town.agentView();
      const p = world.getComponent(entityOf(0)!, Position)!;
      expect([p.x, p.y]).toEqual(world.getComponent(entityOf(0)!, Villager)!.homeTile);
    }
  });

  it('a council-ordered town board, once standing, posts stocks to the settlers within a day', () => {
    const s = new Settlement(1);
    expect(
      s.applyProject({
        decision: 'Council orders townBoard',
        type: 'project',
        projectId: 'townBoard',
        buildingTypeId: 'townBoard',
        site: { x: 3, y: 3 },
        budgetSpent: 3,
        reasons: ['test'],
      }),
    ).toBe(true);
    const world = (s as unknown as { world: World }).world;
    const [, building] = [...world.query(Building)].find(([, bb]) => bb.typeId === 'townBoard')!;
    expect(s.getBoardKnowledge().underway?.get('townBoard')).toBe(1);
    building.state = 'active';
    for (let t = 0; t < TICKS_PER_DAY + 1; t++) s.tick();
    expect(s.getBoardKnowledge().standing?.get('townBoard')).toBe(1);
    const informed = [...world.query(Villager, KnowledgeComponent)].filter(
      ([, v, k]) => !v.dead && know(k, 'stock:food')?.source === 'town-board',
    );
    expect(informed.length).toBeGreaterThan(0);

    // An empty pool is news too, on the board and to the settlers.
    let emptied = false;
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) {
      setFoodPool(s.economy, 0);
      s.tick();
      emptied ||= [...world.query(Villager, KnowledgeComponent)].some(
        ([, v, k]) => !v.dead && know(k, 'stock:food')?.value === 0,
      );
    }
    expect(emptied).toBe(true);
    expect([...s.getBoardKnowledge().stocks][0]).toEqual(['food', 0]);
  });
});
