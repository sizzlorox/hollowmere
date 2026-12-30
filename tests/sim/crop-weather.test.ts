/**
 * BRIEF: crops have "growth driven by temperature and moisture, frost risk,
 * harvest labour". The grain fields used to grow by a fixed factor per season,
 * brought in a full crop in a failed year (queue manual:ac80c7b8) and cut
 * themselves the day they ripened.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Climate } from '../../src/sim/climate.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { cropGrowthShare } from '../../src/sim/crop-growth.js';
import { harvestWeather } from '../../src/sim/disasters.js';
import { EconomySystem, FULL_TABLE, HARVEST_MINUTES, type Farming, type TownTable } from '../../src/sim/economy.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Settlement } from '../../src/sim/settlement.js';
import { townTable } from '../../src/sim/systems/food.js';
import { fastForward, init, load, save, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import simData from '../../data/tuning.js';

const DAYS_PER_YEAR = TICKS_PER_YEAR / TICKS_PER_DAY;
const SEASON_DAYS = DAYS_PER_YEAR / 4;
const AUTUMN_DAY = 2 * SEASON_DAYS;
const SOWN_DAY = 60;
const YIELD_KG = simData.agriculture.fieldYieldKg;
const PEOPLE = 200; // enough to want every field's grain

/** Economy with a mill, a bakery and `fields` grain fields as given. */
function farm(farming: Farming, field: { growth: number; plantedDay: number | null }, fields = 1): EconomySystem {
  const econ = new EconomySystem(3);
  econ.addBuilding('mill');
  econ.addBuilding('bakery');
  for (let i = 0; i < fields; i++) econ.addField('grain');
  econ.setState({ ...econ.getState(), fields: econ.getFields().map((f) => ({ ...f, ...field, fertility: 1 })) });
  econ.farmedBy(farming);
  // Nobody is at the mill, so the grain stays where it can be counted.
  econ.staffedBy(() => 0);
  return econ;
}

/** Run minute by minute over days [from, to). */
function run(
  econ: EconomySystem,
  from: number,
  to: number,
  table: TownTable = FULL_TABLE,
  each?: (day: number) => void,
): void {
  for (let t = from * TICKS_PER_DAY; t < to * TICKS_PER_DAY; t++) {
    const day = Math.floor(t / TICKS_PER_DAY);
    econ.tick(t, Math.floor((day % DAYS_PER_YEAR) / SEASON_DAYS), PEOPLE, t % TICKS_PER_DAY === 0, 0, table);
    if (t % TICKS_PER_DAY === TICKS_PER_DAY - 1) each?.(day);
  }
}

/** A year with the seasons `warmer` degrees off the usual curve and `soilMm` of water in the ground. */
function yearOf(warmer: number, soilMm: number, hands = 1): Farming & { day: number } {
  const temperature = (day: number): number => 6 + 12 * Math.cos((2 * Math.PI * (day - 135)) / DAYS_PER_YEAR) + warmer;
  return {
    day: 0,
    growthShare() {
      return cropGrowthShare(temperature(this.day), soilMm);
    },
    frost() {
      return temperature(this.day) <= 0;
    },
    handsOn: () => hands,
  };
}

/** Sow on day 60 and farm to the year's end: the day the grain came in, and how much. */
function farmYear(year: Farming & { day: number }): {
  harvestDay: number | null;
  grainKg: number;
  growthMidsummer: number;
} {
  const econ = farm(year, { growth: 0, plantedDay: SOWN_DAY });
  let harvestDay: number | null = null;
  let grainKg = 0;
  let growthMidsummer = 0;
  for (let day = SOWN_DAY; day < DAYS_PER_YEAR; day++) {
    year.day = day;
    run(econ, day, day + 1);
    if (day === 135) growthMidsummer = econ.getFields()[0].growth;
    if (harvestDay === null && econ.getStock('grain') > 0) {
      harvestDay = day;
      grainKg = econ.getStock('grain');
    }
  }
  return { harvestDay, grainKg, growthMidsummer };
}

