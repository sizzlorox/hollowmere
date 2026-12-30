import { describe, it, expect } from 'vitest';
import {
  Disasters,
  diseaseCaseFatalityPerDay,
  famineThresholdKg,
  harvestWeather,
  type DisasterType,
  type DisasterOutcome,
} from '../src/sim/disasters.js';
import { Building } from '../src/sim/building.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { NEED_SATISFIED } from '../src/sim/mind-tables.js';
import {
  createNeeds,
  harvestShareOfNeed,
  malnutritionShare,
  NeedsEngine,
  type LifeStageCounts,
} from '../src/sim/needs.js';
import { Position } from '../src/sim/position.js';
import { Settlement } from '../src/sim/settlement.js';
import { campOrigin } from '../src/sim/camp.js';
import { layFireMap } from '../src/sim/town-disasters.js';
import { generateWorld, type Tile, type World } from '../src/sim/worldgen.js';
import simData from '../data/tuning.js';

/** A town on `map`, or on none (its camp then at (0,0)), with nothing but its camp and the finished buildings given. */
function foundTown(seed: number, map: World | undefined, ...sites: Array<[typeId: string, x: number, y: number]>) {
  const town = new Settlement(seed, map);
  const { world } = town.agentView();
  const buildings = sites.map(([typeId, x, y]) => {
    const entity = world.createEntity();
    world.addComponent(entity, Position, { x, y });
    return world.addComponent(entity, Building, { typeId, state: 'active' });
  });
  return { town, buildings };
}

const W = 9;
const H = 9;

/** Build a small world where every tile is configured. */
function makeWorld(): Disasters {
  const d = new Disasters(42, W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const index = y * W + x;
      const wooden = x >= 3 && x <= 5 && y >= 3 && y <= 5;
      const well = x === 4 && y === 4;
      d.configureTile(index, x, y, {
        flammable: wooden,
        material: wooden ? 'wood' : 'stone',
        hasWell: well,
        hasBuilding: wooden,
      });
    }
  }
  return d;
}

function baseInputs(
  overrides: Partial<Parameters<Disasters['advanceDay']>[0]> = {},
): Parameters<Disasters['advanceDay']>[0] {
  return {
    tick: 0,
    dayOfYear: 100, // summer
    season: 1,
    temperature: 20,
    precipitation: 0,
    wind: { dx: 0, dy: 0 },
    foodStockKg: 1000,
    population: 50,
    herdSize: 20,
    cropAcres: 10,
    wolfPop: 4,
    hasHealer: false,
    hasQuarantine: false,
    hasMigrant: false,
    flood: null,
    malnutrition: 0,
    crowding: 0,
    ...overrides,
  };
}

function eventTypes(outcome: DisasterOutcome): DisasterType[] {
  return outcome.events.map((e) => e.type);
}

describe('disasters: a building far from the camp', () => {
  const FAR = 30;

  it('catches fire and passes it to the wooden house next door, not to the one across the fields', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const {
        town,
        buildings: [house, neighbour, apart],
      } = foundTown(
        seed,
        undefined,
        ['woodenHouse', FAR, FAR],
        ['woodenHouse', FAR + 2, FAR],
        ['woodenHouse', FAR, FAR + 12],
      );
      const event = town.strikeDisaster('fire', { x: 0, y: 0 });
      expect(event).toMatchObject({ x: FAR, y: FAR });
      expect(house!.state).toBe('damaged');
      expect(neighbour!.state).toBe('active');

      let worst = 1;
      const burning = new Set<string>();
      for (let day = 0; day < 10; day++) {
        for (let i = 0; i < TICKS_PER_DAY; i++) town.tick();
        worst = Math.min(worst, neighbour!.condition);
        for (const { x, y } of town.getBurningTiles()) burning.add(`${x},${y}`);
      }
      expect(worst, `seed ${seed}`).toBeLessThanOrEqual(0.2);
      expect(
        [...burning].some((tile) => tile.startsWith(`${FAR + 2},`)),
        `seed ${seed}: ${[...burning].join(' ')}`,
      ).toBe(true);
      expect(apart!.condition, `seed ${seed}`).toBeGreaterThan(0.2);
    }
  }, 60_000);

  it.each([
    [FAR, 0],
    [-FAR, -FAR],
  ])(
    'is struck by natural fire at %i,%i',
    (x, y) => {
      const {
        town,
        buildings: [house],
      } = foundTown(3, undefined, ['woodenHouse', x, y]);
      layFireMap(town);
      const tiles = new Set(house!.footprint.map((f) => `${x + f.dx},${y + f.dy}`));
      let struck = false;
      for (let day = 1; day <= 400_000 && !struck; day++) {
        const { effects } = town.disasters.advanceDay(baseInputs({ tick: day * TICKS_PER_DAY }));
        struck = effects.some((e) => {
          const at = town.disasterToWorld(e.x, e.y);
          return e.kind === 'burnBuilding' && tiles.has(`${at.x},${at.y}`);
        });
      }
      expect(struck).toBe(true);
    },
    60_000,
  );

  it('is battered by a storm like any other', () => {
    const {
      town,
      buildings: [near, far],
    } = foundTown(1, undefined, ['woodenHouse', -5, 2], ['woodenHouse', FAR, FAR]);
    town.strikeDisaster('storm', { x: 0, y: 0 });
    expect(far!.condition).toBeLessThan(1);
    expect(far!.condition).toBe(near!.condition);
  });
});

