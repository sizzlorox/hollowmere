import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { Villager, type Sex } from '../../src/sim/villager.js';
import { LifeStageComponent, PregnancyComponent, LifecycleSystem } from '../../src/sim/lifecycle.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { runSeed } from '../../src/sim/balance.js';
import simData from '../../data/tuning.js';

const { nursingYears, conceptionChancePerDay } = simData.lifecycle;

// M4 (docs/devlog/27, 28): life expectancy fell to 5-11 y in the famine seeds.
// A married woman with a free bed conceived on the very tick she could, so 8
// founders had 12 babies a year (seed 4: 20 -> 32 -> 42 -> 50 people in four
// years), the town outgrew its fields, and the famine that followed killed
// mostly infants. Births are now spaced the way a pre-industrial town's were:
// conception is a daily chance, a nursing mother (living infant) does not
// conceive, and nobody conceives in a famine.

function spawn(world: World, sex: Sex, ageYears: number, home: number | null, mother: number | null = null): number {
  const id = world.createEntity();
  world.addComponent(id, Villager, {
    name: `${sex}-${id}`,
    sex,
    ageYears,
    mother,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: {},
    weightLimitKg: 15,
    home,
    workplace: null,
  });
  world.addComponent(id, LifeStageComponent, { stage: ageYears < 2 ? 'infant' : 'adult' });
  return id;
}

function house(world: World): number {
  const h = world.createEntity();
  world.addComponent(h, Building, { typeId: 'woodenHouse', state: 'active' });
  return h;
}

/** A married, housed couple in their own house; returns the wife. */
function couple(world: World): number {
  const h = house(world);
  const wife = spawn(world, 'female', 25, h);
  const husband = spawn(world, 'male', 27, h);
  world.getComponent(wife, Villager)!.spouse = husband;
  world.getComponent(husband, Villager)!.spouse = wife;
  return wife;
}

const housing = (famine: boolean) => ({ totalHouses: 100, houseCapacity: 4, population: 0, famine });

/** First tick on which `wife` is pregnant, or null within `maxTicks`. */
function ticksToConception(
  world: World,
  system: LifecycleSystem,
  wife: number,
  maxTicks: number,
  famine = false,
): number | null {
  for (let t = 0; t < maxTicks; t++) {
    system.tick(world, t, housing(famine));
    if (world.hasComponent(wife, PregnancyComponent)) return t;
  }
  return null;
}

describe('fertility: births are spaced, not one per free bed', () => {
  it('conception is a daily chance, not certain on the first tick a bed is free', () => {
    const world = new World();
    const system = new LifecycleSystem(11);
    const wives = Array.from({ length: 30 }, () => couple(world));
    const conceivedDay = new Map<number, number>();
    for (let t = 0; t < 3 * TICKS_PER_YEAR && conceivedDay.size < wives.length; t++) {
      system.tick(world, t, housing(false));
      for (const w of wives) {
        if (!conceivedDay.has(w) && world.hasComponent(w, PregnancyComponent))
          conceivedDay.set(w, Math.floor(t / TICKS_PER_DAY));
      }
    }
    const days = [...conceivedDay.values()];
    expect(days.length).toBe(wives.length);
    const meanDays = days.reduce((a, b) => a + b, 0) / days.length;
    // A daily chance p waits 1/p days on average (weeks, not one tick).
    const expected = 1 / conceptionChancePerDay;
    expect(meanDays).toBeGreaterThan(expected / 2);
    expect(meanDays).toBeLessThan(expected * 2);
  });

  it('a mother nursing a living infant does not conceive until the infant is weaned', () => {
    const world = new World();
    const system = new LifecycleSystem(3);
    const wife = couple(world);
    const home = world.getComponent(wife, Villager)!.home;
    const baby = spawn(world, 'male', nursingYears - 0.5, home, wife);
    world.getComponent(wife, Villager)!.children.push(baby);
    // The baby is still nursing for the whole window.
    expect(ticksToConception(world, system, wife, Math.floor(0.45 * TICKS_PER_YEAR))).toBeNull();
    // Weaned: she conceives within a few years.
    expect(ticksToConception(world, system, wife, 3 * TICKS_PER_YEAR)).not.toBeNull();
  });

  it('a mother whose infant died may conceive again', () => {
    const world = new World();
    const system = new LifecycleSystem(3);
    const wife = couple(world);
    const home = world.getComponent(wife, Villager)!.home;
    const baby = spawn(world, 'male', 0.2, home, wife);
    world.getComponent(wife, Villager)!.children.push(baby);
    world.getComponent(baby, Villager)!.dead = true;
    expect(ticksToConception(world, system, wife, Math.floor(1.5 * TICKS_PER_YEAR))).not.toBeNull();
  });

  it('nobody conceives during a famine; the same couple conceives once it ends', () => {
    const world = new World();
    const system = new LifecycleSystem(5);
    const wife = couple(world);
    expect(ticksToConception(world, system, wife, TICKS_PER_YEAR, true)).toBeNull();
    expect(ticksToConception(world, system, wife, 3 * TICKS_PER_YEAR, false)).not.toBeNull();
  });
});