describe('a crop grows by the warmth and water it gets', () => {
  it('not at all in the cold or in dust, and no faster in a heatwave or a bog', () => {
    expect(cropGrowthShare(simData.climate.growingDegreeBase, 100)).toBe(0);
    expect(cropGrowthShare(-10, 100)).toBe(0);
    expect(cropGrowthShare(20, 0)).toBe(0);
    expect(cropGrowthShare(20, 100)).toBe(1);
    expect(cropGrowthShare(34, 1000)).toBe(1);
  });

  it('warmth and water each speed it up', () => {
    expect(cropGrowthShare(12, 100)).toBeGreaterThan(cropGrowthShare(8, 100));
    expect(cropGrowthShare(20, 8)).toBeGreaterThan(cropGrowthShare(20, 4));
  });

  it('a warm wet year brings the grain in; a cold dry one ripens late and loses it to the frost', () => {
    const good = farmYear(yearOf(1, 100));
    const bad = farmYear(yearOf(-3, 6));
    expect(good.growthMidsummer).toBeGreaterThan(1.5 * bad.growthMidsummer);
    expect(bad.growthMidsummer).toBeGreaterThan(0);
    expect(good.harvestDay).toBeLessThan(AUTUMN_DAY + 21);
    expect(good.grainKg).toBeGreaterThan(0.95 * YIELD_KG);
    expect(bad).toMatchObject({ harvestDay: null, grainKg: 0 });
  });

  it('a middling year comes in too, only later', () => {
    const good = farmYear(yearOf(1, 100));
    const middling = farmYear(yearOf(-1, 11));
    expect(middling.harvestDay).toBeGreaterThan(good.harvestDay! + 5);
    expect(middling.grainKg).toBeGreaterThan(0.95 * YIELD_KG);
  });
});

describe('a failed harvest fails in the grain fields too', () => {
  const ripe = { growth: 1, plantedDay: SOWN_DAY };

  it('the fields bring in the share of a crop the season left', () => {
    const cut = (cropShare: number): number => {
      const econ = farm({ growthShare: () => 1, frost: () => false, handsOn: () => 2 }, ripe, 10);
      run(econ, AUTUMN_DAY, AUTUMN_DAY + 1, { ...FULL_TABLE, cropShare: () => cropShare });
      return econ.getStock('grain');
    };
    expect(cut(1)).toBeGreaterThan(9.9 * YIELD_KG);
    expect(cut(0.25)).toBeCloseTo(cut(1) / 4, 0);
  });

  it("the share is the year's weather, less what storms and blight took", () => {
    const s = new Settlement(45);
    const at = (year: number): number => {
      s.setState({
        ...s.getState(),
        tickCount: year * TICKS_PER_YEAR + AUTUMN_DAY * TICKS_PER_DAY,
        year,
        month: 6,
        dayOfMonth: 0,
        season: 2,
      });
      return townTable(s.buildContext()).cropShare();
    };
    expect(harvestWeather(45, 9).failed).toBe(true);
    expect(at(8)).toBeCloseTo(harvestWeather(45, 8).factor, 9);
    expect(at(9)).toBeCloseTo(harvestWeather(45, 9).factor, 9);
    s.disasters.setState({ ...s.disasters.getState(), standingCrop: 0.5 });
    expect(townTable(s.buildContext()).cropShare()).toBeCloseTo(harvestWeather(45, 9).factor / 2, 9);
  });
});