describe('disasters: floods come from the river', () => {
  const SIZE = 64;
  /** The camp stands in the middle of the map. */
  const MIDDLE = SIZE / 2;

  /** Grass with water down column `at`; level unless `elevation` says otherwise. */
  function valley(water: 'river' | 'lake', at: number, elevation = (_x: number): number => 0.5): World {
    const tiles: Tile[] = [];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        tiles.push({
          x,
          y,
          elevation: elevation(x),
          terrain: x === at ? 'water' : 'grass',
          river: x === at && water === 'river',
          lake: x === at && water === 'lake',
          fertility: 0.8,
          moisture: 0.5,
          forestDensity: 0,
          forestAge: 0,
          deposit: 'none',
          meadow: false,
          wildFood: false,
        });
      }
    }
    return {
      seed: 1,
      width: SIZE,
      height: SIZE,
      tiles,
      getTile: (x, y) => (x < 0 || y < 0 || x >= SIZE || y >= SIZE ? undefined : tiles[y * SIZE + x]),
    };
  }

  /** The disasters' day over and over, in the spring: what struck each day,
   *  and what it left of the buildings, mended every morning. */
  function springDays({ town, buildings }: ReturnType<typeof foundTown>, days: number) {
    const daily = town.systems.with('onDay').find((s) => s.name === 'disasters-day')!;
    const people = town.state.population;
    const log: Array<{ types: DisasterType[]; conditions: number[] }> = [];
    for (let day = 0; day < days; day++) {
      town.state.population = people;
      for (const b of buildings) Object.assign(b, { state: 'active', condition: 1 });
      const before = town.disasterEvents.length;
      daily.onDay(town.buildContext(true));
      log.push({
        types: town.disasterEvents.slice(before).map((e) => e.type),
        conditions: buildings.map((b) => b.condition),
      });
    }
    return log;
  }

  it('a river in flood wears the house on its bank and leaves the one up the valley alone', () => {
    const founded = foundTown(
      1,
      valley('river', MIDDLE + 10),
      ['woodenHouse', MIDDLE + 7, 20],
      ['woodenHouse', MIDDLE - 12, 20],
    );
    const floods = springDays(founded, 12_000).filter(
      (d) => d.types.includes('flood') && !d.types.includes('storm') && !d.types.includes('fire'),
    );
    expect(floods.length).toBeGreaterThan(3);
    for (const {
      conditions: [bank, upTheValley],
    } of floods) {
      expect(bank).toBeLessThan(1);
      expect(upTheValley).toBe(1);
    }
    // The event names a tile of the house that went under.
    const { x, y } = founded.town.disasterEvents.find((e) => e.type === 'flood')!;
    expect(founded.buildings[0]!.footprint.map((f) => `${MIDDLE + 7 + f.dx},${20 + f.dy}`)).toContain(`${x},${y}`);
  }, 60_000);

  it.each([
    ['whose river runs far off', valley('river', MIDDLE + 30)],
    ['by a lake', valley('lake', MIDDLE + 10)],
    ['on a bluff above the river', valley('river', MIDDLE + 10, (x) => (x === MIDDLE + 10 ? 0.4 : 0.5))],
  ])(
    'a town %s is never flooded',
    (_where, map) => {
      const days = springDays(foundTown(3, map, ['woodenHouse', MIDDLE + 7, 20], ['field', MIDDLE + 7, 30]), 12_000);
      expect(days.some((d) => d.types.includes('storm'))).toBe(true);
      expect(days.filter((d) => d.types.includes('flood'))).toEqual([]);
    },
    60_000,
  );

  /** The share of the crop a forced flood takes from a town with these fields. */
  const cropTaken = (...fields: Array<[x: number, y: number]>): number => {
    const { town } = foundTown(
      1,
      valley('river', MIDDLE + 10),
      ...fields.map(([x, y]): [string, number, number] => ['field', x, y]),
    );
    for (const _ of fields) town.economy.addField('grain');
    town.strikeDisaster('flood', { x: MIDDLE, y: MIDDLE });
    return 1 - town.getState().disasters.standingCrop!;
  };

  it('takes its share of the crop from the fields under water only', () => {
    const [wet, wetToo, dry, dryToo]: Array<[number, number]> = [
      [MIDDLE + 6, 10],
      [MIDDLE + 6, 40],
      [MIDDLE - 12, 10],
      [MIDDLE - 12, 40],
    ];
    const whole = cropTaken(wet, wetToo);
    expect(whole).toBeGreaterThan(0.1);
    expect(cropTaken(wet, dry)).toBeCloseTo(whole / 2, 9);
    expect(cropTaken(dry, dryToo)).toBe(0);
  });

  // Seed 45 has a river one tile from its camp, seed 14 none within 89.
  it.each([
    [45, true],
    [14, false],
  ])('on the generated map of seed %i, a flood reaching the camp ground is %s', (seed, reached) => {
    const map = generateWorld(seed);
    const { x, y } = campOrigin(map);
    const {
      town,
      buildings: [house],
    } = foundTown(seed, map, ['woodenHouse', x - 1, y - 1]);
    town.strikeDisaster('flood', { x, y });
    expect(house!.condition < 1).toBe(reached);
  });
});

