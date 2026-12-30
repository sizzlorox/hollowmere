/**
 * docs/devlog/63-seed-45-famine.md: five harvests in a row fail at seed 45, and
 * the town starved while its farmers ploughed grain back in, its mill turned
 * four kilograms of grain into one loaf eaten on top of the ration, its
 * malthouse malted the rest and its council planned for normal harvests.
 * tests/sim/seed-45-famine.test.ts plays the whole town.
 */
import { describe, it, expect } from 'vitest';
import { Council, type TownBoardKnowledge } from '../../src/sim/council.js';
import { harvestWeather } from '../../src/sim/disasters.js';
import { EconomySystem, type TownTable } from '../../src/sim/economy.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { Settlement } from '../../src/sim/settlement.js';
import { townTable } from '../../src/sim/systems/food.js';
import simData from '../../data/tuning.js';
import { withFoodPool } from '../food-pool.js';

const AUTUMN = 2;
const AUTUMN_TICK = 6 * DAYS_PER_MONTH * TICKS_PER_DAY;
const table = (over: Partial<TownTable> = {}): TownTable => ({
  onRations: () => false,
  leanYearAhead: () => false,
  hasYearInStore: () => true,
  grainWantedKg: () => 0,
  cropShare: () => 1,
  starving: () => false,
  ...over,
});

describe('a town short of food: its grain', () => {
  /** Grain cut from 20 ripe fields by a town of 20 with no mill. */
  function cut(grainWantedKg: number): number {
    const econ = new EconomySystem(3);
    for (let i = 0; i < 20; i++) econ.addField('grain');
    const fields = econ.getFields().map((f) => ({ ...f, growth: 0.999, fertility: 1, plantedDay: 0 }));
    econ.setState({ ...econ.getState(), fields });
    econ.tick(AUTUMN_TICK, AUTUMN, 20, true, undefined, table({ grainWantedKg: () => grainWantedKg }));
    return econ.getStock('grain');
  }

  it('is cut for the table as well as the mill', () => {
    expect(cut(700) - cut(0)).toBeCloseTo(700, -1);
  });

  /** What Settlement(7) of `settlers`, with 40 grain fields and `food` kg on
   *  the first day of autumn, wants cut for its table. */
  function wanted(settlers: number, food: number, { farms = 0, starvedSinceHarvest = false } = {}): number {
    const s = new Settlement(7, undefined, { settlers });
    for (let i = 0; i < 40; i++) s.economy.addField('grain');
    const autumn = { tickCount: AUTUMN_TICK, month: 6, dayOfMonth: 0, season: AUTUMN };
    s.setState(withFoodPool({ ...s.getState(), ...autumn, farms, starvedSinceHarvest }, food));
    return townTable(s.buildContext()).grainWantedKg();
  }
  const dayKg = 20 * simData.settlement.foodPerPersonPerDay;
  /** Meals until the crop comes in, that day's too, and for the year after it. */
  const untilNextHarvestKg = dayKg * (91 + 360);

  it('is wanted for what the meals until the next harvest but one are short of', () => {
    expect(wanted(20, untilNextHarvestKg - 300)).toBeCloseTo(300, 6);
    expect(wanted(20, untilNextHarvestKg)).toBe(0);
    expect(wanted(20, 10 * untilNextHarvestKg)).toBe(0);
  });

  // Seed 47 cut a year of grain for the table in the first good autumn after a
  // failed harvest, three months before farms brought in twice that year's meals.
  it('is not wanted for the meals that the crop standing on the farms will make', () => {
    expect(harvestWeather(7, 0).failed).toBe(false);
    const cropKg = simData.settlement.farmYieldPerYear * harvestWeather(7, 0).factor;
    expect(wanted(20, untilNextHarvestKg - 600, { farms: 1 })).toBeCloseTo(600 - cropKg, 6);
    expect(wanted(20, untilNextHarvestKg - 600, { farms: 4 })).toBe(0);
  });

  it('takes hands: two starving survivors cut none, however many fields stand', () => {
    expect(wanted(2, 0)).toBeGreaterThan(0);
    expect(wanted(2, 0, { starvedSinceHarvest: true })).toBe(0);
  });
});

