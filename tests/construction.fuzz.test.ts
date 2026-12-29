/**
 * Fuzz: edge cases and invalid input for buildings and construction.
 *
 * Drives `HaulSystem` + `ConstructionSystem` over many ticks with randomized
 * weather (all four seasons, cold snaps, heat waves, heavy rain), randomized
 * stockpile contents and haul quantities (shortages, exact, surplus, zero), and
 * randomized builder skills. Only inputs the climate sim or a save file can
 * produce are used (season 0..3, finite temperature, precipitation >= 0); a
 * final case additionally feeds garbage weather to prove the system never
 * throws on invalid input.
 *
 * Invariants that must hold for every tick, every run:
 *  - no throw from either system
 *  - build progress stays in 0..1
 *  - condition stays in 0..1
 *  - state is always a valid building state
 *  - site pile quantities never go negative
 *  - materials consumed never exceed the requirement
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { ItemPile, HaulJob, Hauling, HaulSystem } from '../src/sim/haul.js';
import { Building, buildingType, type BuildingState } from '../src/sim/building.js';
import { Movement, Villager, type SkillSet } from '../src/sim/villager.js';
import { Stockpile } from '../src/sim/storage.js';
import { ConstructionSystem, type Weather } from '../src/sim/construction.js';

/** Deterministic xorshift32 so every fuzz run is repeatable. */
let fuzzSeed = 0xc0ffee5a;
function resetFuzz(seed: number): void {
  fuzzSeed = seed | 0;
}
function nextU32(): number {
  fuzzSeed ^= fuzzSeed << 13;
  fuzzSeed ^= fuzzSeed >>> 17;
  fuzzSeed ^= fuzzSeed << 5;
  return (fuzzSeed | 0) >>> 0;
}
function randInt(min: number, max?: number): number {
  if (max === undefined) {
    max = min;
    min = 0;
  }
  return Math.floor((nextU32() / 4294967296) * (max - min)) + min;
}
function randFloat(min: number, max: number): number {
  return min + (nextU32() / 4294967296) * (max - min);
}

const STATES: BuildingState[] = [
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
  'active',
  'damaged',
  'abandoned',
  'ruin',
];

function assertBuildingInvariants(world: World, building: number): void {
  const comp = world.getComponent(building, Building)!;
  expect(comp.progress).toBeGreaterThanOrEqual(0);
  expect(comp.progress).toBeLessThanOrEqual(1);
  expect(comp.condition).toBeGreaterThanOrEqual(0);
  expect(comp.condition).toBeLessThanOrEqual(1);
  expect(STATES).toContain(comp.state);
  const pile = world.getComponent(building, ItemPile);
  if (pile) {
    for (const [, stack] of pile.stacks) {
      expect(stack.quantity).toBeGreaterThanOrEqual(0);
    }
  }
  const type = buildingType(comp.typeId);
  for (const [typeId, requiredQty] of type.materials) {
    const consumed = comp.consumed.get(typeId) ?? 0;
    expect(consumed).toBeGreaterThanOrEqual(0);
    expect(consumed).toBeLessThanOrEqual(requiredQty);
  }
}

function assertNoVillagerCorruption(world: World): void {
  for (const [, villager] of world.query(Villager)) {
    for (const item of villager.inventory) {
      expect(item.quantity).toBeGreaterThanOrEqual(0);
      expect(item.weightKg).toBeGreaterThanOrEqual(0);
    }
  }
}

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
  world.addComponent(e, Movement);
  return e;
}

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

function addHaulJob(world: World, source: number, dest: number, typeId: string, quantity: number): number {
  const e = world.createEntity();
  world.addComponent(e, HaulJob, { sourceEntity: source, destEntity: dest, typeId, quantity });
  return e;
}

function randomWeather(): Weather {
  const season = randInt(4);
  // Seasonal extremes the climate sim can produce (cold snap to heat wave).
  const tempMin = [-25, 0, -5, -30];
  const tempMax = [30, 42, 30, 10];
  return {
    season,
    temperature: randFloat(tempMin[season], tempMax[season]),
    precipitation: randInt(0, 20), // 0 dry, up to 20 mm = heavy rain
  };
}