describe('disasters: fire spread and bucket lines', () => {
  it('spreads fire to flammable wooden neighbours', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    const outcome = d.advanceDay(baseInputs());
    expect(eventTypes(outcome)).toContain('fire');
    const ignites = outcome.effects.filter((e) => e.kind === 'ignite');
    expect(ignites.length).toBeGreaterThan(0);
  });

  it('does not spread to stone neighbours', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    d.ignite(0, 'forced');
    const outcome = d.advanceDay(baseInputs());
    const ignites = outcome.effects.filter((e) => e.kind === 'ignite');
    expect(ignites.length).toBe(0);
  });

  it('bucket lines from a well extinguish a burning tile', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    // One burning wood tile with the well adjacent; stone surroundings
    // prevent spread so the well can extinguish it.
    d.configureTile(4 * W + 4, 4, 4, { flammable: true, material: 'wood', hasWell: false, hasBuilding: true });
    d.configureTile(3 * W + 4, 3, 4, { flammable: false, material: 'stone', hasWell: true, hasBuilding: false });
    d.ignite(4 * W + 4, 'hearth');

    let burning = 1;
    let days = 0;
    while (burning > 0 && days < 12) {
      const outcome = d.advanceDay(baseInputs());
      burning = outcome.burning.size;
      days += 1;
    }
    expect(burning).toBe(0);
  });

  it('burns out after burnDurationDays even without a well', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: true,
          material: 'wood',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    d.ignite(4 * W + 4, 'hearth');
    let burning = 1;
    let days = 0;
    while (burning > 0 && days < 20) {
      const outcome = d.advanceDay(baseInputs());
      burning = outcome.burning.size;
      days += 1;
    }
    expect(burning).toBe(0);
    expect(days).toBeGreaterThan(0);
  });

  it('is deterministic for a fixed seed', () => {
    const a = makeWorld();
    a.ignite(4 * W + 4, 'hearth');
    const oa = a.advanceDay(baseInputs());

    const b = makeWorld();
    b.ignite(4 * W + 4, 'hearth');
    const ob = b.advanceDay(baseInputs());

    expect(oa.events).toEqual(ob.events);
    expect([...oa.burning.keys()].sort()).toEqual([...ob.burning.keys()].sort());
  });
});

