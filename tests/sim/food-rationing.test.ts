/**
 * A town short of food rations its store to the next harvest instead of eating
 * full meals until the granary is bare and then nothing at all.
 *
 * Seeds 3, 6 and 11 (balance 12 x 40, docs/devlog/32): a store of 200 days at
 * the harvest, then a failed harvest, and the town ate full rations for 200
 * days and nothing for the rest. Every unfed person-day killed 1/80th of a
 * villager, so 60-90 % of the town starved, most of them children, and life
 * expectancy fell to 10-13 y. People live through months on half rations
 * (the 1944 Minnesota experiment: about 55 % for 6 months, no deaths); a town
 * that stretches its grain loses few. An empty store still kills as before.
 */
import { describe, it, expect } from 'vitest';
import { EconomySystem } from '../../src/sim/economy.js';
import { Genealogy } from '../../src/sim/genealogy.js';
import { rationShare, starvingPersonDays } from '../../src/sim/needs.js';
import { FoodSystem, HARVEST_DAY_OF_YEAR } from '../../src/sim/settlement.js';
import { stateWithPool } from '../food-pool.js';

interface Town {
  population: number;
  food: number;
  starved: number;
}

/** Run FoodSystem for `days` days from `startDay` (day of year), no income. */
function runDays(town: Town, startDay: number, days: number): Town {
  const genealogy = new Genealogy(5);
  genealogy.init(town.population);
  let rolls = 0;
  const economy = new EconomySystem(1, new Map([['food', town.food]]));
  const state = stateWithPool(economy, {
    population: town.population,
    deathsThisYear: 0,
    deathsByCause: { starvation: 0 },
  });
  for (let d = 0; d < days; d++) {
    const ctx = {
      clock: { dayOfYear: (startDay + d) % 360 },
      // A fixed sequence, so both runs see the same luck.
      rng: { nextFloat: () => ((rolls++ * 0.618034) % 1) },
      tuning: { foodPerPersonPerDay: 0.1, starvationGraceDays: 80, rationSafeShare: 0.5 },
      state,
      economy,
      genealogy,
      markGenealogyDeath: () => {},
    } as never;
    new FoodSystem().onDay(ctx);
  }
  return { population: state.population, food: state.food, starved: state.deathsByCause.starvation };
}

describe('food rationing: a thin store is stretched to the harvest', () => {
  it('rations to what the store can give each day until the harvest', () => {
    // 100 people need 10 kg a day; 90 days to harvest need 900 kg.
    expect(rationShare(900, 10, 90)).toBe(1);
    expect(rationShare(2000, 10, 90)).toBe(1);
    expect(rationShare(450, 10, 90)).toBeCloseTo(0.5);
    expect(rationShare(0, 10, 90)).toBe(0);
    // Nobody starves at or above the safe share; an empty store starves everyone.
    expect(starvingPersonDays(100, 0.6, 0.5)).toBe(0);
    expect(starvingPersonDays(100, 0.25, 0.5)).toBeCloseTo(50);
    expect(starvingPersonDays(100, 0, 0.5)).toBe(100);
  });

  it('a town with two-thirds of the food it needs before the harvest loses nobody', () => {
    // 90 days before the harvest, 100 people, 600 kg: 60 days of full meals.
    // Eating full meals then nothing for 30 days starved about 37 people.
    const town = runDays({ population: 100, food: 600, starved: 0 }, HARVEST_DAY_OF_YEAR - 90, 90);
    expect(town.starved).toBe(0);
    expect(town.population).toBe(100);
    // The store is eaten, not hoarded.
    expect(town.food).toBeLessThan(10);
  });

  it('a town with an empty store still starves: a famine kills as it did', () => {
    const town = runDays({ population: 100, food: 0, starved: 0 }, HARVEST_DAY_OF_YEAR - 90, 30);
    // 30 days x 100 unfed / 80 days' survival = 37.5 expected.
    expect(town.starved).toBeGreaterThanOrEqual(30);
    expect(town.starved).toBeLessThanOrEqual(42);
  });

  it('a town with a full store eats full meals', () => {
    const town = runDays({ population: 100, food: 5000, starved: 0 }, HARVEST_DAY_OF_YEAR - 90, 30);
    expect(town.food).toBeCloseTo(5000 - 30 * 10);
    expect(town.starved).toBe(0);
  });
});
