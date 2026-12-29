/**
 * Construction: buildings with a footprint and a state machine, built by
 * builders who physically haul materials to the site.
 *
 * Acceptance (BRIEF M3 / PLAN 3.7):
 *  - a planned house advances to active once its materials are hauled to the
 *    site and enough builder ticks have passed;
 *  - rain slows construction and deep winter stops it;
 *  - an unrepaired active building's condition decays until it is damaged,
 *    and a builder at the site can repair a damaged building.
 *
 * These tests drive the ECS + systems directly (headless Node), so they are
 * deterministic and independent of the renderer. Weather is supplied as a
 * plain snapshot, so each scenario controls season/temperature/precipitation
 * without involving the climate system.
 */

import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { ItemPile, Hauling, HaulJob, HaulSystem } from '../src/sim/haul.js';
import { Building, buildingType } from '../src/sim/building.js';
import { Movement, Villager, type SkillSet } from '../src/sim/villager.js';
import { Stockpile } from '../src/sim/storage.js';
import { Settlement } from '../src/sim/settlement.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { ConstructionSystem, type BuildingState, type Weather } from '../src/sim/construction.js';
import type { CouncilDecision } from '../src/sim/council.js';
import { assignJobs } from '../src/sim/jobs.js';

const CLEAR: Weather = { season: 1, temperature: 18, precipitation: 0 }; // summer, dry
function buildHouseDecision(site?: { x: number; y: number }): CouncilDecision {
  return {
    decision: 'Council orders build-house',
    type: 'project',
    projectId: 'build-house',
    buildingTypeId: 'woodenHouse',
    site: site ?? { x: 10, y: 10 },
    roadTiles: [],
    budgetSpent: 6,
    reasons: ['housing shortage'],
  };
}
const RAIN: Weather = { season: 1, temperature: 15, precipitation: 4 }; // summer rain
const DEEP_WINTER: Weather = { season: 3, temperature: -6, precipitation: 0 }; // freezing winter

function makeWorld(): World {
  return new World();
}

function addVillager(
  world: World,
  x: number,
  y: number,
  props: { buildingSkill?: number; weightLimitKg?: number } = {},
): number {
  const e = world.createEntity();
  const skills: SkillSet = {
    farming: 0,
    woodcutting: 0,
    building: props.buildingSkill ?? 0.5,
    hunting: 0,
    crafting: 0,
    healing: 0,
    teaching: 0,
  };
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, Villager, {
    name: 'Test',
    sex: 'male',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills,
    weightLimitKg: props.weightLimitKg ?? 40,
    home: null,
    homeTile: [x, y],
    workplace: null,
  });
  world.addComponent(e, Hauling);
  world.addComponent(e, Movement);
  return e;
}

/** A storage building with item stacks, used as a haul source. */
function addStockpile(world: World, x: number, y: number, stacks: Record<string, number>): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  const stockpile = world.addComponent(e, Stockpile, {
    type: 'stockpileYard',
    capacityKg: 10000,
    coldStorage: false,
  });
  for (const [typeId, quantity] of Object.entries(stacks)) {
    stockpile.stacks.set(typeId, { quantity, spoilageTicks: 0 });
  }
  return e;
}

/** A haul job from one entity's position to another's. */
function addHaulJob(world: World, source: number, dest: number, typeId: string, quantity: number): number {
  const e = world.createEntity();
  world.addComponent(e, HaulJob, { sourceEntity: source, destEntity: dest, typeId, quantity });
  return e;
}

/** A construction site: Position + ItemPile (materials pile) + Building. */
function addBuilding(world: World, typeId: string, x: number, y: number, state: BuildingState = 'planned'): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, ItemPile);
  const building = world.addComponent(e, Building, { typeId });
  if (state !== 'planned') {
    building.state = state;
  }
  return e;
}

function runTicks(
  world: World,
  haul: HaulSystem,
  construction: ConstructionSystem,
  ticks: number,
  weather: Weather,
): void {
  for (let i = 0; i < ticks; i++) {
    haul.tick(world);
    construction.tick(world, weather);
  }
}

function stateOf(world: World, building: number): BuildingState {
  return world.getComponent(building, Building)!.state;
}

