import { beforeAll, describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { EconomySystem } from '../../src/sim/economy.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/sim.json';
import {
  famineSafeShare,
  fieldsBroughtIn,
  harvestHands,
  harvestShareOfNeed,
  nextBodyReserve,
  starvingPersonDays,
  type HarvestLabourTuning,
} from '../../src/sim/needs.js';
import { migrantIntake } from '../../src/sim/migrant-intake.js';
import { Genealogy } from '../../src/sim/genealogy.js';
import { FoodSystem, HARVEST_DAY_OF_YEAR } from '../../src/sim/settlement.js';

// M6 (docs/devlog/27-acceptance-m6.md): no town ever collapsed. The harvest was
// farms × yield × weather whoever was left alive, so a famine that killed half
// the town left the survivors every field's crop and the hazard healed itself.
// A field needs hands to bring it in, and starving hands do less: a famine that
// thins the workforce shrinks the next harvest (the worker-shortage spiral).

const T: HarvestLabourTuning = {
  workersPerField: 4,
  childWorkShare: 0.25,
  elderWorkShare: 0.5,
  famineWorkShare: 0.5,
  choreHands: 0,
};

describe('harvest labour: hands and fields', () => {
  it('counts adults whole, children and elders by their share, infants not at all', () => {
    expect(harvestHands({ infant: 10, child: 0, adult: 0, elder: 0 }, false, T)).toBe(0);
    expect(harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, false, T)).toBe(6 + 1 + 1);
  });

  it('starving hands bring in less during a famine', () => {
    const fed = harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, false, T);
    expect(harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, true, T)).toBe(fed * 0.5);
  });

  it('brings in every field when there are hands enough, and only what the hands can work otherwise', () => {
    expect(fieldsBroughtIn(5, 40, 4)).toBe(5);
    expect(fieldsBroughtIn(5, 10, 4)).toBe(2.5);
    expect(fieldsBroughtIn(5, 0, 4)).toBe(0);
    expect(fieldsBroughtIn(0, 10, 4)).toBe(0);
  });

  it('chores take their hands first: a town of a hundred barely notices, a famished remnant has nothing left', () => {
    const chores = { ...T, famineWorkShare: 0.35, choreHands: 0.5 };
    const town = { infant: 8, child: 25, adult: 55, elder: 12 };
    const big = harvestHands(town, true, chores);
    expect(big / harvestHands(town, true, { ...chores, choreHands: 0 })).toBeGreaterThan(0.97);
    // A lone starving survivor: 0.35 of a hand, all of it gone on keeping alive.
    expect(harvestHands({ infant: 0, child: 0, adult: 1, elder: 0 }, true, chores)).toBe(0);
    // Fed, the same survivor still farms.
    expect(harvestHands({ infant: 0, child: 0, adult: 1, elder: 0 }, false, chores)).toBeCloseTo(0.5);
    // Three famished adults keep half a hand for the fields: a quarter of one.
    expect(harvestHands({ infant: 0, child: 0, adult: 3, elder: 0 }, true, chores)).toBeCloseTo(0.55);
  });

  it('rejects nonsense tuning instead of dividing by zero', () => {
    expect(() => fieldsBroughtIn(5, 10, 0)).toThrow(RangeError);
  });
});

/** Food the first harvest adds to a settlement of `settlers` with `farms` fields
 *  (and `food` kg in store at tick 0, when given). */
function firstHarvestGain(seed: number, settlers: number, farms: number, food?: number): number {
  const s = new Settlement(seed, undefined, { settlers });
  s.setState({ ...s.getState(), farms, ...(food === undefined ? {} : { food }) });
  for (let t = 0; t < TICKS_PER_YEAR; t++) {
    const before = s.getFood();
    s.tick();
    const gain = s.getFood() - before;
    if (gain > 0) return gain;
  }
  throw new Error('no harvest in the first year');
}

describe('settlement harvest: a field needs hands', () => {
  it('a handful of settlers cannot bring in 60 fields: doubling the fields adds no food', () => {
    const thirty = firstHarvestGain(7, 8, 30);
    const sixty = firstHarvestGain(7, 8, 60);
    expect(thirty).toBeGreaterThan(0);
    expect(sixty).toBeCloseTo(thirty, 6);
  });

  it('with hands to spare, every field is brought in: two fields bring twice one', () => {
    // 20 founders are hands for several fields at any workersPerField the data
    // could sanely hold (<= 4), so a death before harvest changes nothing.
    const one = firstHarvestGain(7, 20, 1);
    const two = firstHarvestGain(7, 20, 2);
    // Same-day spoilage scales with the stock, so allow 1%.
    expect(Math.abs(two - 2 * one) / (2 * one)).toBeLessThan(0.01);
  });
});