describe('widowhood: the bereaved may marry again', () => {
  it('a widow and a widower remarry each other', () => {
    // Seed 3 (balance 8 x 25): a widow of 28 and a widower of 35 shared a
    // town for ten years with no child, because a dead spouse's id stayed in
    // `spouse` and courtship only looked at the never-married.
    const world = new World();
    const system = new LifecycleSystem(9);
    const h1 = house(world);
    const h2 = house(world);
    const widow = spawn(world, 'female', 28, h1);
    const lateHusband = spawn(world, 'male', 30, h1);
    const widower = spawn(world, 'male', 35, h2);
    const lateWife = spawn(world, 'female', 33, h2);
    world.getComponent(widow, Villager)!.spouse = lateHusband;
    world.getComponent(lateHusband, Villager)!.spouse = widow;
    world.getComponent(widower, Villager)!.spouse = lateWife;
    world.getComponent(lateWife, Villager)!.spouse = widower;
    system.killVillager(world, lateHusband, 'disease', 0);
    system.killVillager(world, lateWife, 'disease', 0);
    for (let t = 1; t < TICKS_PER_YEAR && world.getComponent(widow, Villager)!.spouse !== widower; t++) {
      system.tick(world, t, housing(false));
    }
    expect(world.getComponent(widow, Villager)!.spouse).toBe(widower);
    expect(world.getComponent(widower, Villager)!.spouse).toBe(widow);
  });

  it('is free to on the day of the death, though nobody came or went', () => {
    const world = new World();
    const system = new LifecycleSystem(9);
    const widow = couple(world);
    const husband = world.getComponent(widow, Villager)!.spouse!;
    const suitor = spawn(world, 'male', 26, null);
    let t = 1;
    for (; t < 10; t++) system.tick(world, t, housing(false));
    // As the needs system leaves the dead: nothing but the flag.
    world.getComponent(husband, Villager)!.dead = true;
    for (; t < TICKS_PER_DAY; t++) system.tick(world, t, housing(false));
    expect(world.getComponent(widow, Villager)!.spouse).toBe(suitor);
  });
});

describe('courtship hears of a suitor', () => {
  const { marriageMinAgeYears } = simData.lifecycle;

  it('who comes to town, on the day they come, as another dies', () => {
    const world = new World();
    const system = new LifecycleSystem(9);
    const woman = spawn(world, 'female', 25, null);
    const elder = spawn(world, 'male', 60, null);
    let t = 1;
    for (; t < 10; t++) system.tick(world, t, housing(false));
    world.getComponent(elder, Villager)!.dead = true;
    const newcomer = spawn(world, 'male', 26, null);
    for (; t < TICKS_PER_DAY; t++) system.tick(world, t, housing(false));
    expect(world.getComponent(woman, Villager)!.spouse).toBe(newcomer);
  });

  it('who comes of age, though nobody came, went or died', () => {
    const world = new World();
    const system = new LifecycleSystem(9);
    const woman = spawn(world, 'female', marriageMinAgeYears + 1, null);
    const youth = spawn(world, 'male', marriageMinAgeYears - 0.01, null);
    let t = 1;
    for (; world.getComponent(youth, Villager)!.ageYears < marriageMinAgeYears; t++) {
      expect(world.getComponent(woman, Villager)!.spouse).toBeNull();
      system.tick(world, t, housing(false));
    }
    expect(t).toBeGreaterThan(TICKS_PER_DAY); // a birthday some days on, not the first day's
    for (const end = t + TICKS_PER_DAY; t < end; t++) system.tick(world, t, housing(false));
    expect(world.getComponent(woman, Villager)!.spouse).toBe(youth);
  });
});

describe('fertility in the settlement: no founding baby boom', () => {
  it('8 founders (4 couples) bear at most three children each in the first two years', () => {
    // Before: seed 4 had 24 births in its first two years. runSeed is the balance
    // run itself: its council builds houses, so free beds do not cap the births.
    const births = runSeed(4, 2).records.reduce((a, r) => a + r.births, 0);
    expect(births).toBeGreaterThan(0);
    // Gestation (9 months), 1.5 years nursing and the daily chance space a
    // mother's births 2-3 years apart: about one each in two years.
    expect(births).toBeLessThanOrEqual(12);
  }, 120_000);
});