// docs/devlog/53-balance-8x40.txt (M6, no town ever collapsed): a famine thinned
// a town of 137 to ten people, who lived for years on the milk of a herd kept
// for a hundred.
describe('a starving town: its herd', () => {
  function herd(): EconomySystem {
    const econ = new EconomySystem(5);
    econ.addPasture();
    for (const species of ['cattle', 'chicken', 'sheep', 'pig']) econ.addAnimals(species, 2);
    return econ;
  }

  /** The days `from` to `to` of a summer in a town of 20. */
  function live(econ: EconomySystem, from: number, to: number, t: TownTable): void {
    for (let day = from; day < to; day++) econ.tick(day * TICKS_PER_DAY, 1, 20, true, 0, t);
  }
  const kinds = (econ: EconomySystem): string[] => [...econ.getState().pastures[0].animals.keys()];
  const starving = table({ onRations: () => true, starving: () => true });

  it('goes to the pot one head a day, the cows last', () => {
    const econ = herd();
    const before = econ.getTotalAnimals();
    live(econ, 0, 1, starving);
    // Seasonal breeding runs on the first day, after the slaughter.
    const left = econ.getTotalAnimals();
    expect(left).toBeGreaterThanOrEqual(before - 1);
    expect(econ.getStock('driedFood')).toBeGreaterThan(0);
    const cows = econ.getState().pastures[0].animals.get('cattle')!;
    live(econ, 1, 1 + left - cows, starving);
    expect(kinds(econ)).toEqual(['cattle']);
    live(econ, 1 + left - cows, 1 + left, starving);
    expect(econ.getTotalAnimals()).toBe(0);
  });

  it('is left alone on rations that starve nobody', () => {
    const econ = herd();
    const before = econ.getTotalAnimals();
    live(econ, 0, 20, table({ onRations: () => true }));
    expect(econ.getTotalAnimals()).toBeGreaterThanOrEqual(before);
  });

  it('is spared once there is food again, and before anyone has starved', () => {
    const s = new Settlement(7, undefined, { settlers: 20 });
    const at = (food: number, starvedSinceHarvest: boolean): boolean => {
      s.setState(withFoodPool({ ...s.getState(), starvedSinceHarvest }, food));
      return townTable(s.buildContext()).starving();
    };
    expect(at(10, true)).toBe(true);
    expect(at(10, false)).toBe(false);
    expect(at(20_000, true)).toBe(false);
  });
});

describe('a town short of food: its kitchens', () => {
  /** The stores after `days` summer days of a town of `people` with every grain workshop. */
  function kitchens(days: number, t: TownTable, people = 40): EconomySystem {
    const econ = new EconomySystem(
      3,
      new Map([
        ['grain', 2000],
        ['firewood', 2000],
      ]),
    );
    for (const id of ['mill', 'bakery', 'malthouse', 'brewhouse', 'tavern']) econ.addBuilding(id);
    for (let tick = 0; tick < days * TICKS_PER_DAY; tick++)
      econ.tick(tick, 1, people, tick % TICKS_PER_DAY === 0, 0, t);
    return econ;
  }

  it('on rations the mill stands still and the grain is kept for meals', () => {
    const fed = kitchens(20, table({ hasYearInStore: () => false }), 120);
    const rationed = kitchens(20, table({ onRations: () => true, hasYearInStore: () => false }), 120);
    expect(fed.getStock('flour')).toBeGreaterThan(0);
    expect(rationed.getStock('flour')).toBe(0);
    expect(rationed.getStock('grain')).toBeGreaterThan(fed.getStock('grain') + 200);
  });

  it('on rations nobody eats cheese on top, but the dairy still saves the milk', () => {
    const cheeseAfterADay = (onRations: boolean): number => {
      const econ = new EconomySystem(3, new Map([['cheese', 10]]));
      econ.tick(0, 1, 40, true, 0, table({ onRations: () => onRations }));
      return econ.getStock('cheese');
    };
    expect(cheeseAfterADay(true) - cheeseAfterADay(false)).toBeCloseTo(
      (40 * simData.economy.foodDemandPerPersonPerMonth.cheese) / 30,
      1,
    );
    const dairy = new EconomySystem(3, new Map([['milk', 500]]));
    dairy.addBuilding('dairy');
    for (let tick = 1; tick < TICKS_PER_DAY; tick++)
      dairy.tick(tick, 1, 40, false, 0, table({ onRations: () => true }));
    expect(dairy.getStock('cheese')).toBeGreaterThan(0);
  });

  it('with a lean year ahead, the mill stands still and nobody eats cheese on top', () => {
    const short = { hasYearInStore: () => false };
    expect(kitchens(20, table(short), 120).getStock('flour')).toBeGreaterThan(0);
    expect(kitchens(20, table({ ...short, leanYearAhead: () => true }), 120).getStock('flour')).toBe(0);
    const cheeseAfterADay = (over: Partial<TownTable>): number => {
      const econ = new EconomySystem(3, new Map([['cheese', 10]]));
      econ.tick(0, 1, 40, true, 0, table(over));
      return econ.getStock('cheese');
    };
    expect(cheeseAfterADay({ leanYearAhead: () => true })).toBeGreaterThan(cheeseAfterADay({}));
  });

  it('sees a lean year ahead in autumn, by the crop that stands and the food left', () => {
    /** Seed 45, 40 people, farms to spare and `years` of meals, on the first day of `season`. */
    const ahead = (year: number, season: number, years: number): boolean => {
      const s = new Settlement(45, undefined, { settlers: 40 });
      s.setState({
        ...s.getState(),
        tickCount: (year * 360 + season * 90) * TICKS_PER_DAY,
        year,
        month: season * 3,
        dayOfMonth: 0,
        season,
        farms: 20,
      });
      s.setState(withFoodPool(s.getState(), 40 * simData.settlement.foodPerPersonPerDay * 360 * years));
      const t = townTable(s.buildContext());
      expect(t.onRations()).toBe(false);
      return t.leanYearAhead();
    };
    expect([8, 10].map((year) => harvestWeather(45, year).failed)).toEqual([false, true]);
    expect(ahead(10, AUTUMN, 0.5)).toBe(true);
    expect(ahead(8, AUTUMN, 0.5)).toBe(false); // an ordinary crop feeds them
    expect(ahead(10, AUTUMN, 3)).toBe(false); // so does a full store
    expect(ahead(10, 1, 0.6)).toBe(false); // in summer nobody knows the crop yet
  });

  it('malts no grain without a year of food in store', () => {
    expect(kitchens(10, table()).getStock('malt')).toBeGreaterThan(0);
    expect(kitchens(10, table({ hasYearInStore: () => false })).getStock('malt')).toBe(0);
  });

  it('counts the granary and the pool toward the year, and rations to the harvest', () => {
    const s = new Settlement(7, undefined, { settlers: 20 });
    const yearKg = 20 * simData.settlement.foodPerPersonPerDay * 360;
    const granary = s.economy.famineFoodKg();
    const at = (food: number): TownTable => {
      s.setState(withFoodPool(s.getState(), food));
      return townTable(s.buildContext());
    };
    expect(at(yearKg - granary + 1).hasYearInStore()).toBe(true);
    expect(at(yearKg - granary - 1).hasYearInStore()).toBe(false);
    expect(at(yearKg).onRations()).toBe(false);
    expect(at(yearKg / 4).onRations()).toBe(true);
  });
});