describe('settlement harvest: only hands that starved work less', () => {
  // 20 settlers eat 2 kg a day, 540 kg until the harvest on day 270. Every
  // run has hands for all 10 fields when fed (workersPerField 2).
  const daysToHarvest = 270;
  const need = 20 * 0.1 * daysToHarvest;
  /** The fed town both tests below compare with: one deterministic run, shared. */
  let fed: number;

  beforeAll(() => {
    fed = firstHarvestGain(7, 20, 10, 1.3 * need);
  }, 180_000);

  it('a town that rationed at 75 % (above the safe half) brings in the full harvest', () => {
    // Rationing spreads the store to the harvest, so it ends near empty: below
    // the famine reserve. Nobody went hungry enough to work less, though: 270
    // days a quarter short is 67 days of the 80-day body reserve. (At 70 % the
    // reserve runs out in the last days and the town does start to starve.)
    const rationed = firstHarvestGain(7, 20, 10, 0.75 * need);
    expect(rationed).toBeGreaterThan(0.9 * fed);
  });

  it('a save keeps whether the town starved since the harvest; an older save reads as fed', () => {
    const s = new Settlement(7, undefined, { settlers: 8 });
    s.setState({ ...s.getState(), starvedSinceHarvest: true });
    expect(s.getState().starvedSinceHarvest).toBe(true);
    const old = { ...s.getState() };
    delete old.starvedSinceHarvest;
    s.setState(old);
    expect(s.getState().starvedSinceHarvest).toBe(false);
    expect(() => s.setState({ ...old, starvedSinceHarvest: 1 as unknown as boolean })).toThrow(RangeError);
  });

  it('a town that starved (20 % rations) brings in less than a fed one', () => {
    const starved = firstHarvestGain(7, 20, 10, 0.2 * need);
    expect(starved).toBeLessThan(0.6 * fed);
  });
});

// M6 (docs/devlog/41): 0 collapsed in 50 seeds x 50 years. Half rations
// starved nobody however long they lasted, so a famished remnant whose own
// failed harvest gave it 60 % of its meals lived on at that floor until a good
// year came (seed 45: 47 → 6 over a five-year spell, then regrew). Half rations
// are safe only while the body has something to burn: the Minnesota men were
// at the end of their reserves after 24 weeks at 55 %. The reserve is
// starvationGraceDays of full meals (what an unfed villager lives on); every
// day short of full meals spends the shortfall, and full meals refill it. A
// spent body has nothing left to burn, so it is safe only at spentReserveSafeShare.
// These tests use 0.75 as an example; the shipped value is pinned below.

describe('body reserve: half rations are safe only while it lasts', () => {
  it('a day short of full meals spends the shortfall; full meals refill it', () => {
    expect(nextBodyReserve(80, 0.6, 80, 160)).toBeCloseTo(79.6);
    expect(nextBodyReserve(80, 0, 80, 160)).toBeCloseTo(79);
    expect(nextBodyReserve(0.2, 0.5, 80, 160)).toBe(0);
    expect(nextBodyReserve(40, 1, 80, 160)).toBeCloseTo(40.5);
    expect(nextBodyReserve(79.9, 1, 80, 160)).toBe(80);
  });

  it('with a reserve the safe share is the tuning; spent, it is the spent share', () => {
    expect(famineSafeShare(0.5, 80, 80, 0.75)).toBe(0.5);
    expect(famineSafeShare(0.5, 1, 80, 0.75)).toBe(0.5);
    expect(famineSafeShare(0.5, 0, 80, 0.75)).toBe(0.75);
    // A spent body never needs less than a full one.
    expect(famineSafeShare(0.5, 0, 80, 0.3)).toBe(0.5);
  });

  it('rejects a reserve capacity that is not positive', () => {
    expect(() => nextBodyReserve(10, 0.5, 0, 160)).toThrow(RangeError);
    expect(() => famineSafeShare(0.5, 10, 0, 0.75)).toThrow(RangeError);
  });
});

interface Hungry {
  population: number;
  food: number;
  bodyReserveDays: number;
  starved: number;
}

