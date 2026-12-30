import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

// M5 in the live game (docs/devlog/22-acceptance-m4-m6.md): a production chain only runs
// when its building stands, its raw input has a source, and the council can see the
// demand that makes it order the building. economy.test.ts hands every input in by
// hand; these tests check where the inputs come from.

const SEASON_TICKS = TICKS_PER_YEAR / 4;
function run(econ: EconomySystem, ticks: number, population = 0, from = 0): void {
  for (let t = from; t < from + ticks; t++) {
    econ.tick(t, Math.floor(t / SEASON_TICKS) % 4, population, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
  }
}

describe('economy: building counts follow the buildings that stand', () => {
  it('setBuildingCounts replaces the counts, so a lost building stops producing', () => {
    const econ = new EconomySystem(1, new Map([['log', 100]]));
    econ.setBuildingCounts(new Map([['woodcutter', 2]]));
    expect(econ.hasBuilding('woodcutter')).toBe(true);
    econ.setBuildingCounts(new Map());
    expect(econ.hasBuilding('woodcutter')).toBe(false);
    run(econ, 5 * TICKS_PER_DAY);
    expect(econ.getStock('firewood')).toBe(0);
  });
});

describe('economy: raw inputs are gathered while the workshop that uses them stands', () => {
  const sources = simData.economy.naturalSources as Record<string, { building: string; stockCap: number }>;

  it.each(Object.entries(sources))('%s is gathered only while a %s stands, up to its cap', (id, src) => {
    const without = new EconomySystem(2);
    run(without, 30 * TICKS_PER_DAY);
    expect(without.getStock(id)).toBe(0);

    const withBuilding = new EconomySystem(2);
    // The workshop has no other input here, so it cannot consume what is gathered.
    withBuilding.setBuildingCounts(new Map([[src.building, 1]]));
    run(withBuilding, 2 * TICKS_PER_DAY);
    expect(withBuilding.getStock(id)).toBeGreaterThan(0);
    run(withBuilding, 60 * TICKS_PER_DAY, 0, 2 * TICKS_PER_DAY);
    expect(withBuilding.getStock(id)).toBeLessThanOrEqual(src.stockCap);
  });
});

describe('economy: livestock give leather when the herd is culled in autumn', () => {
  it('culls each species down to the breeding stock in autumn, for meat and leather', () => {
    const econ = new EconomySystem(3);
    econ.addPasture();
    econ.addAnimals('sheep', 15);
    const keep = simData.livestock.cullAbovePerSpecies;
    // Spring and summer: the herd grows and is not culled.
    run(econ, 2 * SEASON_TICKS);
    expect(econ.getStock('leather')).toBe(0);
    // Into autumn: the surplus is slaughtered.
    run(econ, SEASON_TICKS, 0, 2 * SEASON_TICKS);
    const sheep = econ.getState().pastures[0].animals;
    const count = new Map(sheep as Iterable<[string, number]>).get('sheep') ?? 0;
    expect(count).toBeLessThanOrEqual(keep);
    expect(econ.getStock('leather')).toBeGreaterThan(0);
    expect(econ.getStock('driedFood')).toBeGreaterThan(0);
  });
});

describe('economy: the founding herd feeds the tailor and the dairy', () => {
  const herd = simData.livestock.startingHerd as Record<string, number>;
  function founded(seed: number): EconomySystem {
    const econ = new EconomySystem(seed);
    econ.addPasture();
    for (const [species, count] of Object.entries(herd)) econ.addAnimals(species, count);
    return econ;
  }

  it('sheep and cattle yield wool and milk every day at the data/sim.json rate', () => {
    const econ = founded(11);
    run(econ, 1 * TICKS_PER_DAY + 1);
    const yields = (id: string): Record<string, number> =>
      (simData.livestock.species.find((s) => s.id === id)?.yieldPerAnimalPerDay ?? {}) as Record<string, number>;
    // The pasture breeds on its first tick, so count the herd as it stands now.
    const animals = new Map(econ.getState().pastures[0].animals as Iterable<[string, number]>);
    const sheep = animals.get('sheep') ?? 0;
    const cattle = animals.get('cattle') ?? 0;
    expect(sheep).toBeGreaterThanOrEqual(herd.sheep);
    // Two daily collections (tick 0 and the next day), less spoilage.
    expect(econ.getStock('wool')).toBeGreaterThan(sheep * yields('sheep').wool);
    expect(econ.getStock('wool')).toBeLessThanOrEqual(sheep * yields('sheep').wool * 2 + 1e-9);
    expect(econ.getStock('milk')).toBeGreaterThan(cattle * yields('cattle').milk);
    expect(econ.getStock('milk')).toBeLessThanOrEqual(cattle * yields('cattle').milk * 2 + 1e-9);
  });

  it('with a tailor and a dairy standing, the founding herd alone makes cloth and cheese within a season', () => {
    // The old fixed yield (half a unit per animal per season) spoiled away before it
    // reached a batch: 2 wool for cloth, 5 milk for cheese. Neither chain ever ran.
    const econ = founded(12);
    econ.setBuildingCounts(
      new Map([
        ['tailor', 1],
        ['dairy', 1],
      ]),
    );
    run(econ, SEASON_TICKS, 20);
    const ran = new Set(econ.exercised());
    expect(ran).toContain('chain: wool→cloth');
    expect(ran).toContain('chain: milk→cheese');
  });

  it('the pasture lays up hay in summer, so the herd outlives a winter with no grain in store', () => {
    // Grain was the only fodder, and the settlers' grain spoils away by month 6, so
    // winter starvation left one animal of each species: no pair could breed, no cull
    // ever ran, and leather never had a source (M5, devlog 22).
    const econ = founded(13);
    run(econ, TICKS_PER_YEAR, 20);
    expect(econ.getStock('grain')).toBe(0);
    const animals = new Map(econ.getState().pastures[0].animals as Iterable<[string, number]>);
    expect(animals.get('sheep') ?? 0).toBeGreaterThanOrEqual(2);
    expect(animals.get('cattle') ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe('economy: traders bring more than chickens', () => {
  it('trader livestock is drawn from every species in data/sim.json', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 40 && seen.size < 2; seed++) {
      const econ = new EconomySystem(seed);
      econ.addPasture();
      for (let visit = 0; visit < 60; visit++) econ.traderVisit(2);
      for (const [species] of new Map(econ.getState().pastures[0].animals as Iterable<[string, number]>)) {
        seen.add(species);
      }
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('economy: households use up crafted goods, and workshops demand their inputs', () => {
  it('pottery and remedies wear out with use, like tools and clothing', () => {
    const econ = new EconomySystem(
      4,
      new Map([
        ['pottery', 10],
        ['remedies', 10],
        ['tool', 10],
      ]),
    );
    run(econ, 30 * TICKS_PER_DAY, 50);
    // One month at the data/sim.json rate per person (wear runs once a day, so a
    // per-tick divisor would make goods last 1440 times longer than the data says).
    const wear = simData.economy.wearPerPersonPerMonth;
    expect(econ.getStock('pottery')).toBeCloseTo(10 - 50 * wear.pottery, 1);
    // Remedies also spoil, so they fall at least as far as wear alone takes them.
    expect(econ.getStock('remedies')).toBeLessThanOrEqual(10 - 50 * wear.remedies + 0.01);
    expect(econ.getStock('tool')).toBeCloseTo(10 - 50 * wear.tool, 1);
    const demand = econ.getConsumptionPerMonth(50, false);
    expect(demand.get('pottery')).toBeGreaterThan(0);
    expect(demand.get('remedies')).toBeGreaterThan(0);
  });

  it('a standing workshop adds its inputs to the monthly demand forecast', () => {
    const econ = new EconomySystem(5);
    expect(econ.getConsumptionPerMonth(10, false).get('iron') ?? 0).toBe(0);
    econ.setBuildingCounts(new Map([['smithy', 1]]));
    expect(econ.getConsumptionPerMonth(10, false).get('iron')).toBeGreaterThan(0);
  });

  it('a workshop idles once its store holds months of demand, instead of piling up goods', () => {
    const econ = new EconomySystem(7, new Map([['clay', 100_000]]));
    econ.setBuildingCounts(new Map([['potter', 1]]));
    run(econ, 60 * TICKS_PER_DAY, 10);
    const { targetMonths, minUnits } = simData.economy.workshopStock;
    const target = Math.max(minUnits, 10 * simData.economy.wearPerPersonPerMonth.pottery * targetMonths);
    // One batch can land on top of the target; without the target the potter makes ~9 a day.
    expect(econ.getStock('pottery')).toBeGreaterThan(0);
    expect(econ.getStock('pottery')).toBeLessThanOrEqual(target + 1);
  });

  it('a new downstream workshop raises the stock target at once (the target cache follows the buildings)', () => {
    // The mill alone: nothing turns flour into anything, so it stops at the floor.
    const econ = new EconomySystem(11, new Map([['grain', 100_000]]));
    econ.setBuildingCounts(new Map([['mill', 1]]));
    const people = 60;
    run(econ, 30 * TICKS_PER_DAY, people);
    const alone = econ.getStock('flour');
    expect(alone).toBeLessThanOrEqual(simData.economy.workshopStock.minUnits + 1);
    // A bakery now stands (no firewood, so it cannot eat the flour): bread demand
    // flows down to flour and the mill works up to its months of it.
    econ.setBuildingCounts(
      new Map([
        ['mill', 1],
        ['bakery', 1],
      ]),
    );
    run(econ, 30 * TICKS_PER_DAY, people, 30 * TICKS_PER_DAY);
    const { stockMonths } = simData.economy.recipes.find((r) => r.outputId === 'flour') as { stockMonths: number };
    const flourTarget = people * simData.economy.foodDemandPerPersonPerMonth.bread * 2 * stockMonths;
    expect(flourTarget).toBeGreaterThan(alone * 2);
    expect(econ.getStock('flour')).toBeGreaterThan(flourTarget - 1);
  });

  it('a fallow field is sown again in spring once its soil has recovered', () => {
    const econ = new EconomySystem(9);
    econ.addField('grain');
    const state = econ.getState();
    const replant = simData.agriculture.replantFertility;
    // Fallow (frost-killed or worn out) with soil just good enough to sow.
    state.fields[0] = { crop: null, growth: 0, fertility: replant, plantedDay: null };
    econ.setState(state);
    run(econ, SEASON_TICKS, 0, 3 * SEASON_TICKS); // winter: too cold to sow
    expect(econ.getFields()[0].crop).toBeNull();
    run(econ, 2 * TICKS_PER_DAY, 0, 4 * SEASON_TICKS); // the first days of spring
    expect(econ.getFields()[0].crop).toBe('grain');
  });

  it('sown fields count as grain production in the forecast', () => {
    const econ = new EconomySystem(8);
    expect(econ.getProductionPerMonth().get('grain') ?? 0).toBe(0);
    econ.addField('grain');
    econ.addField('grain');
    const two = econ.getProductionPerMonth().get('grain') ?? 0;
    expect(two).toBeGreaterThan(0);
    econ.addField('grain');
    // Each field's share scales with its own (random) fertility.
    const fertility = econ.getFields().map((f) => f.fertility);
    expect(econ.getProductionPerMonth().get('grain')).toBeCloseTo(
      (two * fertility.reduce((a, b) => a + b, 0)) / (fertility[0] + fertility[1]),
    );
  });

  it('households eat bread at the demand rate and leave the grain for the mill', () => {
    // Calories come from the settlement's food pool; the economy used to eat every
    // edible stock as well, so bread, flour and grain never stayed above zero.
    const econ = new EconomySystem(
      10,
      new Map([
        ['grain', 100],
        ['bread', 100],
      ]),
    );
    run(econ, 1, 30); // tick 0 is a day boundary: exactly one daily step, in spring
    const spoil = (id: string): number => simData.items.find((t) => t.id === id)!.spoilagePerDay[0]; // spring
    const eaten = (30 * simData.economy.foodDemandPerPersonPerMonth.bread) / 30;
    expect(econ.getStock('grain')).toBeCloseTo(100 * (1 - spoil('grain')), 1);
    expect(econ.getStock('bread')).toBeCloseTo((100 - eaten) * (1 - spoil('bread')), 1);
  });

  it('households want bread and cheese, so the council can see a demand for a bakery and a dairy', () => {
    const demand = new EconomySystem(6).getConsumptionPerMonth(10, false);
    expect(demand.get('bread')).toBeGreaterThan(0);
    expect(demand.get('cheese')).toBeGreaterThan(0);
  });
});

describe('settlement: the settlers bring a mixed herd', () => {
  it('the founding pasture holds the starting herd from data/sim.json, so wool, milk and leather have a source', async () => {
    const { Settlement } = await import('../../src/sim/settlement.js');
    const herd = simData.livestock.startingHerd as Record<string, number>;
    const animals = new Settlement(3).getState().economy.pastures[0].animals;
    for (const [species, count] of Object.entries(herd)) expect(animals.get(species)).toBe(count);
    // A species is a source only if it can breed (a pair) and its product is a recipe input.
    const breeders = Object.keys(herd)
      .filter((s) => herd[s] >= 2)
      .map((s) => simData.livestock.species.find((x) => x.id === s)!);
    expect(breeders.flatMap((s) => s.products)).toEqual(expect.arrayContaining(['wool', 'milk']));
    expect(breeders.some((s) => s.leatherPerSlaughter > 0)).toBe(true);
  });
});