describe('the council after a failed harvest', () => {
  function boardAfter(harvestYear: number): TownBoardKnowledge {
    const s = new Settlement(45, undefined, { settlers: 40 });
    s.setState({ ...s.getState(), farms: 9, lastHarvestYear: harvestYear });
    return s.getBoardKnowledge();
  }
  const normal = (9 * simData.settlement.farmYieldPerYear) / 12;

  it('the board posts what the farms brought in, not a normal year', () => {
    const bad = harvestWeather(45, 9);
    expect(bad.failed).toBe(true);
    expect(boardAfter(9).productionPerMonth.get('food')).toBeCloseTo(normal * bad.factor, 6);
  });

  it('an ordinary year, or none yet, is a normal one', () => {
    expect(harvestWeather(45, 8).failed).toBe(false);
    expect(boardAfter(8).productionPerMonth.get('food')).toBeCloseTo(normal, 6);
    expect(boardAfter(-1).productionPerMonth.get('food')).toBeCloseTo(normal, 6);
  });

  /** Farms ordered over two months of weekly meetings; each farm brings `perFarm` kg a month. */
  function ordered(farms: number, workable: number, perFarm: number): number {
    const council = new Council(1);
    let count = farms;
    for (let day = 0; day < 60; day += 7) {
      const board: TownBoardKnowledge = {
        tick: day * TICKS_PER_DAY + TICKS_PER_YEAR,
        year: 1,
        month: Math.floor(day / 30),
        season: 0,
        population: 50,
        stocks: new Map([['food', 3000]]),
        consumptionPerMonth: new Map([['food', 150]]),
        productionPerMonth: new Map([['food', count * perFarm]]),
        housingCapacity: 100,
        housingOccupied: 50,
        farms: { count, workable },
      };
      const decisions = council.act(board.tick, board, council.prioritise(council.assess(board), board));
      count += decisions.filter((d) => d.projectId === 'expand-farming').length;
    }
    return count - farms;
  }

  it('orders a farm at every meeting while the farms fall short', () => {
    expect(ordered(9, 30, 5)).toBeGreaterThanOrEqual(6);
  });

  it('stops at what the town has hands for', () => {
    expect(ordered(9, 12, 5)).toBe(3);
    expect(ordered(12, 12, 5)).toBe(0);
  });

  it('waits to see once the farms it ordered would do', () => {
    // 7 x 33 kg feeds 150 kg of mouths and the margin (225 kg).
    expect(ordered(6, 30, 33)).toBe(1);
  });
});