/** Run FoodSystem `days` days from the day after the harvest, with no income. */
function runHungry(town: Omit<Hungry, 'starved'>, days: number): Hungry {
  const genealogy = new Genealogy(5);
  genealogy.init(town.population);
  let rolls = 0;
  const state = {
    population: town.population,
    food: town.food,
    bodyReserveDays: town.bodyReserveDays,
    starvedSinceHarvest: false,
    deathsThisYear: 0,
    deathsByCause: { starvation: 0 },
  };
  for (let d = 0; d < days; d++) {
    const ctx = {
      clock: { dayOfYear: (HARVEST_DAY_OF_YEAR + 1 + d) % 360 },
      rng: { nextFloat: () => (rolls++ * 0.618034) % 1 },
      tuning: {
        foodPerPersonPerDay: 0.1,
        starvationGraceDays: 80,
        rationSafeShare: 0.5,
        spentReserveSafeShare: 0.75,
        bodyReserveRefillDays: 160,
      },
      state,
      genealogy,
      markGenealogyDeath: () => {},
    } as never;
    new FoodSystem().onDay(ctx);
  }
  return { ...state, starved: state.deathsByCause.starvation };
}

describe('FoodSystem: a second hungry year kills where the first did not', () => {
  // 100 people, a year to the harvest, store for 60 % of their meals.
  const sixtyPercent = 0.6 * 100 * 0.1 * 360;

  it('a well-fed town lives through four months at 60 % rations and spends a third of its reserve', () => {
    const town = runHungry({ population: 100, food: sixtyPercent, bodyReserveDays: 80 }, 120);
    expect(town.starved).toBe(0);
    expect(town.bodyReserveDays).toBeCloseTo(80 - 0.4 * 120, 6);
  });

  it('a whole year at 60 % rations runs the reserve out and starts to kill', () => {
    const town = runHungry({ population: 100, food: sixtyPercent, bodyReserveDays: 80 }, 360);
    expect(town.bodyReserveDays).toBe(0);
    expect(town.starved).toBeGreaterThanOrEqual(10);
  });

  it('a town that went into the year with no reserve starves from the first months', () => {
    const fresh = runHungry({ population: 100, food: sixtyPercent, bodyReserveDays: 80 }, 90);
    const spent = runHungry({ population: 100, food: sixtyPercent, bodyReserveDays: 0 }, 90);
    expect(fresh.starved).toBe(0);
    expect(spent.starved).toBeGreaterThanOrEqual(10);
  });

  it('a famished town shrinks to what its store feeds at three-quarter meals, not at half', () => {
    // A year's store for 46 % of 20 people's meals. The dead leave their share
    // to the living, so the town settles near the 12 it can feed at 75 %.
    // With half rations safe for good it would settle near 18, and a spell of
    // failed years would stop at a floor half again as high every year.
    const town = runHungry({ population: 20, food: 0.46 * 20 * 0.1 * 360, bodyReserveDays: 0 }, 360);
    expect(town.population).toBeGreaterThanOrEqual(9);
    expect(town.population).toBeLessThanOrEqual(15);
  });
});