describe('construction: a planned house becomes active once materials are hauled and built', () => {
  it('advances planned -> cleared -> materials delivered -> under construction -> active', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'woodenHouse', 10, 10);
    // Stockpile adjacent to the site holds the required materials (20 logs, 10 planks).
    const stockpile = addStockpile(world, 9, 10, { log: 20, plank: 10 });
    // Haul jobs move those materials from the stockpile to the construction site.
    addHaulJob(world, stockpile, house, 'log', 20);
    addHaulJob(world, stockpile, house, 'plank', 10);
    // The builder lives on site with tiny capacity so it cannot haul (focuses on building).
    const builder = addVillager(world, 10, 10, { buildingSkill: 0.5, weightLimitKg: 5 });
    // The hauler starts at the stockpile and can carry everything in a couple of trips.
    const hauler = addVillager(world, 9, 10, { buildingSkill: 0, weightLimitKg: 40 });

    const haul = new HaulSystem();
    const construction = new ConstructionSystem();
    const states: BuildingState[] = [];

    for (let i = 0; i < 2000; i++) {
      haul.tick(world);
      construction.tick(world, CLEAR);
      states.push(stateOf(world, house));
    }

    expect(stateOf(world, house)).toBe('active');
    const comp = world.getComponent(house, Building)!;
    expect(comp.condition).toBeGreaterThan(0);
    expect(comp.condition).toBeLessThanOrEqual(1);
    // The site pile is empty: every hauled material was consumed into the build.
    const pile = world.getComponent(house, ItemPile)!;
    expect(pile.stacks.size).toBe(0);

    // Every state of the machine was visited, in order.
    const first = (s: BuildingState) => states.indexOf(s);
    expect(first('planned')).toBeGreaterThanOrEqual(0);
    expect(first('cleared')).toBeGreaterThan(first('planned'));
    expect(first('materials delivered')).toBeGreaterThan(first('cleared'));
    expect(first('under construction')).toBeGreaterThan(first('materials delivered'));
    expect(first('active')).toBeGreaterThan(first('under construction'));

    expect(builder).not.toBe(hauler);
    expect(world.getComponent(stockpile, Stockpile)!.stacks.size).toBe(0);
  });
});