describe('disasters: each type is triggerable', () => {
  const types: DisasterType[] = [
    'fire',
    'disease',
    'famine',
    'cold',
    'storm',
    'flood',
    'wolf',
    'blight',
    'livestock',
    'accident',
  ];

  for (const type of types) {
    it(`triggers ${type}`, () => {
      const d = makeWorld();
      d.trigger(type, { x: 4, y: 4, severity: 0.5 });
      const outcome = d.advanceDay(baseInputs());
      expect(outcome.events.some((e) => e.type === type)).toBe(true);
      if (type !== 'disease') {
        // Disease arrives with no tile position (seedDisease logs x/y null).
        expect(outcome.events.some((e) => e.x === 4 && e.y === 4)).toBe(true);
      }
    });
  }

  // A town-wide disaster strikes no one tile: it must not claim tile (0,0),
  // or the chronicle's click-to-jump flies the camera to the map corner.
  it('a natural wolf attack carries no tile, not (0,0)', () => {
    const d = makeWorld();
    const wolves = [];
    for (let day = 0; day < 40_000 && wolves.length === 0; day++) {
      const out = d.advanceDay(baseInputs({ tick: day * 1440, wolfPop: 99 }));
      wolves.push(...out.events.filter((e) => e.type === 'wolf'));
    }
    expect(wolves.length).toBeGreaterThan(0);
    for (const e of wolves) expect([e.x, e.y]).toEqual([null, null]);
  });

  it('fire trigger ignites a flammable tile', () => {
    const d = makeWorld();
    d.trigger('fire', { x: 4, y: 4, severity: 0.5 });
    expect(d.isBurning(4 * W + 4)).toBe(true);
  });

  it('fire trigger on a non-flammable tile does not ignite but still logs', () => {
    const d = makeWorld();
    d.trigger('fire', { x: 0, y: 0, severity: 0.5 });
    expect(d.isBurning(0)).toBe(false);
    const outcome = d.advanceDay(baseInputs());
    expect(outcome.events.some((e) => e.type === 'fire')).toBe(true);
  });
});

describe('disasters: a cold snap is survived at home by the fire', () => {
  /** Warmth after sitting out a whole forced snap at home, in a half-worn coat. */
  const afterTheSnap = (homeFirewood: boolean): number => {
    const { snapTemperatureC, snapDays } = simData.disasters.cold;
    const needs = createNeeds();
    const inputs = {
      temperature: snapTemperatureC,
      sheltered: true,
      homeFirewood,
      clothingCondition: 0.5,
      ate: true,
      drank: true,
      slept: true,
      socialized: true,
      feltSafe: true,
      feltPurposeful: true,
      ageYears: 30,
    };
    new NeedsEngine().update(needs, inputs, snapDays * TICKS_PER_DAY);
    return needs.warmth;
  };

  it('a lit hearth keeps a villager from harm, but not as warm as on a winter day', () => {
    // Someone who came in already chilled lasts it out too.
    const lost = 1 - afterTheSnap(true);
    expect(lost).toBeGreaterThan(0);
    expect(NEED_SATISFIED - lost).toBeGreaterThan(simData.needs.critical.warmth);
  });

  it('a home with no fire freezes', () => {
    expect(afterTheSnap(false)).toBe(0);
  });
});