describe('a ripe field is cut by the people at work on it', () => {
  const ripe = { growth: 1, plantedDay: SOWN_DAY };
  const still = { growthShare: () => 1, frost: () => false };

  it('takes harvestLabourPerField days of work, half as long with two on it', () => {
    const minutes = (hands: number): number => {
      const econ = farm({ ...still, handsOn: () => hands }, ripe);
      let t = AUTUMN_DAY * TICKS_PER_DAY + 1;
      const from = t;
      for (; econ.getStock('grain') === 0 && t < from + 10 * TICKS_PER_DAY; t++)
        econ.tick(t, 2, PEOPLE, false, 0, FULL_TABLE);
      return t - from;
    };
    expect(minutes(1)).toBe(HARVEST_MINUTES);
    expect(minutes(2)).toBe(Math.ceil(HARVEST_MINUTES / 2));
  });

  it('with nobody on it stands ripe, and the frost takes it', () => {
    const farming = {
      ...still,
      handsOn: () => 0,
      cold: false,
      frost() {
        return this.cold;
      },
    };
    const econ = farm(farming, ripe, 20);
    run(econ, AUTUMN_DAY, AUTUMN_DAY + 30);
    expect(econ.getStock('grain')).toBe(0);
    for (const f of econ.getFields()) expect(f).toMatchObject({ crop: 'grain', growth: 1 });
    farming.cold = true;
    run(econ, AUTUMN_DAY + 30, AUTUMN_DAY + 45);
    const standing = econ.getFields().filter((f) => f.growth > 0).length;
    expect(standing).toBeLessThan(10); // most of it within two weeks of frost
    run(econ, 3 * SEASON_DAYS, 3 * SEASON_DAYS + 1); // and winter leaves none
    expect(econ.getFields().every((f) => f.growth === 0)).toBe(true);
    expect(econ.getStock('grain')).toBe(0);
  });

  it('only the fields with someone on them come in', () => {
    const econ = farm({ ...still, handsOn: (i) => (i === 1 ? 1 : 0) }, ripe, 3);
    run(econ, AUTUMN_DAY, AUTUMN_DAY + 2);
    expect(econ.getFields().map((f) => f.growth)).toEqual([1, 0, 1]);
    expect(econ.getStock('grain')).toBeLessThanOrEqual(YIELD_KG);
  });

  it('a field half cut is still half cut after a save', () => {
    const econ = farm({ ...still, handsOn: () => 1 }, ripe);
    const half = Math.floor(HARVEST_MINUTES / 2);
    const start = AUTUMN_DAY * TICKS_PER_DAY + 1;
    for (let i = 0; i < half; i++) econ.tick(start + i, 2, PEOPLE, false, 0, FULL_TABLE);
    const loaded = farm({ ...still, handsOn: () => 1 }, ripe);
    loaded.setState(structuredClone(econ.getState()));
    let more = 0;
    for (; loaded.getStock('grain') === 0 && more < HARVEST_MINUTES; more++)
      loaded.tick(start + half + more, 2, PEOPLE, false, 0, FULL_TABLE);
    expect(more).toBe(HARVEST_MINUTES - half);
  });

  it('refuses a save with a field cut by a nonsense amount, and takes one from before cutting was saved', () => {
    const econ = farm({ ...still, handsOn: () => 1 }, ripe);
    const state = econ.getState();
    for (const cutMinutes of [-1, NaN, '5', HARVEST_MINUTES + 1]) {
      expect(() =>
        econ.setState({ ...state, fields: [{ ...state.fields[0], cutMinutes: cutMinutes as number }] }),
      ).toThrow(/cutMinutes/);
    }
    const { cutMinutes: _cut, ...old } = state.fields[0];
    econ.setState({ ...state, fields: [old] });
    expect(econ.getFields()[0].cutMinutes).toBe(0);
  });
});

describe('the ground holds the rain', () => {
  it('fills on wet days and dries out on the others', () => {
    const c = new Climate(11);
    c.advanceDay();
    let [wet, dry] = [0, 0];
    for (let d = 0; d < 2 * DAYS_PER_YEAR; d++) {
      const before = c.snapshot().soilMoisture;
      c.advanceDay();
      const { soilMoisture, precipitation } = c.snapshot();
      if (precipitation === 0) {
        dry++;
        expect(soilMoisture).toBeLessThan(before);
      } else {
        wet++;
        expect(soilMoisture - before).toBeLessThan(precipitation);
      }
      expect(soilMoisture).toBeGreaterThan(0);
    }
    expect(Math.min(wet, dry)).toBeGreaterThan(100);
  });

  it('is saved with the climate, and a save from before it loads', () => {
    const c = new Climate(11);
    for (let d = 0; d < 100; d++) c.advanceDay();
    const state = c.getState();
    const loaded = new Climate(12);
    loaded.setState(state);
    expect(loaded.snapshot().soilMoisture).toBe(c.snapshot().soilMoisture);
    const { soilMoisture: _soil, ...old } = state;
    const fresh = new Climate(11);
    fresh.setState(old);
    expect(fresh.snapshot().soilMoisture).toBe(new Climate(11).snapshot().soilMoisture);
    expect(() => fresh.setState({ ...state, soilMoisture: -1 })).toThrow(/soilMoisture/);
  });
});