describe('construction: weather gates progress', () => {
  function progressAfter(ticks: number, weather: Weather, buildingSkill: number): number {
    const world = makeWorld();
    const house = addBuilding(world, 'woodenHouse', 10, 10, 'under construction');
    const building = world.getComponent(house, Building)!;
    // Stock the site pile with the required materials so the build can proceed;
    // a building under construction cannot progress without its materials.
    const pile = world.getComponent(house, ItemPile)!;
    for (const [typeId, qty] of buildingType(building.typeId).materials) {
      pile.stacks.set(typeId, { quantity: qty, spoilageTicks: 0 });
    }
    addVillager(world, 10, 10, { buildingSkill, weightLimitKg: 40 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();
    runTicks(world, haul, construction, ticks, weather);
    return world.getComponent(house, Building)!.progress;
  }

  it('builds in clear weather', () => {
    expect(progressAfter(300, CLEAR, 0.5)).toBeGreaterThan(0);
  });

  it('builds slower in rain', () => {
    const clear = progressAfter(300, CLEAR, 0.5);
    const rain = progressAfter(300, RAIN, 0.5);
    expect(rain).toBeGreaterThan(0);
    expect(rain).toBeLessThan(clear);
    expect(rain).toBeCloseTo(clear / 2, 2);
  });

  it('does not build at all in deep winter', () => {
    expect(progressAfter(300, DEEP_WINTER, 0.5)).toBe(0);
    // A planned site is not cleared in deep winter either.
    const world = makeWorld();
    const house = addBuilding(world, 'tent', 10, 10, 'planned');
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();
    runTicks(world, haul, construction, 50, DEEP_WINTER);
    expect(stateOf(world, house)).toBe('planned');
  });

  it('builds faster with higher skill', () => {
    expect(progressAfter(300, CLEAR, 1)).toBeGreaterThan(progressAfter(300, CLEAR, 0));
  });
});

describe('construction: an unskilled villager still builds, only slower', () => {
  // Progress was skill x rate, and only a builder by trade ever gains building
  // skill, so a farmer standing on a site added nothing. On seed 0 two tailors and
  // three tanners sat at 'planned' for years with workers on their tiles (devlog 22).
  function clearingTicks(skill: number): number {
    const world = makeWorld();
    const site = addBuilding(world, 'tanner', 10, 10);
    addVillager(world, 10, 10, { buildingSkill: skill });
    const construction = new ConstructionSystem();
    for (let t = 1; t <= 1000; t++) {
      construction.tick(world, CLEAR);
      if (stateOf(world, site) !== 'planned') return t;
    }
    return Infinity;
  }

  it('a villager with no building skill clears a planned site', () => {
    expect(clearingTicks(0)).toBeLessThan(1000);
  });

  it('a skilled builder clears it faster than an unskilled one', () => {
    expect(clearingTicks(1)).toBeLessThan(clearingTicks(0));
  });
});

describe('construction: condition decays and is repaired', () => {
  it('an unrepaired active building decays until damaged', () => {
    const world = makeWorld();
    const tent = addBuilding(world, 'tent', 10, 10, 'active');
    world.getComponent(tent, Building)!.condition = 0.45;
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    // A tent loses 0.001 condition a day: 40 days leave it above the 0.4 damage line.
    runTicks(world, haul, construction, 40 * TICKS_PER_DAY, CLEAR);
    expect(stateOf(world, tent)).toBe('active');
    expect(world.getComponent(tent, Building)!.condition).toBeLessThan(0.45);

    runTicks(world, haul, construction, 20 * TICKS_PER_DAY, CLEAR); // 60 days total
    expect(stateOf(world, tent)).toBe('damaged');
  });

  it('condition decays per game day, not per tick: a new house is still sound after two days', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'woodenHouse', 10, 10, 'active');
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    runTicks(world, haul, construction, 2 * TICKS_PER_DAY, CLEAR);
    expect(stateOf(world, house)).toBe('active');
    const perDay = buildingType('woodenHouse').conditionDecayPerDay;
    expect(world.getComponent(house, Building)!.condition).toBeCloseTo(1 - 2 * perDay, 6);
  });

  it('a builder standing at a damaged building does not repair it without a repair order', () => {
    const world = makeWorld();
    const tent = addBuilding(world, 'tent', 10, 10, 'damaged');
    world.getComponent(tent, Building)!.condition = 0.3;
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });

    runTicks(world, new HaulSystem(), new ConstructionSystem(), 2 * TICKS_PER_DAY, CLEAR);
    expect(stateOf(world, tent)).toBe('damaged');
    expect(world.getComponent(tent, Building)!.condition).toBe(0.3);
  });

  it('a repair order waits for its materials: no repair while the site pile is empty', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'woodenHouse', 10, 10, 'damaged');
    const building = world.getComponent(house, Building)!;
    building.condition = 0.3;
    expect(building.orderRepair()).not.toBeNull();
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });

    runTicks(world, new HaulSystem(), new ConstructionSystem(), 2 * TICKS_PER_DAY, CLEAR);
    expect(stateOf(world, house)).toBe('damaged');
    expect(building.condition).toBe(0.3);
  });

  it('a repair order with its materials hauled to the site returns the building to active within a day', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'woodenHouse', 10, 10, 'damaged');
    const building = world.getComponent(house, Building)!;
    building.condition = 0.3;
    const materials = building.orderRepair()!;
    // Repair takes a share of the build materials, scaled by the damage (70% here).
    expect(materials.get('log')).toBeGreaterThan(0);
    expect(materials.get('log')).toBeLessThan(20);
    expect(materials.get('plank')).toBeGreaterThan(0);
    expect(materials.get('plank')).toBeLessThan(10);
    expect(building.orderRepair()).toBeNull(); // one order at a time

    const stacks = Object.fromEntries(materials);
    const stockpile = addStockpile(world, 9, 10, stacks);
    for (const [typeId, qty] of materials) addHaulJob(world, stockpile, house, typeId, qty);
    addVillager(world, 10, 10, { buildingSkill: 0.5, weightLimitKg: 5 }); // builder on site
    addVillager(world, 9, 10, { buildingSkill: 0, weightLimitKg: 40 }); // hauler at the stockpile

    const haul = new HaulSystem();
    const construction = new ConstructionSystem();
    let ticks = 0;
    while (stateOf(world, house) === 'damaged' && ticks < TICKS_PER_DAY) {
      haul.tick(world);
      construction.tick(world, CLEAR);
      ticks++;
    }
    expect(stateOf(world, house)).toBe('active');
    expect(building.condition).toBe(1);
    expect(building.repair).toBeNull();
    // The hauled materials went into the repair, not left on the site pile.
    expect(world.getComponent(house, ItemPile)!.stacks.size).toBe(0);
    expect(world.getComponent(stockpile, Stockpile)!.stacks.size).toBe(0);
  });

  it('a building with a repair order calls for a builder; a damaged one without an order does not', () => {
    const building = new Building({ typeId: 'woodenHouse', state: 'damaged', condition: 0.3 });
    expect(building.wantsBuilder()).toBe(false);
    building.orderRepair();
    expect(building.wantsBuilder()).toBe(true);
    expect(new Building({ typeId: 'woodenHouse', state: 'planned' }).wantsBuilder()).toBe(true);
    expect(new Building({ typeId: 'woodenHouse', state: 'active' }).wantsBuilder()).toBe(false);
  });
});