describe('disasters: famine is the town running out of food', () => {
  const famineDays = (inputs: Parameters<Disasters['advanceDay']>[0], days: number): number => {
    const d = makeWorld();
    let n = 0;
    for (let day = 0; day < days; day++) {
      const out = d.advanceDay({ ...inputs, tick: day * 1440 });
      n += out.events.filter((e) => e.type === 'famine').length;
    }
    return n;
  };

  it('scales with the size of the town: the same store is a famine for 200 people, not for 5', () => {
    // Just under the line for 200 people is 40x the line for 5.
    const store = famineThresholdKg(200) * 0.9;
    expect(famineThresholdKg(5)).toBeLessThan(store);
    expect(famineThresholdKg(200)).toBeCloseTo(200 * famineThresholdKg(1), 6);
    expect(famineDays(baseInputs({ population: 200, foodStockKg: store }), 1)).toBe(1);
    expect(famineDays(baseInputs({ population: 5, foodStockKg: store }), 1)).toBe(0);
  });

  it('is one event per episode, not one a day', () => {
    expect(famineDays(baseInputs({ population: 200, foodStockKg: 100 }), 30)).toBe(1);
  });

  it('isFamine holds from the day food falls below the line until it is back above it', () => {
    const d = makeWorld();
    expect(d.isFamine()).toBe(false);
    d.advanceDay(baseInputs({ population: 200, foodStockKg: 100 }));
    expect(d.isFamine()).toBe(true);
    d.advanceDay(baseInputs({ population: 200, foodStockKg: 50 }));
    expect(d.isFamine()).toBe(true);
    d.advanceDay(baseInputs({ population: 200, foodStockKg: famineThresholdKg(200) * 2 }));
    expect(d.isFamine()).toBe(false);
  });

  it('a new famine is declared only after food recovers above the line', () => {
    const d = makeWorld();
    const famines = (food: number) =>
      d.advanceDay(baseInputs({ population: 200, foodStockKg: food })).events.filter((e) => e.type === 'famine').length;
    expect(famines(100)).toBe(1);
    expect(famines(50)).toBe(0);
    expect(famines(famineThresholdKg(200) * 2)).toBe(0);
    expect(famines(100)).toBe(1);
  });

  it('does not take food from a town that is already starving', () => {
    const d = makeWorld();
    const out = d.advanceDay(baseInputs({ population: 200, foodStockKg: 100 }));
    expect(out.events.some((e) => e.type === 'famine')).toBe(true);
    expect(out.effects.filter((e) => e.kind === 'foodLoss')).toEqual([]);
  });
});

describe('disasters: harvest weather', () => {
  const years = 2000;
  const run = (seed: number) => Array.from({ length: years }, (_, y) => harvestWeather(seed, y));

  it('is deterministic for a seed and year, and differs between seeds', () => {
    expect(run(7)).toEqual(run(7));
    expect(run(7).map((h) => h.factor)).not.toEqual(run(8).map((h) => h.factor));
  });

  it('mostly gives a normal harvest, but some years fail badly', () => {
    const h = run(3);
    const failed = h.filter((x) => x.failed);
    const share = failed.length / years;
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.25);
    for (const x of failed) expect(x.factor).toBeLessThan(0.6);
    for (const x of h.filter((y) => !y.failed)) {
      expect(x.factor).toBeGreaterThanOrEqual(0.9);
      expect(x.factor).toBeLessThanOrEqual(1.1);
    }
  });

  it('runs in spells: a failed year makes the next one more likely to fail', () => {
    const h = run(11);
    let afterBad = 0;
    let badAfterBad = 0;
    for (let y = 1; y < years; y++) {
      if (h[y - 1]!.failed) {
        afterBad += 1;
        if (h[y]!.failed) badAfterBad += 1;
      }
    }
    const base = h.filter((x) => x.failed).length / years;
    expect(badAfterBad / afterBad).toBeGreaterThan(base * 2);
  });
});

