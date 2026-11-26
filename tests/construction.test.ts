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
import { Villager, type SkillSet } from '../src/sim/villager.js';
import { Stockpile } from '../src/sim/storage.js';
import { Settlement } from '../src/sim/settlement.js';
import {
  ConstructionSystem,
  type BuildingState,
  type Weather,
} from '../src/sim/construction.js';
import type { CouncilDecision } from '../src/sim/council.js';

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
    workplace: null,
  });
  world.addComponent(e, Hauling);
  return e;
}

/** A storage building with item stacks, used as a haul source. */
function addStockpile(
  world: World,
  x: number,
  y: number,
  stacks: Record<string, number>,
): number {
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
function addHaulJob(
  world: World,
  source: number,
  dest: number,
  typeId: string,
  quantity: number,
): number {
  const e = world.createEntity();
  world.addComponent(e, HaulJob, { sourceEntity: source, destEntity: dest, typeId, quantity });
  return e;
}

/** A construction site: Position + ItemPile (materials pile) + Building. */
function addBuilding(
  world: World,
  typeId: string,
  x: number,
  y: number,
  state: BuildingState = 'planned',
): number {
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

describe('construction: condition decays and is repaired', () => {
  it('an unrepaired active building decays until damaged', () => {
    const world = makeWorld();
    const tent = addBuilding(world, 'tent', 10, 10, 'active');
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    runTicks(world, haul, construction, 100, CLEAR);
    expect(stateOf(world, tent)).toBe('active');
    expect(world.getComponent(tent, Building)!.condition).toBeLessThan(1);

    runTicks(world, haul, construction, 900, CLEAR); // 1000 ticks total
    expect(stateOf(world, tent)).toBe('damaged');
  });

  it('a builder at the site repairs a damaged building back to active', () => {
    const world = makeWorld();
    const tent = addBuilding(world, 'tent', 10, 10, 'damaged');
    world.getComponent(tent, Building)!.condition = 0.5;
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    runTicks(world, haul, construction, 200, CLEAR);
    expect(stateOf(world, tent)).toBe('active');
    expect(world.getComponent(tent, Building)!.condition).toBeGreaterThanOrEqual(0.9);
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
  it('applyProject creates a site and haul jobs; a skilled builder brings the building to active', () => {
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

    // Tick the settlement: haul delivers materials to the site pile.
    for (let t = 0; t < 2000; t++) s.tick();

    const pile = world.getComponent(siteEntity, ItemPile)!;
    let delivered = 0;
    for (const [, stack] of pile.stacks) {
      delivered += stack.quantity;
    }
    expect(delivered).toBeGreaterThan(0);

    // A skilled builder at the site clears and builds the house to active.
    const pos = world.getComponent(siteEntity, Position)!;
    const builder = world.createEntity();
    world.addComponent(builder, Position, { x: pos.x, y: pos.y });
    world.addComponent(builder, Villager, {
      name: 'Builder',
      sex: 'female',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 1, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 40,
      home: null,
      workplace: null,
    });
    world.addComponent(builder, Hauling);

    const haul = new HaulSystem();
    const construction = new ConstructionSystem();
    let active = false;
    for (let t = 0; t < 4000; t++) {
      haul.tick(world);
      construction.tick(world, CLEAR);
      if (building.state === 'active') {
        active = true;
        break;
      }
    }
    expect(active).toBe(true);
    expect(building.state).toBe('active');
    expect(building.condition).toBe(1);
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
