import { describe, it, expect } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { fieldsWanted } from '../../src/sim/economy.js';
import { HARVEST_DAY_OF_YEAR, Settlement } from '../../src/sim/settlement.js';
import { placeBuilding } from '../../src/sim/town-projects.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';
import { withFoodPool } from '../food-pool.js';

// M5 (docs/devlog/24-final.md bug 1): after a famine the council orders fields
// for the hungry town and never takes them back. Seed 3 ended with 26 fields
// for 114 people (2.5x what they eat), and food per head doubled every decade:
// 23,112 kg, "unbounded". Farmers now bring in only what the store wants: enough
// to fill it to N days of the town's eating, never less than a year's eating
// times the council's field margin. The rest is left in the field.

const base = {
  population: 100,
  foodPerPersonPerDay: 0.1, // 10 kg a day for the town
  kgPerField: 400,
  targetDays: 1000, // store target 10,000 kg
  yearMargin: 1.5, // floor: 100 * 0.1 * 360 days * 1.5 = 5400 kg = 13.5 fields
};

describe('fieldsWanted: farmers bring in what the store wants', () => {
  it('an empty store takes every field it needs to reach the target', () => {
    // 10,000 kg to fill = 25 fields; the town has 40.
    expect(fieldsWanted({ ...base, fields: 40, storeKg: 0 })).toBeCloseTo(25, 9);
  });

  it('never more fields than the town has', () => {
    expect(fieldsWanted({ ...base, fields: 12, storeKg: 0 })).toBe(12);
  });

  it('a full store still brings in a year of eating plus the margin, not the whole crop', () => {
    const floor = (100 * 0.1 * 360 * 1.5) / 400;
    expect(fieldsWanted({ ...base, fields: 40, storeKg: 50_000 })).toBeCloseTo(floor, 9);
    // More fields change nothing once the store is full.
    expect(fieldsWanted({ ...base, fields: 400, storeKg: 50_000 })).toBeCloseTo(floor, 9);
  });

  it('a store near the target fills the gap when that is more than the floor', () => {
    // 2,000 kg short = 5 fields, below the 13.5-field floor: the floor wins.
    expect(fieldsWanted({ ...base, fields: 40, storeKg: 8_000 })).toBeCloseTo(13.5, 9);
    // 8,000 kg short = 20 fields, above the floor: the gap wins.
    expect(fieldsWanted({ ...base, fields: 40, storeKg: 2_000 })).toBeCloseTo(20, 9);
  });

  it('a failed crop (no kg per field) leaves every field worked', () => {
    expect(fieldsWanted({ ...base, fields: 7, storeKg: 50_000, kgPerField: 0 })).toBe(7);
  });

  it('no fields, no people or nonsense input bring in nothing extra', () => {
    expect(fieldsWanted({ ...base, fields: 0, storeKg: 0 })).toBe(0);
    expect(fieldsWanted({ ...base, fields: -3, storeKg: 0 })).toBe(0);
    expect(fieldsWanted({ ...base, fields: 10, storeKg: 50_000, population: 0 })).toBe(0);
    expect(fieldsWanted({ ...base, fields: 10, storeKg: Number.NaN })).toBe(10);
  });
});

describe('settlement harvest stops at what the store wants', () => {
  it('a town of 20 with years of food in store and 20 fields brings in about a year of eating plus the margin', () => {
    const s = new Settlement(7, undefined, { settlers: 20 });
    // 20,000 kg is 10,000 days for 20 people: far past any sane store target.
    s.setState(withFoodPool({ ...s.getState(), farms: 20 }, 20_000));
    // Room for all that food and the harvest besides: seven storehouses.
    for (let i = 0; i < 7; i++) placeBuilding(s, 'storehouse', { x: s.camp.x + 4 + 3 * i, y: s.camp.y + 6 });
    for (const [, building] of s.world.query(Building)) building.state = 'active';
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      const before = s.getFood();
      s.tick();
      if (s.clock.dayOfYear !== HARVEST_DAY_OF_YEAR) continue; // haulers setting loads down in the stores
      const gain = s.getFood() - before;
      if (gain <= 0) continue;
      const t = simData.settlement;
      const yearPlusMargin = s.getPopulation() * t.foodPerPersonPerDay * 360 * simData.council.foodFieldMargin;
      // The weather moves a field's yield by about +-10 % (Disasters.harvest).
      expect(gain).toBeGreaterThan(0.8 * yearPlusMargin);
      expect(gain).toBeLessThan(1.25 * yearPlusMargin);
      // Before: every field the hands could work, 20 * 400 kg.
      expect(gain).toBeLessThan(0.5 * 20 * t.farmYieldPerYear);
      return;
    }
    throw new Error('no harvest in the first year');
  });
});