// BRIEF "Recovery": collapse must be possible; a town that loses half its
// people should usually recover slowly, but not always. Rationing stops
// starvation once the survivors eat at least rationSafeShare, so if a
// famished town's own hands could still bring in that much in a failed year,
// every famine would end at a floor and no town would ever die out (docs
// 24-final, 29: 0 collapsed). These pin the shipped tuning (data/sim.json).
describe('famine: a failed-harvest spell can empty a town, a good year lets it recover', () => {
  const s = simData.settlement;
  const [failedLo, failedHi] = simData.disasters.famine.failedHarvestYield;
  /** A grown town and a young one (more infants and children per hand). */
  const towns: Record<string, LifeStageCounts> = {
    grown: { infant: 8, child: 25, adult: 55, elder: 12 },
    young: { infant: 15, child: 30, adult: 50, elder: 5 },
  };
  const share = (stages: LifeStageCounts, famine: boolean, harvestFactor: number): number =>
    harvestShareOfNeed(
      {
        stages,
        famine,
        harvestFactor,
        yieldPerFieldKg: s.farmYieldPerYear,
        foodPerPersonPerYearKg: s.foodPerPersonPerDay * 360,
      },
      s.harvestLabour,
    );

  it.each(Object.entries(towns))('a fed %s town at the poorest normal harvest feeds itself full meals', (_, stages) => {
    expect(share(stages, false, 0.9)).toBeGreaterThanOrEqual(1);
  });

  it.each(Object.entries(towns))(
    'a famished %s town gets back above half rations on a normal harvest: it can recover',
    (_, stages) => {
      expect(share(stages, true, 0.9)).toBeGreaterThan(s.rationSafeShare);
    },
  );

  // "Usually recover, but not always". A town that is already starving when
  // the harvest fails has no floor in an average failed year: hunger keeps
  // thinning it until a good year comes, so a long spell can empty it (balance
  // runs at 2 workers per field with half-strength famine hands bottomed out
  // at 12 people and climbed back: never a collapse). The mildest failed
  // years still leave it a floor, so not every failed spell is a death sentence.
  const averageFailedYear = (failedLo + failedHi) / 2;

  it.each(Object.entries(towns))(
    'a famished %s town cannot feed itself half rations in an average failed year: no floor',
    (_, stages) => {
      expect(share(stages, true, averageFailedYear)).toBeLessThan(s.rationSafeShare);
    },
  );

  it('a famished grown town still finds half rations in the mildest failed year', () => {
    expect(share(towns.grown!, true, failedHi)).toBeGreaterThan(s.rationSafeShare);
  });

  // Disease is "worse with malnutrition" (BRIEF). A rationing town is never
  // down to an empty store, so malnutrition must come from what it eats.
  it('a town rationed to a third of its meals is malnourished, though its store is not empty', () => {
    const need = 100 * s.foodPerPersonPerDay;
    const food = (need * 90) / 3; // a third of full meals for the 90 days to the harvest
    expect(food).toBeGreaterThan(need);
    expect(malnutritionShare(food, need, 90)).toBeCloseTo(2 / 3, 9);
    expect(malnutritionShare(need * 400, need, 90)).toBe(0);
    expect(malnutritionShare(0, need, 90)).toBe(1);
  });

  it('a malnourished village dies of disease more often than a fed one', () => {
    const fed = diseaseCaseFatalityPerDay(0);
    expect(fed).toBe(simData.disasters.disease.caseFatalityPerDay);
    expect(diseaseCaseFatalityPerDay(0.5)).toBeGreaterThan(fed);
    expect(diseaseCaseFatalityPerDay(1)).toBeGreaterThan(diseaseCaseFatalityPerDay(0.5));
    expect(diseaseCaseFatalityPerDay(2)).toBe(diseaseCaseFatalityPerDay(1));
  });

  // The town's chores take a fixed few hands (harvestLabour.choreHands), so
  // a grown town's share hardly depends on its size, but a remnant's does: a
  // famished handful has almost nothing left for the fields (an Allee effect).
  it('hardly depends on the size of a grown town, but a famished remnant of the same make-up gets less', () => {
    const tenTimes = { infant: 80, child: 250, adult: 550, elder: 120 };
    const grown = share(towns.grown!, true, 0.3);
    expect(share(tenTimes, true, 0.3)).toBeGreaterThanOrEqual(grown);
    expect(share(tenTimes, true, 0.3)).toBeLessThan(grown * 1.03);
    const remnant = { infant: 0, child: 1, adult: 2, elder: 0 };
    expect(share(remnant, true, 0.3)).toBeLessThan(
      0.6 * share({ infant: 0, child: 10, adult: 20, elder: 0 }, true, 0.3),
    );
    expect(share({ infant: 3, child: 0, adult: 0, elder: 0 }, false, 1)).toBe(0);
  });
});

