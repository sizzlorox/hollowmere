/**
 * docs/devlog/41-balance-50x50.md bug 1 (M5 "grain unbounded", seed 43): the
 * economy's grain fields were brought in whole every harvest, whatever the
 * store held. Fields the council sowed for a town of 110 kept filling the
 * granary after a crash left 56 people: 2400 kg of grain and rising. Seed 45
 * held 5000 kg of grain for 14 people from 43 fields.
 *
 * Like the food farms (fieldsWanted), the farmers bring in the grain the town
 * will draw before the next harvest (the mill and winter fodder, and a tenth
 * over: `agriculture.grainMargin`) and leave the rest standing. A hungry store still
 * takes the whole crop.
 */
import { describe, it, expect } from 'vitest';
import { harvestWeather } from '../../src/sim/disasters.js';
import { EconomySystem, fieldSown, FULL_TABLE, type TownTable } from '../../src/sim/economy.js';
import { Settlement } from '../../src/sim/settlement.js';
import { townTable } from '../../src/sim/systems/food.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/sim.json';

const DAYS_PER_YEAR = TICKS_PER_YEAR / TICKS_PER_DAY;
const SEASON_DAYS = DAYS_PER_YEAR / 4;
const FIELDS = 30;

/** An economy with a mill and bakery and `FIELDS` ripe grain fields, `grainKg` in store. */
function town(grainKg: number): EconomySystem {
  const econ = new EconomySystem(3, new Map([['grain', grainKg]]));
  econ.addBuilding('mill');
  econ.addBuilding('bakery');
  for (let i = 0; i < FIELDS; i++) econ.addField('grain');
  const fields = econ.getFields().map((f) => ({ ...f, growth: 0.999, fertility: 1, plantedDay: 0 }));
  econ.setState({ ...econ.getState(), fields });
  return econ;
}

/** The first day of autumn: every ripe field is cut. Returns grain brought in. */
function harvest(econ: EconomySystem, population: number, table: TownTable = FULL_TABLE): number {
  const before = econ.getStock('grain');
  econ.tick(2 * SEASON_DAYS * TICKS_PER_DAY, 2, population, true, undefined, table);
  return econ.getStock('grain') - before;
}

/** Grain the town draws in a year: the mill's share of its bread. */
function yearDrawKg(econ: EconomySystem, population: number): number {
  return (econ.getConsumptionPerMonth(population, false).get('grain') ?? 0) * 12;
}

/** People enough to want all `FIELDS` cut. */
const HUNGRY = 300;

describe('grain in a failed year', () => {
  it('the fields bring in the share of a crop the season left standing', () => {
    const normal = harvest(town(0), HUNGRY);
    expect(harvest(town(0), HUNGRY, { ...FULL_TABLE, cropShare: () => 0.25 })).toBeCloseTo(normal / 4, -1);
  });

  it('a town cuts what the weather of its year gives, less what storms and blight took', () => {
    const s = new Settlement(45);
    const at = (year: number): number => {
      const tickCount = year * TICKS_PER_YEAR + 2 * SEASON_DAYS * TICKS_PER_DAY;
      s.setState({ ...s.getState(), tickCount, year, month: 6, dayOfMonth: 0, season: 2 });
      return townTable(s.buildContext()).cropShare();
    };
    expect(harvestWeather(45, 9).failed).toBe(true);
    expect(at(8)).toBeCloseTo(harvestWeather(45, 8).factor, 9);
    expect(at(9)).toBeCloseTo(harvestWeather(45, 9).factor, 9);
    s.disasters.setState({ ...s.disasters.getState(), standingCrop: 0.5 });
    expect(townTable(s.buildContext()).cropShare()).toBeCloseTo(harvestWeather(45, 9).factor / 2, 9);
  });
});

describe('grain takes hands to cut, whoever it is for', () => {
  it('the mill and the herd get no more fields than there are hands for', () => {
    const normal = harvest(town(0), HUNGRY);
    const few = harvest(town(0), HUNGRY, { ...FULL_TABLE, fieldsCut: () => 2.5 });
    expect(few).toBeCloseTo((normal * 2.5) / FIELDS, 0);
    expect(harvest(town(0), HUNGRY, { ...FULL_TABLE, fieldsCut: () => 0 })).toBe(0);
  });

  it('a famine leaves a town hands for fewer fields', () => {
    const cut = (settlers: number, starvedSinceHarvest: boolean): number => {
      const s = new Settlement(7, undefined, { settlers });
      for (let i = 0; i < FIELDS; i++) s.economy.addField('grain');
      s.setState({ ...s.getState(), starvedSinceHarvest });
      return townTable(s.buildContext()).fieldsCut();
    };
    expect(cut(40, false)).toBeGreaterThan(2 * cut(10, false));
    expect(cut(40, true)).toBeLessThan(cut(40, false) / 2);
    expect(cut(1, true)).toBe(0);
  });
});

describe('economy: grain fields bring in what the town will use', () => {
  it('a hungry store takes the whole crop', () => {
    const econ = town(0);
    const population = HUNGRY;
    expect(yearDrawKg(econ, population)).toBeGreaterThan(FIELDS * simData.agriculture.fieldYieldKg);
    // The day's spoilage takes a little of it at once.
    expect(harvest(econ, population)).toBeGreaterThan(0.99 * FIELDS * simData.agriculture.fieldYieldKg);
  });

  it('a small town brings in about a year of its grain and leaves the rest', () => {
    const econ = town(0);
    const population = 20;
    const want = yearDrawKg(econ, population);
    expect(want).toBeLessThan((FIELDS * simData.agriculture.fieldYieldKg) / 2);
    const brought = harvest(econ, population);
    expect(brought).toBeGreaterThan(0.99 * want);
    // Half as much again was cut, so the store climbed for decades toward a
    // mark the fields could not reach (docs/devlog/77-towns-die-again.md).
    expect(brought).toBeLessThan(1.2 * want);
  });

  it('a granary still full from before a crash takes nothing in', () => {
    const econ = town(3000);
    expect(harvest(econ, 15)).toBeLessThan(1);
  });

  it('fields left standing are still cut and lie bare until the next sowing', () => {
    const econ = town(3000);
    harvest(econ, 15);
    for (const f of econ.getFields()) {
      expect(fieldSown(f)).toBe(false);
      expect(f.growth).toBe(0);
    }
  });

  it('winter fodder for the herd counts toward the grain wanted', () => {
    const without = town(0);
    const withHerd = town(0);
    withHerd.addPasture();
    withHerd.addAnimals('cattle', 20);
    const population = 20;
    expect(harvest(withHerd, population)).toBeGreaterThan(harvest(without, population) + 50);
  });
});