describe('construction fuzz: no crash and valid state under randomized input', () => {
  it('keeps every building in a sane state across thousands of randomized ticks', () => {
    const seed = 0x1b6f;
    resetFuzz(seed);

    for (let run = 0; run < 8; run++) {
      const world = makeWorld();
      const house = addBuilding(world, 'woodenHouse', 10, 10);
      const stockpile = addStockpile(world, 9, 10, {
        log: randInt(0, 30),
        plank: randInt(0, 30),
      });
      // Haul jobs: sometimes short, sometimes exact, sometimes surplus, sometimes zero.
      addHaulJob(world, stockpile, house, 'log', randInt(0, 40));
      addHaulJob(world, stockpile, house, 'plank', randInt(0, 40));
      addHaulJob(world, stockpile, house, 'log', randInt(0, 40));
      // Builder at the site, skill randomized (0 = incapable).
      addVillager(world, 10, 10, {
        buildingSkill: randFloat(0, 1),
        weightLimitKg: 5,
      });
      // Hauler starts at the stockpile.
      addVillager(world, 9, 10, {
        buildingSkill: 0,
        weightLimitKg: randInt(5, 80),
      });

      const haul = new HaulSystem();
      const construction = new ConstructionSystem();

      for (let tick = 0; tick < 3000; tick++) {
        const weather = randomWeather();
        expect(() => haul.tick(world)).not.toThrow();
        expect(() => construction.tick(world, weather)).not.toThrow();
        assertBuildingInvariants(world, house);
        assertNoVillagerCorruption(world);
      }
    }
  });
});

describe('construction fuzz: liveness with guaranteed resources', () => {
  it('reaches active when materials, builder and clear weather are all present', () => {
    const seed = 0xa517;
    resetFuzz(seed);

    for (let run = 0; run < 6; run++) {
      const world = makeWorld();
      const house = addBuilding(world, 'woodenHouse', 10, 10);
      const stockpile = addStockpile(world, 9, 10, { log: 20, plank: 10 });
      addHaulJob(world, stockpile, house, 'log', 20);
      addHaulJob(world, stockpile, house, 'plank', 10);
      addVillager(world, 10, 10, { buildingSkill: randFloat(0.25, 1), weightLimitKg: 5 });
      addVillager(world, 9, 10, { buildingSkill: 0, weightLimitKg: 40 });

      const haul = new HaulSystem();
      const construction = new ConstructionSystem();

      let active = false;
      for (let tick = 0; tick < 5000; tick++) {
        haul.tick(world);
        construction.tick(world, { season: 1, temperature: 18, precipitation: 0 });
        if (world.getComponent(house, Building)!.state === 'active') {
          active = true;
          break;
        }
      }
      expect(active).toBe(true);
      const comp = world.getComponent(house, Building)!;
      expect(comp.condition).toBe(1);
    }
  });
});

describe('construction fuzz: extreme-but-valid weather never throws', () => {
  const EXTREME_WEATHER: Weather[] = [
    { season: 3, temperature: -100, precipitation: 0 }, // deep cold snap
    { season: 1, temperature: 100, precipitation: 0 }, // extreme heat wave
    { season: 1, temperature: 18, precipitation: 100 }, // torrential rain
    { season: 0, temperature: -40, precipitation: 50 }, // cold + heavy precip
  ];

  it('keeps running and preserves range invariants', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'tent', 10, 10, 'active');
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    for (const weather of EXTREME_WEATHER) {
      expect(
        Number.isFinite(weather.season) &&
          Number.isFinite(weather.temperature) &&
          Number.isFinite(weather.precipitation) &&
          weather.precipitation >= 0,
      ).toBe(true); // extreme but structurally valid
      expect(() => haul.tick(world)).not.toThrow();
      expect(() => construction.tick(world, weather)).not.toThrow();
      assertBuildingInvariants(world, house);
    }
  });
});

describe('construction fuzz: garbage (invalid) weather never throws', () => {
  const GARBAGE_WEATHER: Weather[] = [
    { season: -1, temperature: 0, precipitation: 0 }, // season out of range
    { season: 4, temperature: 0, precipitation: 0 }, // season out of range
    { season: 99, temperature: 99, precipitation: 99 }, // nonsense
    { season: 1, temperature: 18, precipitation: -5 }, // negative precip (invalid)
    { season: 1, temperature: NaN, precipitation: 0 }, // NaN temp
    { season: 1, temperature: 18, precipitation: NaN }, // NaN precip
    { season: NaN, temperature: 18, precipitation: 0 }, // NaN season
  ];

  it('keeps running and preserves range invariants', () => {
    const world = makeWorld();
    const house = addBuilding(world, 'tent', 10, 10, 'active');
    addVillager(world, 10, 10, { buildingSkill: 1, weightLimitKg: 5 });
    const haul = new HaulSystem();
    const construction = new ConstructionSystem();

    for (const weather of GARBAGE_WEATHER) {
      expect(
        !Number.isFinite(weather.season) ||
          weather.season < 0 ||
          weather.season > 3 ||
          !Number.isFinite(weather.temperature) ||
          !Number.isFinite(weather.precipitation) ||
          weather.precipitation < 0,
      ).toBe(true); // genuinely invalid input
      expect(() => haul.tick(world)).not.toThrow();
      expect(() => construction.tick(world, weather)).not.toThrow();
      assertBuildingInvariants(world, house);
    }
  });
});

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