describe('disasters: blight, storms and floods damage the standing crop, not the store', () => {
  const growingSeason = (d: Disasters, days: number, season: number) => {
    const shares: number[] = [];
    for (let day = 0; day < days; day++) {
      const out = d.advanceDay(
        baseInputs({
          tick: day * 1440,
          season,
          cropAcres: 40,
          flood: { x: 4, y: 4, fieldShare: 1 },
          precipitation: 10,
        }),
      );
      for (const e of out.effects) if (e.kind === 'cropLoss') shares.push(e.amount);
    }
    return shares;
  };

  it("a crop loss is a share of this year's crop, and the harvest brings in only what is left", () => {
    const d = makeWorld();
    const shares = growingSeason(d, 270, 1);
    expect(shares.length).toBeGreaterThan(0);
    for (const s of shares) {
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    const left = shares.reduce((acc, s) => acc * (1 - s), 1);
    expect(d.harvest(0).factor).toBeCloseTo(harvestWeather(42, 0).factor * left, 9);
  });

  it("the field starts clean after the harvest: next year is untouched by this year's blight", () => {
    const d = makeWorld();
    growingSeason(d, 270, 1);
    d.harvest(0);
    expect(d.harvest(1).factor).toBeCloseTo(harvestWeather(42, 1).factor, 9);
  });

  it('there is no standing crop in winter to damage', () => {
    const d = makeWorld();
    expect(growingSeason(d, 270, 3)).toEqual([]);
    expect(d.harvest(0).factor).toBeCloseTo(harvestWeather(42, 0).factor, 9);
  });

  it('the damaged crop survives save and load', () => {
    const d = makeWorld();
    growingSeason(d, 270, 1);
    const copy = makeWorld();
    copy.setState(d.getState());
    expect(copy.harvest(0).factor).toBeCloseTo(d.harvest(0).factor, 9);
  });
});

describe('disasters: SIR disease dynamics', () => {
  it('infects a population and becomes active', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    d.seedDisease(5);
    const inputs = baseInputs({ population: 100, hasHealer: false, hasQuarantine: false });
    let infectedSeen = 0;
    for (let day = 0; day < 60; day++) {
      const outcome = d.advanceDay({ ...inputs, tick: day * 1440, dayOfYear: day % 360 });
      if (outcome.events.some((e) => e.type === 'disease')) infectedSeen += 1;
    }
    expect(infectedSeen).toBeGreaterThan(0);
  });
});

