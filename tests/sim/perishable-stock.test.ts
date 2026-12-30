import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

// M5 (docs/devlog/24-final.md bug 1, seed 5 "bread unbounded"): the bakery
// baked toward six months of bread (at least 20 loaves) while bread rots 5-25 %
// a day. Each harvest's flour became bread in a few weeks and rotted, so bread
// sat at zero in 73 % of months and spiked after a population crash, when the
// same few loaves were shared by fewer people. A workshop now stocks no more of
// a good than the town eats before it rots: bread is baked a few days ahead,
// for the mouths there are, and the flour waits in store.

const SEASON_TICKS = TICKS_PER_YEAR / 4;
function run(econ: EconomySystem, days: number, population: number, season: number): void {
  const from = season * SEASON_TICKS;
  for (let t = from; t < from + days * TICKS_PER_DAY; t++) {
    econ.tick(t, season, population, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
  }
}

function bakery(flour: number): EconomySystem {
  const econ = new EconomySystem(
    5,
    new Map([
      ['flour', flour],
      ['firewood', 100_000],
    ]),
  );
  econ.setBuildingCounts(new Map([['bakery', 1]]));
  return econ;
}

const bread = simData.items.find((i) => i.id === 'bread');
if (!bread) throw new Error('no bread in data/sim.json');
/** Days bread keeps: one over its mean daily spoilage. */
const breadKeepsDays = 1 / (bread.spoilagePerDay.reduce((s, v) => s + v, 0) / bread.spoilagePerDay.length);
const breadPerPersonPerDay = simData.economy.foodDemandPerPersonPerMonth.bread / 30;
const recipe = simData.economy.recipes.find((r) => r.outputId === 'bread');
if (!recipe) throw new Error('no bread recipe');

describe('a workshop stocks a perishable only as far ahead as it keeps', () => {
  it('bread is baked a few days ahead, not months of loaves that rot', () => {
    const econ = bakery(1_000);
    run(econ, 30, 30, 0);
    const target = 30 * breadPerPersonPerDay * breadKeepsDays;
    expect(target).toBeLessThan(simData.economy.workshopStock.minUnits / 4);
    // One batch can land on top of the target.
    expect(econ.getStock('bread')).toBeGreaterThan(0);
    expect(econ.getStock('bread')).toBeLessThanOrEqual(target + recipe.outputQuantity);
  });

  it('most of the bread baked is eaten, not left to rot', () => {
    const people = 120;
    const days = 60;
    const econ = bakery(1_000);
    const noFlour = bakery(0);
    run(econ, days, people, 0);
    run(noFlour, days, people, 0);
    // A loaf takes one log of firewood; nothing else tells the two towns' stacks apart.
    const baked = noFlour.getStock('firewood') - econ.getStock('firewood');
    const eaten = people * breadPerPersonPerDay * days;
    expect(baked).toBeGreaterThan(0.9 * eaten);
    expect(baked).toBeLessThan(1.35 * eaten);
  });

  it('the flour waits in store instead of rotting as bread', () => {
    // Spring: flour loses 0.3 % a day, so 60 days alone leave ~835 of 1000 kg.
    // Baking toward 45 loaves while they rot 10 % a day burned ~10 kg of flour
    // a day; baking for 30 mouths a week ahead takes about one.
    const econ = bakery(1_000);
    run(econ, 60, 30, 0);
    expect(econ.getStock('flour')).toBeGreaterThan(600);
  });

  it('the bread kept follows the mouths: twice the town, about twice the bread', () => {
    const small = bakery(1_000);
    const large = bakery(1_000);
    run(small, 20, 30, 0);
    run(large, 20, 60, 0);
    const ratio = large.getStock('bread') / small.getStock('bread');
    expect(ratio).toBeGreaterThan(1.4);
    expect(ratio).toBeLessThan(2.8);
  });

  it('a good that keeps for months is stocked all the months its recipe asks for (flour behind a bakery)', () => {
    const econ = new EconomySystem(11, new Map([['grain', 100_000]]));
    // No firewood: the bakery cannot eat the flour, so the mill's target shows.
    econ.setBuildingCounts(
      new Map([
        ['mill', 1],
        ['bakery', 1],
      ]),
    );
    const people = 60;
    run(econ, 30, people, 0);
    const stockMonths = simData.economy.recipes.find((r) => r.outputId === 'flour')?.stockMonths;
    if (stockMonths === undefined) throw new Error('no stockMonths on the flour recipe');
    const flourTarget = people * simData.economy.foodDemandPerPersonPerMonth.bread * 2 * stockMonths;
    expect(flourTarget).toBeGreaterThan(simData.economy.workshopStock.minUnits);
    expect(econ.getStock('flour')).toBeGreaterThan(flourTarget - 1);
    expect(econ.getStock('flour')).toBeLessThanOrEqual(flourTarget + 1);
  });
});