describe('repair: the job market staffs repair orders', () => {
  it('a damaged building with a stocked repair order gets one builder on its tile; without an order it posts no builder job', () => {
    const world = makeWorld();
    const mill = addBuilding(world, 'mill', 10, 10, 'damaged');
    world.getComponent(mill, Building)!.condition = 0.3;
    const mason = addVillager(world, 30, 30, { buildingSkill: 0.9 });
    const walkable = (): boolean => true;

    const before = assignJobs(world, walkable).get(mason);
    expect(before?.skill).not.toBe('building'); // a damaged mill still mills; no repair job yet

    const materials = world.getComponent(mill, Building)!.orderRepair()!;
    // The order waits for its haulers: a builder there could not work yet.
    expect(assignJobs(world, walkable).get(mason)?.skill).not.toBe('building');

    const pile = world.getComponent(mill, ItemPile)!;
    for (const [typeId, qty] of materials) pile.stacks.set(typeId, { quantity: qty, spoilageTicks: 0 });
    const job = assignJobs(world, walkable).get(mason);
    expect(job).toEqual({ workplace: mill, skill: 'building', tile: [10, 10] });
  });

  it('a site waiting for its materials posts no builder job; a planned or stocked site does', () => {
    const world = makeWorld();
    const site = addBuilding(world, 'woodenHouse', 10, 10, 'cleared');
    const mason = addVillager(world, 30, 30, { buildingSkill: 0.9 });
    const walkable = (): boolean => true;
    expect(assignJobs(world, walkable).get(mason)?.workplace).not.toBe(site);

    world.getComponent(site, Building)!.state = 'materials delivered';
    expect(assignJobs(world, walkable).get(mason)).toEqual({ workplace: site, skill: 'building', tile: [10, 10] });

    world.getComponent(site, Building)!.state = 'planned';
    expect(assignJobs(world, walkable).get(mason)).toEqual({ workplace: site, skill: 'building', tile: [10, 10] });

    // Under construction with the pile used up: nothing left to build with.
    const b = world.getComponent(site, Building)!;
    b.state = 'under construction';
    b.progress = 0.4;
    expect(assignJobs(world, walkable).get(mason)?.workplace).not.toBe(site);
  });
});