// M6 (docs/devlog/43-acceptance-head.md): 0 collapsed in 50 seeds x 50 years.
// Two things in the shipped tuning (data/sim.json) fed the last few people of a
// famished town for as long as the spell lasted, so it bottomed out at a handful
// and always regrew. Three-quarter meals kept a wasted body alive, and a herd
// wintered on hay that needs no hands and no harvest, then gave its surplus as
// meat every autumn: plenty for a remnant, next to nothing for a town of 90.
describe('shipped tuning: nothing feeds a famished remnant for good', () => {
  const s = simData.settlement;

  it('a town with no body reserve left keeps dying on nine tenths of its meals, and stops on full ones', () => {
    const safe = famineSafeShare(s.rationSafeShare, 0, s.starvationGraceDays, s.spentReserveSafeShare);
    expect(starvingPersonDays(10, 0.9, safe)).toBeGreaterThan(0);
    expect(starvingPersonDays(10, 1, safe)).toBe(0);
  });

  const perPersonYear = s.foodPerPersonPerDay * 360;

  /** What a full breeding herd that nobody eats from gives, in its third to
   *  fifth year with `grainKg` in store at the start of each year: dried meat
   *  (kg a year) from the autumn cull, and the milk standing in store (mean kg)
   *  over spring and summer, the hungry months before the harvest. */
  function herdGives(grainKg: number): { meat: number; milk: number } {
    const seeds = [1, 2, 3, 4, 5, 6];
    let meat = 0;
    let milk = 0;
    for (const seed of seeds) {
      const econ = new EconomySystem(seed);
      econ.addPasture();
      for (const { id } of simData.livestock.species) econ.addAnimals(id, simData.livestock.cullAbovePerSpecies);
      let before = 0;
      for (let day = 0; day < 5 * 360; day++) {
        const season = Math.floor(day / 90) % 4;
        if (day % 360 === 0) econ.putBack('grain', Math.max(0, grainKg - econ.getStock('grain')));
        econ.tick(day * TICKS_PER_DAY, season, 0, true);
        const now = econ.getStock('driedFood');
        if (day >= 2 * 360) {
          meat += Math.max(0, now - before); // it only rots, and rises on the day of the cull
          if (season < 2) milk += econ.getStock('milk');
        }
        before = now;
      }
    }
    return { meat: meat / seeds.length / 3, milk: milk / seeds.length / (3 * 180) };
  }

  it('the autumn cull feeds a handful at most, and a herd with no grain to winter on not even one', () => {
    expect(herdGives(0).meat).toBeLessThan(perPersonYear);
    const fed = herdGives(2000).meat;
    expect(fed).toBeGreaterThan(perPersonYear);
    expect(fed).toBeLessThan(8 * perPersonYear);
  });

  it('the milk in store does not carry even one survivor from spring to the harvest on half rations', () => {
    const springToHarvest = 270 * s.foodPerPersonPerDay * s.rationSafeShare;
    expect(herdGives(0).milk).toBeLessThan(springToHarvest);
  });

  it('a wasted body takes more than a year of full meals to refill', () => {
    const capacity = s.starvationGraceDays;
    let reserve = 0;
    for (let day = 0; day < 360; day++) reserve = nextBodyReserve(reserve, 1, capacity, s.bodyReserveRefillDays);
    expect(reserve).toBeLessThan(capacity);
    expect(reserve).toBeGreaterThan(capacity / 2);
  });

  it('two starving survivors bring in no harvest even in a normal year, ten do', () => {
    const share = (adult: number): number =>
      harvestShareOfNeed(
        {
          stages: { infant: 0, child: 0, adult, elder: 0 },
          famine: true,
          harvestFactor: 1,
          yieldPerFieldKg: s.farmYieldPerYear,
          foodPerPersonPerYearKg: s.foodPerPersonPerDay * 360,
        },
        s.harvestLabour,
      );
    expect(share(2)).toBe(0);
    expect(share(10)).toBeGreaterThan(1);
  });

  it('newcomers join a remnant with a year of food in store, not one with half a year', () => {
    const daily = (3 + simData.migrant.groupSize) * s.foodPerPersonPerDay;
    const remnant = (foodDays: number): boolean =>
      migrantIntake(
        {
          everSettled: true,
          population: 3,
          housingCapacity: 80,
          food: daily * foodDays,
          foodPerPersonPerDay: s.foodPerPersonPerDay,
          admittedThisYear: 0,
        },
        simData.migrant,
      ).accept;
    expect(remnant(200)).toBe(false);
    expect(remnant(361)).toBe(true);
  });
});

describe('settlement save: the body reserve', () => {
  it('a new town starts with a full reserve, and a save keeps it', () => {
    const s = new Settlement(7, undefined, { settlers: 8 });
    expect(s.getState().bodyReserveDays).toBe(80);
    s.setState({ ...s.getState(), bodyReserveDays: 12.5 });
    expect(s.getState().bodyReserveDays).toBe(12.5);
  });

  it('an older save without it reads as well fed; nonsense is rejected', () => {
    const s = new Settlement(7, undefined, { settlers: 8 });
    const old: ReturnType<Settlement['getState']> = { ...s.getState(), bodyReserveDays: 3 };
    delete old.bodyReserveDays;
    s.setState(old);
    expect(s.getState().bodyReserveDays).toBe(80);
    expect(() => s.setState({ ...old, bodyReserveDays: -1 })).toThrow(RangeError);
    expect(() => s.setState({ ...old, bodyReserveDays: Number.NaN })).toThrow(RangeError);
    expect(() => s.setState({ ...old, bodyReserveDays: '5' as unknown as number })).toThrow(RangeError);
  });
});