/**
 * The played game: seed 42's three fields in the second year, watched from
 * the day before they ripen until the winter.
 */
describe('seed 42, Y2: the harvest', () => {
  const FIRST_DAY = DAYS_PER_YEAR + 2 * SEASON_DAYS - 5;
  const LAST_DAY = DAYS_PER_YEAR + 3 * SEASON_DAYS;
  /** Minutes in which a field got further cut, and those with nobody at work there. */
  const cutting = { minutes: 0, unattended: 0 };
  /** The fields that ripened, and those of them brought in, by index. */
  const ripened = new Set<number>();
  const cut = new Set<number>();
  const sayings = new Set<string>();
  let growthSteps = 0;
  /** Fields that grew otherwise than the live climate's warmth and water of the day allow. */
  const strange: string[] = [];

  beforeAll(async () => {
    init(42);
    fastForward(FIRST_DAY * TICKS_PER_DAY);
    // Through a save, as a player who reloads in harvest time plays on.
    await load(await save());
    const town = ww.settlement!;
    const plots = town.getBuildingSites().flatMap((s, id) => (s.typeId === 'field' ? [{ id, entity: s.entity }] : []));
    /** Whether anyone stands at work on field `i` (one born in the town has no body to stand there). */
    const manned = (i: number): boolean =>
      [...town.jobs].some(([entity, job]) => {
        const mind = town.world.getComponent(entity, MindComponent);
        return job.workplace === plots[i].entity && (mind === undefined || town.isAtWork(entity, mind));
      });
    let before = town.economy.getFields();
    for (let t = FIRST_DAY * TICKS_PER_DAY; t < LAST_DAY * TICKS_PER_DAY; t++) {
      // A crop has grown by the day that ends as the next one begins.
      const { temperature, soilMoisture } = ww.climate!.snapshot();
      const attended = before.map((f, i) => f.growth >= 1 && manned(i));
      tick();
      const now = town.economy.getFields();
      now.forEach((f, i) => {
        const was = before[i];
        if (was === undefined) return; // laid out this minute, to be sown next spring
        if (f.cutMinutes > was.cutMinutes) {
          cutting.minutes++;
          if (!attended[i]) cutting.unattended++;
          if (cutting.minutes % 60 === 0) sayings.add(buildingAgent(plots[i].id)!.activity!.replace(/\d+/, 'N'));
        }
        if (f.growth >= 1) ripened.add(i);
        if (was.cutMinutes > 0 && f.growth === 0) cut.add(i);
        if (was.growth > 0 && f.growth > was.growth && f.growth < 1) {
          growthSteps++;
          const { growingDegreeDaysToMature, baseGDDPerDay } = simData.agriculture;
          const maturity = growingDegreeDaysToMature[f.crop as keyof typeof growingDegreeDaysToMature];
          const grew = ((f.growth - was.growth) * maturity) / baseGDDPerDay;
          if (Math.abs(grew - cropGrowthShare(temperature, soilMoisture)) > 1e-9)
            strange.push(`day ${t / TICKS_PER_DAY}: ${grew}`);
        }
      });
      before = now;
    }
  }, 600_000);

  it('every field that ripens is brought in before the winter, by hours of work and not at a stroke', () => {
    expect(ripened.size).toBeGreaterThanOrEqual(3);
    expect(cut).toEqual(ripened);
    expect(cutting.minutes).toBeGreaterThan((cut.size * HARVEST_MINUTES) / 2 - cut.size);
  });

  it('only while someone is at work on it', () => {
    expect(cutting.unattended).toBe(0);
  });

  it('the crop grew by the climate the player sees', () => {
    expect(growthSteps).toBeGreaterThan(20);
    expect(strange).toEqual([]);
  });

  it('the inspector says the field is being cut', () => {
    expect([...sayings]).toContain('cutting the ripe grain, N% done');
  });
});