describe('repair: wired into the settlement', () => {
  /** A finished house in a fresh seed-42 settlement, built by its own settlers. */
  function settlementWithHouse(): { s: Settlement; world: World; site: number; building: Building } {
    const s = new Settlement(42);
    s.applyProject(buildHouseDecision());
    const world = (s as unknown as { world: World }).world;
    const [site, building] = [...world.query(Building)][0];
    for (let t = 0; t < 4000 && building.state !== 'active'; t++) s.tick();
    expect(building.state).toBe('active');
    return { s, world, site, building };
  }

  it('the board lists a damaged building, a repair order hauls materials, and it is active again within 3 days', () => {
    const { s, world, site, building } = settlementWithHouse();
    building.state = 'damaged';
    building.condition = 0.3;
    const listed = s.getBoardKnowledge().damagedBuildings ?? [];
    expect(listed).toEqual([{ x: 10, y: 10, typeId: 'woodenHouse', condition: 0.3, repairOrdered: false }]);

    const jobsBefore = [...world.query(HaulJob)].length;
    const repair: CouncilDecision = {
      decision: 'Council orders repair of woodenHouse at 10,10',
      type: 'project',
      projectId: 'repair',
      site: { x: 10, y: 10 },
      buildingTypeId: 'woodenHouse',
      budgetSpent: 1,
      reasons: ['damaged'],
    };
    expect(s.applyProject(repair)).toBe(true);
    expect(building.repair).not.toBeNull();
    expect([...world.query(HaulJob)].length).toBeGreaterThan(jobsBefore);
    expect(s.getBoardKnowledge().damagedBuildings![0].repairOrdered).toBe(true);
    expect(s.applyProject(repair)).toBe(false); // already under repair: nothing new posted

    let ticks = 0;
    while (building.state === 'damaged' && ticks < 3 * TICKS_PER_DAY) {
      s.tick();
      ticks++;
    }
    expect(building.state).toBe('active');
    expect(building.condition).toBeGreaterThan(0.99);
    // The repair materials went into the building (the pile may hold float
    // dust left by construction, never a real quantity).
    expect(world.getComponent(site, ItemPile)!.weightKg()).toBeLessThan(1e-6);
    expect(s.getBoardKnowledge().damagedBuildings ?? []).toEqual([]);
  });

  it('a repair order for a tile with no damaged building is refused', () => {
    const { s } = settlementWithHouse();
    expect(
      s.applyProject({
        decision: 'repair',
        type: 'project',
        projectId: 'repair',
        site: { x: 10, y: 10 },
        budgetSpent: 1,
        reasons: ['x'],
      }),
    ).toBe(false);
  });

  it('a storm that damages buildings lowers the condition of every standing building', () => {
    const { s, building } = settlementWithHouse();
    const before = building.condition;
    (s as unknown as { applyDisasterEffects(o: unknown): void }).applyDisasterEffects({
      events: [],
      effects: [{ kind: 'damageBuilding', target: 'building', x: 0, y: 0, amount: 1 }],
    });
    expect(building.condition).toBeCloseTo(before - 0.3, 6);
  });
});
describe('construction: a building under construction requires materials to progress', () => {
  it('does not advance progress or activate when the site pile is empty', () => {
    const world = makeWorld();
    // State placed directly into 'under construction' with an empty site pile:
    // no materials were ever delivered.
    const house = addBuilding(world, 'woodenHouse', 10, 10, 'under construction');
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    for (let i = 0; i < 2000; i++) {
      haul.tick(world);
      construction.tick(world, CLEAR);
    }

    const b = world.getComponent(house, Building)!;
    expect(b.state).toBe('under construction');
    expect(b.progress).toBe(0);
    expect(b.consumed.size).toBe(0);
  });

  it('does not advance progress when the site pile is missing entirely', () => {
    const world = makeWorld();
    const e = world.createEntity();
    world.addComponent(e, Position, { x: 10, y: 10 });
    const b = world.addComponent(e, Building, { typeId: 'woodenHouse' });
    b.state = 'under construction';
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    for (let i = 0; i < 2000; i++) {
      haul.tick(world);
      construction.tick(world, CLEAR);
    }

    const comp = world.getComponent(e, Building)!;
    expect(comp.state).toBe('under construction');
    expect(comp.progress).toBe(0);
  });
});
describe('construction: wired into the settlement tick', () => {
  it('applyProject creates a site and haul jobs; the settlers haul materials and build it to active', () => {
    const s = new Settlement(42);
    expect(s.applyProject(buildHouseDecision())).toBe(true);
    expect(s.getHouses()).toBe(4);

    const world = (s as unknown as { world: World }).world;
    const buildings = [...world.query(Building)];
    expect(buildings.length).toBeGreaterThan(0);
    const [siteEntity, building] = buildings[0];
    expect(building.state).toBe('planned');
    expect(world.getComponent(siteEntity, ItemPile)).toBeDefined();

    // Haul jobs were posted to move materials to the site.
    const jobs = [...world.query(HaulJob)];
    expect(jobs.length).toBeGreaterThan(0);
    for (const [, job] of jobs) {
      expect(job.state).toBe('assigned');
    }

    // The settlement's own villagers haul and build (BRIEF: settlers do the
    // work; nothing teleports). Watch every state the building passes through
    // and capture the pile at delivery and the condition at completion: once
    // active, condition decays every tick, so it must be read at the switch.
    const pile = world.getComponent(siteEntity, ItemPile)!;
    const seen: string[] = [building.state];
    let deliveredAtDelivery = 0;
    let conditionAtActive: number | null = null;
    for (let t = 0; t < 4000 && conditionAtActive === null; t++) {
      s.tick();
      if (building.state === seen[seen.length - 1]) continue;
      seen.push(building.state);
      if (building.state === 'materials delivered') {
        for (const [, stack] of pile.stacks) deliveredAtDelivery += stack.quantity;
      }
      if (building.state === 'active') conditionAtActive = building.condition;
    }

    expect(seen).toEqual(['planned', 'cleared', 'materials delivered', 'under construction', 'active']);
    expect(deliveredAtDelivery).toBeGreaterThan(0);
    expect(conditionAtActive).toBe(1);
    // Materials were consumed by construction, not left on the pile.
    expect(building.consumed.get('log')).toBeCloseTo(20, 6);
    expect(building.consumed.get('plank')).toBeCloseTo(10, 6);
  });
  it('clears delivered haul jobs from the world once the day turns, so finished jobs do not pile up', () => {
    const s = new Settlement(42);
    const world = (s as unknown as { world: World }).world;
    expect(s.applyProject(buildHouseDecision())).toBe(true);
    const posted = [...world.query(HaulJob)].length;
    expect(posted).toBeGreaterThan(0);

    // Run until every posted job has been delivered at least once.
    const everDelivered = new Set<number>();
    let t = 0;
    for (; t < 4000 && everDelivered.size < posted; t++) {
      s.tick();
      for (const [e, job] of world.query(HaulJob)) {
        if (job.state === 'delivered') everDelivered.add(e);
      }
    }
    expect(everDelivered.size).toBe(posted);

    // After the next day change, none of them is still in the world.
    for (let i = 0; i < TICKS_PER_DAY; i++) s.tick();
    for (const e of everDelivered) {
      expect(world.hasComponent(e, HaulJob)).toBe(false);
    }
  });
  it('a council order for a non-housing building (bakery) adds no house; a house order adds one', () => {
    const s = new Settlement(42);
    const before = s.getHouses();
    const bakery: CouncilDecision = {
      ...buildHouseDecision({ x: 14, y: 14 }),
      decision: 'Council orders build-bakery',
      projectId: 'build-bakery',
      buildingTypeId: 'bakery',
    };
    expect(s.applyProject(bakery)).toBe(true);
    expect(s.getHouses()).toBe(before);
    expect(s.applyProject(buildHouseDecision())).toBe(true);
    expect(s.getHouses()).toBe(before + 1);
  });
  it('restocks the town stockpile cumulatively for multiple build-house projects', () => {
    const s = new Settlement(42);
    expect(s.applyProject(buildHouseDecision())).toBe(true);
    expect(s.applyProject(buildHouseDecision())).toBe(true);

    const world = (s as unknown as { world: World }).world;
    const stockpiles = [...world.query(Stockpile)];
    expect(stockpiles.length).toBe(1);
    const [, stockpile] = stockpiles[0];
    // Two woodenHouse projects: 20 logs + 10 planks each, stocked cumulatively.
    expect(stockpile.stacks.get('log')?.quantity ?? 0).toBe(40);
    expect(stockpile.stacks.get('plank')?.quantity ?? 0).toBe(20);
  });
});