describe('disasters: save/load round-trip', () => {
  it('preserves burning state', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    d.advanceDay(baseInputs());
    const state = d.getState();

    const d2 = new Disasters(42, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const wooden = x >= 3 && x <= 5 && y >= 3 && y <= 5;
        d2.configureTile(y * W + x, x, y, {
          flammable: wooden,
          material: wooden ? 'wood' : 'stone',
          hasWell: x === 4 && y === 4,
          hasBuilding: wooden,
        });
      }
    }
    d2.setState(state);
    const stillBurning: number[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (d2.isBurning(y * W + x)) stillBurning.push(y * W + x);
      }
    }
    expect(stillBurning.sort((a, b) => a - b)).toEqual(
      [...state.burning].map(([index]) => index).sort((a, b) => a - b),
    );
  });
  it('preserves disease SIR compartments above one person across save/load', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    const inputs = baseInputs({ population: 100 });
    // Seed an outbreak and run it long enough for the SIR compartments to exceed
    // one person: these are counts (susceptible = population - infected), not
    // fractions bounded to [0, 1], so legitimate save state can be above 1.
    d.seedDisease(1);
    for (let day = 0; day < 40; day++) {
      d.advanceDay({ ...inputs, tick: day * 1440, dayOfYear: day % 360 });
    }
    const state = d.getState();
    expect(state.infected).toBeGreaterThan(1);
    expect(state.susceptible).toBeGreaterThan(1);

    const d2 = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d2.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    d2.setState(state);
    const restored = d2.getState();
    expect(restored.susceptible).toBe(state.susceptible);
    expect(restored.infected).toBe(state.infected);
    expect(restored.recovered).toBe(state.recovered);
    expect(restored.diseaseActive).toBe(state.diseaseActive);
  });
});
describe('disasters: event isolation and input validation', () => {
  it('does not leak previous days events into the next advanceDay outcome', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    const day1 = d.advanceDay(baseInputs());
    const day1Events = day1.events;
    const day1Count = day1Events.length;

    d.advanceDay(baseInputs({ tick: 1440, dayOfYear: 101 }));

    // The day-1 snapshot must not grow when day 2 advances.
    expect(day1Events.length).toBe(day1Count);
    // Day 2's outcome must not contain day 1's fire events.
    const day2 = d.advanceDay(baseInputs({ tick: 2880, dayOfYear: 102 }));
    expect(day2.events.some((e) => e.description.includes('(4,4)'))).toBe(false);
  });

  it('spreads fire at most one hop per day (no same-day cascade)', () => {
    const d = new Disasters(1, W, H);
    // One-tile-wide wood corridor along y=4; ignite the left end.
    for (let x = 0; x < W; x++) {
      d.configureTile(4 * W + x, x, 4, {
        flammable: true,
        material: 'wood',
        hasWell: false,
        hasBuilding: true,
      });
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (y !== 4) {
          d.configureTile(y * W + x, x, y, {
            flammable: false,
            material: 'stone',
            hasWell: false,
            hasBuilding: false,
          });
        }
      }
    }
    d.ignite(4 * W + 0, 'hearth');
    const outcome = d.advanceDay(baseInputs());

    // Only direct neighbours (x=1) may ignite on day 1; nothing 2+ hops away.
    const farIgnites = outcome.effects.filter((e) => e.kind === 'ignite' && e.x >= 2);
    expect(farIgnites.length).toBe(0);
  });

  it('setState rejects out-of-bounds burning indices instead of crashing later', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }

    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [[9999, 2]],
        burnt: [],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();

    // After a rejected restore, the world is unchanged and safe to advance.
    expect(d.isBurning(9999)).toBe(false);
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejection leaves the world unchanged (atomic restore)', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth'); // (3, 3), wooden
    d.ignite(40, 'hearth'); // (4, 4), wooden well
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    // A valid burning entry followed by an out-of-bounds one must reject and
    // not partially apply.
    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [
          [3, 3],
          [9999, 1],
        ],
        burnt: [],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();
    expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
    expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);

    // An out-of-bounds burnt index after valid entries must also reject cleanly.
    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [[3, 2]],
        burnt: [1, 9999],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();
    expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
    expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);

    // World is still safe to advance after a rejected restore.
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejects NaN and non-integer burning indices, leaving the world unchanged', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth');
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    for (const bad of [
      [NaN, 3],
      [3.5, 3],
      [-0.5, 3],
      [81, 3],
    ] as [number, number][]) {
      expect(() =>
        d.setState({
          rng: [1, 2, 3, 4],
          burning: [bad],
          burnt: [],
          susceptible: 0,
          infected: 0,
          recovered: 0,
          diseaseActive: false,
          famineActive: false,
          coldActive: false,
        }),
      ).toThrow();
      expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
      expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);
    }
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejects NaN and non-finite burning days, leaving the world unchanged', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth');
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    for (const bad of [
      [3, NaN],
      [3, Infinity],
      [3, -Infinity],
    ] as [number, number][]) {
      expect(() =>
        d.setState({
          rng: [1, 2, 3, 4],
          burning: [bad],
          burnt: [],
          susceptible: 0,
          infected: 0,
          recovered: 0,
          diseaseActive: false,
          famineActive: false,
          coldActive: false,
        }),
      ).toThrow();
      expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
      expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);
    }
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState does not leave NaN SIR compartments after restore', () => {
    const d = makeWorld();
    d.setState({
      rng: [1, 2, 3, 4],
      burning: [],
      burnt: [],
      susceptible: NaN,
      infected: Infinity,
      recovered: -Infinity,
      diseaseActive: false,
      famineActive: false,
      coldActive: false,
    });
    const s = d.getState();
    expect(s.susceptible).toBe(0);
    expect(s.infected).toBe(1);
    expect(s.recovered).toBe(0);
  });
});
