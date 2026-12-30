import { dom, makeMini, type MiniElement } from './ui/mini-dom.js';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import type { SimBindings, StatsHistory, StatsSample } from '../src/ui/types.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';
import type { DeathCause } from '../src/sim/needs.js';
import { renderStatisticsShell, gatherAll, BRIEF_CHARTS, type StatisticsPayload } from '../src/ui/statistics.js';
import { lineChart, barChart, stackedChart, pyramidChart } from '../src/ui/charts.js';
import { ObserverUI } from '../src/ui/observer.js';
import { Camera } from '../src/renderer/camera.js';
import * as worker from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';
import { renderState } from '../src/worker/render-state.js';
import { isLivestockId } from '../src/worker/render-livestock.js';
import { hudStatus } from '../src/renderer/hud.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';
import { jobSkillOf } from '../src/sim/jobs.js';
import { JOB_TITLES } from '../src/worker/town-jobs.js';
import simData from '../data/tuning.js';

const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH;

// ---- helpers ---------------------------------------------------------------

function noDeaths(): Record<DeathCause, number> {
  return {
    starvation: 0,
    cold: 0,
    thirst: 0,
    health: 0,
    oldAge: 0,
    infant: 0,
    fire: 0,
    disease: 0,
    famine: 0,
    storm: 0,
    flood: 0,
    wolf: 0,
    blight: 0,
    livestock: 0,
    accident: 0,
    other: 0,
  };
}

function villager(id: number, sex: 'male' | 'female', ageYears: number, dead = false): VillagerRecord {
  return {
    id,
    name: `V${id}`,
    sex,
    ageDays: ageYears * 360,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    dead,
    causeOfDeath: null,
    ageAtDeath: null,
    bornTick: 0,
  };
}

function sample(monthIndex: number, over: Partial<StatsSample> = {}): StatsSample {
  return {
    tick: monthIndex * 43_200,
    monthIndex,
    population: 8 + monthIndex,
    // milk is never in stock: it must not get a line.
    foodByType: { store: 1000 - monthIndex * 50, grain: 60 + monthIndex, milk: 0 },
    stocks: { food: 1000 - monthIndex * 50, log: 3000 },
    avgHealth: 0.9,
    avgMood: 0.5 + monthIndex * 0.1,
    temperature: 5 + monthIndex * 3,
    ...over,
  };
}

function history(over: Partial<StatsHistory> = {}): StatsHistory {
  return {
    samples: [sample(0), sample(1), sample(2)],
    stocks: { food: 900, log: 3000 },
    forecasts: [
      {
        resourceId: 'food',
        monthsUntilDepletion: 4,
        projectedStockKg: -200,
        shortfallKg: 200,
        netPerMonth: -300,
        risk: 'high',
        reasons: [],
      },
      {
        resourceId: 'log',
        monthsUntilDepletion: null,
        projectedStockKg: 3000,
        shortfallKg: 0,
        netPerMonth: 0,
        risk: 'none',
        reasons: [],
      },
    ],
    deathsByYear: [
      { year: 0, deaths: { ...noDeaths(), oldAge: 2, cold: 1 } },
      { year: 1, deaths: { ...noDeaths(), disease: 3 } },
    ],
    jobs: [{ job: 'farmer', holders: 3 }],
    labourers: 1,
    ...over,
  };
}

/** Bindings with only what the statistics panel reads. */
function fakeSim(h: StatsHistory | null, villagers: VillagerRecord[] = []): SimBindings {
  return {
    getState: () => ({ tickCount: 0, food: 900, genealogy: [] }),
    villagers: () => villagers,
    yearlyRecords: () => [],
    getDeathsByCause: () => noDeaths(),
    climateSnapshot: () => ({ temperature: 12, season: 1, dayOfYear: 100 }),
    ecologyState: () => ({ animalPop: [10, 5, 3, 2], fishStock: [0.5, 0.5] }),
    statsHistory: () => h,
    // Read by the other panels when the whole ObserverUI mounts.
    chronicle: () => [],
    disasterEvents: () => [],
    villager: () => undefined,
    villagerPosition: () => null,
    animals: () => [],
    buildings: () => [],
    tile: () => undefined,
  } as unknown as SimBindings;
}

/** Number of data points a chart draws, whatever its kind. */
function dataPoints(p: StatisticsPayload): number {
  switch (p.kind) {
    case 'line':
      return (p.series ?? []).reduce((n, s) => n + s.points.length, 0);
    case 'bar':
      return (p.bars ?? []).length;
    case 'pyramid':
      return (p.rows ?? []).length;
    case 'stacked':
      return (p.stacks ?? []).length;
    default:
      return p.value === undefined ? 0 : 1;
  }
}

const byId = (ps: StatisticsPayload[], id: string): StatisticsPayload => {
  const p = ps.find((x) => x.id === id);
  if (!p) throw new Error(`no chart ${id}; have ${ps.map((x) => x.id).join(', ')}`);
  return p;
};

// ---- the real worker --------------------------------------------------------

describe('statistics from a live worker run', () => {
  let charts: StatisticsPayload[];
  let h: StatsHistory;

  beforeAll(() => {
    worker.init(42);
    for (let i = 0; i < TICKS_PER_DAY * 3; i++) worker.tick();
    h = worker.statsHistory();
    const sim = {
      getState: () => worker.getState(),
      villagers: () => worker.villagers(),
      yearlyRecords: () => worker.yearlyRecords(),
      getDeathsByCause: () => worker.getDeathsByCause(),
      climateSnapshot: () => worker.climateSnapshot(),
      ecologyState: () => worker.ecologyState(),
      statsHistory: () => worker.statsHistory(),
      animals: () => worker.animals(),
    } as unknown as SimBindings;
    charts = gatherAll(sim);
  }, 60_000);

  it("mood follows how well the living villagers' needs are met, not a flat 50%", () => {
    // Each villager's mood (felt needs moved by their situation; mood.ts),
    // read straight from the settlement state: the chart must show its mean.
    const { needs } = ww.settlement!.getState();
    const living = worker
      .villagers()
      .map((v, i) => ({ dead: v.dead, n: needs[i] }))
      .filter((v) => !v.dead);
    expect(living.length).toBe(worker.getState().population);
    const meanMood = living.map(({ n }) => n.mood).reduce((a, b) => a + b, 0) / living.length;
    const live = h.samples[h.samples.length - 1];
    expect(Math.abs(meanMood - 0.5)).toBeGreaterThan(0.02); // the check can tell 50% apart
    expect(live.avgMood).toBeCloseTo(meanMood, 6);
    const moodLine = byId(charts, 'mood').series![0].points;
    expect(moodLine[moodLine.length - 1].y).toBeCloseTo(meanMood * 100, 4);
  });

  it('the wildlife chart counts every animal the HUD counts', () => {
    const p = byId(charts, 'ecology');
    const hud = worker.animals().length; // the HUD shows the render state's animal list length
    expect(hud).toBeGreaterThan(0);
    expect(p.bars!.reduce((n, b) => n + b.value, 0)).toBe(hud);
    expect(p.value).toBe(hud);
    for (const species of new Set(worker.animals().map((a) => a.species))) {
      const bar = p.bars!.find((b) => b.label === species);
      expect(bar?.value, species).toBe(worker.animals().filter((a) => a.species === species).length);
    }
  });

  it('the worker records the founding sample at tick 0 and a live one', () => {
    expect(h.samples.length).toBe(2);
    expect(h.samples[0].tick).toBe(0);
    expect(h.samples[0].monthIndex).toBe(0);
    expect(h.samples[1].tick).toBe(worker.state().tickCount);
    expect(h.samples[1].population).toBeGreaterThan(0);
    expect(h.samples[1].foodByType.store).toBeGreaterThan(0);
    expect(h.samples[1].avgHealth).toBeGreaterThan(0);
    expect(h.forecasts.map((f) => f.resourceId)).toContain('food');
    expect(h.stocks.food).toBeCloseTo(ww.settlement!.state.food, 5);
    // The year in progress is last, numbered like the clock (from 0).
    expect(h.deathsByYear[h.deathsByYear.length - 1].year).toBe(Math.floor(worker.state().tickCount / TICKS_PER_YEAR));
  });

  it.each(BRIEF_CHARTS)('%s gets a non-empty series', (id) => {
    const p = byId(charts, id);
    expect(dataPoints(p)).toBeGreaterThan(0);
  });

  it('every chart renders as an SVG in the panel', () => {
    const sim = fakeSim(h, worker.villagers() as VillagerRecord[]);
    const html = renderStatisticsShell(sim);
    for (const id of BRIEF_CHARTS) {
      const start = html.indexOf(`id="observer-chart-${id}"`);
      expect(start, id).toBeGreaterThan(-1);
      const next = html.indexOf('observer-chart-panel', start + 30);
      expect(html.slice(start, next === -1 ? undefined : next), id).toContain('<svg');
    }
  });
});

// ---- the opening week -------------------------------------------------------
// The panel opened on two samples dated Y1 M1 to Y1 M1: the first was taken on
// tick 1 by the month hook, so the founding state was never recorded.

describe('statistics from the founding tick', () => {
  it('records the founders at tick 0, before the first tick runs', () => {
    worker.init(42);
    const h = worker.statsHistory();
    expect(h.samples.map((s) => s.tick)).toEqual([0]);
    expect(h.samples[0].population).toBe(worker.getState().population);
    expect(h.samples[0].population).toBeGreaterThan(0);
    // Day 0's weather, as the temperature chart's headline reads it (the
    // sample was once taken before the climate set day 0, and read 0 °C).
    expect(h.samples[0].temperature).toBe(worker.climateSnapshot().temperature);
    expect(h.samples[0].temperature).not.toBe(0);
  });

  it('dates the axis of a one-sample chart by that sample, not by padding months', () => {
    const html = renderStatisticsShell(fakeSim(history({ samples: [sample(0)] })));
    const population = html.slice(
      html.indexOf('id="observer-chart-population"'),
      html.indexOf('id="observer-chart-age-pyramid"'),
    );
    expect(population).toContain('>Y1 M1 d1<');
    expect(population).not.toMatch(/>Y0|M0|M2/);
    expect(population).toContain('each month since the founding, and today');
  });

  it('footnotes a line chart in player words, not a debug sample count', () => {
    const week = history({ samples: [sample(0), sample(0, { tick: 7 * TICKS_PER_DAY })] });
    const html = renderStatisticsShell(fakeSim(week));
    const population = html.slice(
      html.indexOf('id="observer-chart-population"'),
      html.indexOf('id="observer-chart-age-pyramid"'),
    );
    expect(population).toContain('each month since the founding, and today');
    expect(population).not.toMatch(/samples?,|tick 0/);
  });

  it('keeps the tick-0 sample once the clock runs, with one sample per month after it', () => {
    worker.init(42);
    const founding = worker.statsHistory().samples[0];
    worker.tick();
    expect(worker.statsHistory().samples.map((s) => s.tick)).toEqual([0, 1]);
    expect(worker.statsHistory().samples[0]).toEqual(founding);
    for (let i = 1; i < TICKS_PER_MONTH + TICKS_PER_DAY; i++) worker.tick();
    const months = worker.statsHistory().samples.map((s) => s.monthIndex);
    // tick 0 (month 0), the month-1 sample, then the live one in month 1.
    expect(months).toEqual([0, 1, 1]);
    expect(worker.statsHistory().samples[0].tick).toBe(0);
  }, 60_000);

  it('labels the x axis by day while the history spans less than a month', () => {
    const week = history({ samples: [sample(0), sample(0, { tick: 7 * TICKS_PER_DAY })] });
    const html = renderStatisticsShell(fakeSim(week));
    const population = html.slice(html.indexOf('id="observer-chart-population"'));
    expect(population).toContain('>Y1 M1 d1<');
    expect(population).toContain('>Y1 M1 d8<');
  });

  it('keeps month labels once the history spans months', () => {
    const html = renderStatisticsShell(fakeSim(history()));
    const population = html.slice(html.indexOf('id="observer-chart-population"'));
    expect(population).toContain('>Y1 M1<');
    expect(population).toContain('>Y1 M3<');
  });
});

// ---- finding 269bc389: seed 42, day 495 -------------------------------------
// The panel showed mood flat at 50% and a wildlife chart totalling 96 against
// 332 animals in the HUD. Same world and moment as
// `npm run screenshot -- --seed 42 --day 495 --panel statistics`
// (docs/devlog/statistics-seed42-day495.png).

describe('statistics on seed 42 at day 495 match the sim', () => {
  let charts: StatisticsPayload[];
  let h: StatsHistory;

  beforeAll(() => {
    worker.init(42);
    worker.fastForward(495 * TICKS_PER_DAY);
    h = worker.statsHistory();
    charts = gatherAll({
      getState: () => worker.getState(),
      villagers: () => worker.villagers(),
      yearlyRecords: () => worker.yearlyRecords(),
      getDeathsByCause: () => worker.getDeathsByCause(),
      climateSnapshot: () => worker.climateSnapshot(),
      ecologyState: () => worker.ecologyState(),
      statsHistory: () => worker.statsHistory(),
      animals: () => worker.animals(),
    } as unknown as SimBindings);
  }, 120_000);

  it('the wildlife chart totals what the HUD counts, species by species', () => {
    // The HUD prints the streamed render state's animal list length (sim-feed.ts).
    // The settlers' herd is drawn too, but counted apart ("N livestock").
    const rs = renderState();
    const hudAnimals = rs.animals.filter((a) => !isLivestockId(a.id));
    expect(hudAnimals.length).toBeGreaterThan(0);
    expect(hudStatus(rs, 0)).toContain(`${hudAnimals.length} animals`);
    const p = byId(charts, 'ecology');
    expect(p.value).toBe(hudAnimals.length);
    expect(p.bars!.reduce((n, b) => n + b.value, 0)).toBe(hudAnimals.length);
    for (const bar of p.bars!) {
      expect(bar.value, bar.label).toBe(hudAnimals.filter((a) => a.species === bar.label).length);
    }
  });

  it("the mood line is the living villagers' mean mood and moves over 16 months", () => {
    const living = ww.settlement!.getVillagers().filter((v) => !v.dead);
    expect(living.length).toBeGreaterThan(0);
    const meanMood = living.reduce((s, v) => s + v.mood, 0) / living.length;
    const ys = byId(charts, 'mood').series![0].points.map((pt) => pt.y);
    expect(ys.length).toBe(h.samples.length);
    expect(ys.length).toBeGreaterThanOrEqual(16); // one per month, plus now
    expect(ys[ys.length - 1]).toBeCloseTo(meanMood * 100, 6);
    // Not flat, and not pinned at 50%.
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(5);
    expect(ys.filter((y) => Math.abs(y - 50) < 0.5).length).toBeLessThan(ys.length / 2);
  });

  it("population and health lines end at the sim's own totals", () => {
    const last = (id: string) => byId(charts, id).series![0].points.at(-1)!.y;
    // Population counts everyone alive in the genealogy, newborns included.
    expect(last('population')).toBe(worker.getState().population);
    expect(last('population')).toBe(worker.villagers().filter((v) => !v.dead).length);
    // Health, like mood, averages the villagers that carry needs.
    const withNeeds = ww.settlement!.getVillagers().filter((v) => !v.dead);
    expect(last('health')).toBeCloseTo((withNeeds.reduce((s, v) => s + v.health, 0) / withNeeds.length) * 100, 6);
  });
});

// ---- the town view: who holds each job, and every resource over time ---------

const ADULT_DAYS = 13 * 360;
/** The working population, counted apart from the jobs list: living adults in
 *  the genealogy (what the HUD calls adults). */
const workingPopulation = (): number => worker.villagers().filter((v) => !v.dead && v.ageDays >= ADULT_DAYS).length;

describe('the town view on a live town', () => {
  const liveSim = (): SimBindings =>
    ({ ...fakeSim(worker.statsHistory()), statsHistory: () => worker.statsHistory() }) as SimBindings;
  const jobsNow = (): { total: number; labourers: number; bars: ReadonlyMap<string, number> } => {
    const bars = new Map(byId(gatherAll(liveSim()), 'jobs').bars!.map((b) => [b.label, b.value]));
    return { total: [...bars.values()].reduce((a, b) => a + b, 0), labourers: bars.get('labourers')!, bars };
  };

  it('lists all eight founders as labourers before the first jobs are given out', () => {
    worker.init(42);
    expect(workingPopulation()).toBe(8);
    expect(jobsNow()).toMatchObject({ total: 8, labourers: 8 });
  });

  it('job holders and labourers sum to the working population as the town grows', () => {
    worker.init(42);
    // Camp chores; the sowing; the crop standing in summer; the fields cut in autumn.
    for (const day of [1, 60, 160, 215]) {
      worker.fastForward(day * TICKS_PER_DAY + 10 * 60);
      const { total, labourers, bars } = jobsNow();
      expect(total, `day ${day}`).toBe(workingPopulation());
      // Holders are the villagers whose workplace the inspector names so.
      const agents = worker
        .villagers()
        .filter((v) => !v.dead && v.ageDays >= ADULT_DAYS)
        .map((v) => worker.villagerAgent(v.id)!);
      const at = (place: string): number => agents.filter((a) => a.workplace === place && a.siteWork === null).length;
      expect(labourers, `day ${day}`).toBe(agents.filter((a) => a.workplace === null).length);
      expect(bars.get('camp chores') ?? 0, `day ${day}`).toBe(at('camp chores'));
      expect(bars.get('farmer') ?? 0, `day ${day}`).toBe(at('field'));
      expect(bars.get('builder') ?? 0, `day ${day}`).toBe(agents.filter((a) => a.siteWork !== null).length);
      if (day === 1) expect(at('camp chores')).toBeGreaterThan(0);
      if (day === 160) expect(at('field')).toBeGreaterThan(0);
      if (day === 215) expect(at('field')).toBe(0);
    }
  }, 60_000);

  it('gives each stored resource a count and a history line that ends on it', () => {
    worker.init(42);
    worker.fastForward(65 * TICKS_PER_DAY);
    const p = byId(gatherAll(liveSim()), 'resources');
    const stocks = ww.settlement!.getBoardKnowledge().stocks;
    const stored = [...stocks].filter(([id, qty]) => id !== 'food' && qty > 0);
    expect(stored.length).toBeGreaterThan(5);
    const months = worker.statsHistory().samples.length;
    for (const [id, qty] of stored) {
      const row = p.resources!.find((r) => r.id === id);
      expect(row?.count, id).toBeCloseTo(qty, 6);
      expect(row!.points, id).toHaveLength(months);
      expect(row!.points.at(-1)!.y, id).toBeCloseTo(qty, 6);
    }
    expect(p.resources!.find((r) => r.id === 'food')!.count).toBeCloseTo(ww.settlement!.state.food, 6);
    // A history, not today's figure repeated: the town arrived with 40 logs.
    const logs = p.resources!.find((r) => r.id === 'log')!.points;
    expect(logs[0].y).toBe(40);
    expect(logs.at(-1)!.y).toBeGreaterThan(40);
  });

  it('starts the history again after loading a save, of this seed or another', async () => {
    worker.init(42);
    worker.fastForward(20 * TICKS_PER_DAY);
    const early = await worker.save();
    const savedTick = worker.statsHistory().samples.at(-1)!.tick;
    const ticksAfterLoad = async (): Promise<number[]> => {
      await worker.load(early);
      return worker.statsHistory().samples.map((s) => s.tick);
    };
    // Back to an earlier save: no sample from the abandoned future.
    worker.fastForward(200 * TICKS_PER_DAY);
    expect(await ticksAfterLoad()).toEqual([savedTick]);
    // Another seed's save: no founding sample of the fresh town built for it.
    worker.init(7);
    expect(await ticksAfterLoad()).toEqual([savedTick]);
  }, 60_000);

  it('names the trade of every building that posts a job', () => {
    const working = simData.buildings.filter((b) => jobSkillOf(b.id, 'active') !== null).map((b) => b.id);
    expect(working.length).toBeGreaterThan(10);
    for (const id of working) expect(JOB_TITLES, id).toHaveProperty(id);
  });
});

describe('the town view panel', () => {
  const samples = [
    sample(0, { stocks: { food: 1000, firewood: 60, tool: 2, wildFood: 5 } }),
    sample(1, { stocks: { food: 950, firewood: 30, tool: 1 } }),
    sample(2, { stocks: { food: 900, firewood: 0, tool: 1 } }),
  ];
  const sim = fakeSim(
    history({
      samples,
      jobs: [
        { job: 'builder', holders: 1 },
        { job: 'farmer', holders: 3 },
        { job: 'baker', holders: 0 },
      ],
      labourers: 2,
    }),
  );
  const charts = gatherAll(sim);

  it('lists jobs by holders, an unfilled job included, then the labourers', () => {
    const p = byId(charts, 'jobs');
    expect(p.bars!.map((b) => [b.label, b.value])).toEqual([
      ['farmer', 3],
      ['builder', 1],
      ['baker', 0],
      ['labourers', 2],
    ]);
    expect(p.value).toBe('6 working age');
  });

  it('keeps the line of a resource that has run out', () => {
    const rows = byId(charts, 'resources').resources!;
    expect(rows.find((r) => r.id === 'firewood')).toMatchObject({ count: 0, points: [{ y: 60 }, { y: 30 }, { y: 0 }] });
    // Dropped from the town's stock map altogether: still 0, not missing.
    expect(rows.find((r) => r.id === 'wildFood')).toMatchObject({
      label: 'wild food',
      count: 0,
      points: [{ y: 5 }, { y: 0 }, { y: 0 }],
    });
  });

  it('reads 0, not in store, for the crumbs a used-up stock leaves behind', () => {
    // Seed 99 after some years holds leather=3.8e-7 kg: too little to print.
    const crumbs = fakeSim(history({ samples: [sample(0, { stocks: { leather: 3.8e-7, flour: 0.047, hay: 0.06 } })] }));
    const p = byId(gatherAll(crumbs), 'resources');
    expect(p.resources!.map((r) => [r.id, r.count]).sort()).toEqual([
      ['flour', 0],
      ['hay', 0.06],
      ['leather', 0],
    ]);
    expect(p.value).toBe('1 in store');
  });

  it('draws one labelled line and count per resource, before the other charts', () => {
    const html = renderStatisticsShell(sim);
    const start = html.indexOf('id="observer-chart-resources"');
    const town = html.slice(start, html.indexOf('observer-chart-panel', start + 40));
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(html.indexOf('id="observer-chart-population"'));
    expect(town.match(/<path /g)).toHaveLength(4);
    expect(town).toMatch(/>food store<.*>900 kg</s);
    expect(town).toMatch(/>tool<.*>1</s);
  });
});

// ---- chart contents ----------------------------------------------------------

describe('statistics charts carry the history', () => {
  const villagers = [
    villager(1, 'male', 30),
    villager(2, 'female', 31),
    villager(3, 'female', 4),
    villager(4, 'male', 72),
    villager(5, 'female', 50, true),
  ];
  const charts = gatherAll(fakeSim(history(), villagers));

  it('population is a line over the monthly samples', () => {
    const p = byId(charts, 'population');
    expect(p.series![0].points.map((pt) => pt.y)).toEqual([8, 9, 10]);
    expect(p.value).toBe(10);
  });

  it('the age pyramid splits living villagers by sex and decade', () => {
    const p = byId(charts, 'age-pyramid');
    const row = (label: string) => p.rows!.find((r) => r.label === label)!;
    expect(row('0-9')).toEqual({ label: '0-9', left: 0, right: 1 });
    expect(row('30-39')).toEqual({ label: '30-39', left: 1, right: 1 });
    expect(row('70+')).toEqual({ label: '70+', left: 1, right: 0 });
    // The dead are not in the pyramid.
    expect(p.rows!.reduce((n, r) => n + r.left + r.right, 0)).toBe(4);
  });

  it('food by type has one series per food type', () => {
    const p = byId(charts, 'food-by-type');
    const names = p.series!.map((s) => s.name);
    expect(names).toEqual(['store', 'grain']);
    expect(p.series![0].points.map((pt) => pt.y)).toEqual([1000, 950, 900]);
  });

  it('stock and forecasts show each resource with its projected stock', () => {
    const p = byId(charts, 'stock-forecast');
    const food = p.bars!.find((b) => b.label === 'food')!;
    expect(food.marker).toBe(-200);
    expect(food.value).toBe(900);
    expect(p.bars!.find((b) => b.label === 'log')).toMatchObject({ value: 3000, marker: 3000 });
    expect(p.subtitle).toMatch(/food.*high/);
  });

  it('health and mood are averages in percent', () => {
    expect(byId(charts, 'health').series![0].points.map((pt) => pt.y)).toEqual([90, 90, 90]);
    expect(byId(charts, 'mood').series![0].points.map((pt) => Math.round(pt.y))).toEqual([50, 60, 70]);
  });

  it('temperature is a line over time with the current reading', () => {
    const p = byId(charts, 'temperature');
    expect(p.series![0].points.map((pt) => pt.y)).toEqual([5, 8, 11]);
    expect(String(p.value)).toContain('12.0');
  });

  it('deaths by cause stack per year', () => {
    const p = byId(charts, 'deaths-by-cause');
    // Sim years 0 and 1, labelled in the human calendar (src/ui/calendar.ts).
    expect(p.stacks!.map((s) => s.label)).toEqual(['Y1', 'Y2']);
    const y0 = p.stacks![0].segments.filter((g) => g.value > 0);
    expect(y0).toEqual([
      { name: 'Cold', value: 1 },
      { name: 'Old age', value: 2 },
    ]);
    expect(p.value).toBe(6);
  });

  it('skips the history charts until the worker has answered', () => {
    const ids = gatherAll(fakeSim(null)).map((p) => p.id);
    expect(ids).not.toContain('population');
    expect(ids).not.toContain('food-by-type');
    expect(ids).toContain('temperature');
  });

  it('a throwing binding hides that chart only', () => {
    const sim = {
      ...fakeSim(history()),
      villagers: () => {
        throw new Error('not ready');
      },
    } as unknown as SimBindings;
    const ids = gatherAll(sim).map((p) => p.id);
    expect(ids).not.toContain('age-pyramid');
    expect(ids).toContain('population');
  });
});

// ---- chart drawing -------------------------------------------------------------

/** y coordinates of an SVG path's points. */
function pathYs(svg: string): number[] {
  const d = /<path d="([^"]+)"/.exec(svg)![1];
  return [...d.matchAll(/[ML][\d.]+,([\d.]+)/g)].map((m) => Number(m[1]));
}

describe('chart drawing', () => {
  it('a line chart puts higher values higher, one vertex per point', () => {
    const svg = lineChart([
      {
        name: 'a',
        points: [
          { x: 0, y: 1 },
          { x: 1, y: 5 },
          { x: 2, y: 3 },
        ],
      },
    ]);
    const ys = pathYs(svg);
    expect(ys).toHaveLength(3);
    expect(ys[1]).toBeLessThan(ys[2]);
    expect(ys[2]).toBeLessThan(ys[0]);
  });

  it('a multi-series line chart draws a path and legend entry per series', () => {
    const svg = lineChart([
      { name: 'store', points: [{ x: 0, y: 1 }] },
      { name: 'grain', points: [{ x: 0, y: 2 }] },
    ]);
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(svg).toContain('store');
    expect(svg).toContain('grain');
  });

  it('bar widths are proportional to value', () => {
    const svg = barChart([
      { label: 'a', value: 10 },
      { label: 'b', value: 5 },
    ]);
    const widths = [...svg.matchAll(/<rect [^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(widths[0]).toBeCloseTo(widths[1] * 2, 1);
  });

  it('stacked columns are as tall as their totals', () => {
    const svg = stackedChart([
      {
        label: 'Y0',
        segments: [
          { name: 'a', value: 2 },
          { name: 'b', value: 2 },
        ],
      },
      { label: 'Y1', segments: [{ name: 'a', value: 2 }] },
    ]);
    const heights = [...svg.matchAll(/<rect [^>]*height="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(heights).toHaveLength(3);
    expect(heights[0] + heights[1]).toBeCloseTo(heights[2] * 2, 1);
  });

  it('the pyramid draws both sides of every row', () => {
    const svg = pyramidChart([{ label: '0-9', left: 2, right: 1 }]);
    const widths = [...svg.matchAll(/<rect [^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBeCloseTo(widths[1] * 2, 1);
  });

  it('labels are escaped', () => {
    expect(barChart([{ label: '<b>', value: 1 }])).not.toContain('<b>');
  });
});

// ---- mounting --------------------------------------------------------------------

describe('Statistics panel: ObserverUI mounting', () => {
  let ui: ObserverUI;
  let host: MiniElement;

  beforeEach(() => {
    host = (dom.body as unknown as MiniElement).appendChild(makeMini('div'));
    ui = new ObserverUI(fakeSim(history(), [villager(1, 'male', 20)]), new Camera(800, 600));
  });

  afterEach(() => {
    ui.unmount();
  });

  it('mounts the charts into the statistics region and re-renders on demand', () => {
    ui.mount(host as unknown as HTMLElement);
    const container = dom.getElementById('statistics')!;
    expect(container.innerHTML).toContain('observer-statistics');
    expect(container.innerHTML).toContain('<svg');
    container.innerHTML = '';
    ui.renderStatistics();
    expect(container.innerHTML).toContain('Population');
  });

  it('toggling an overlay in code shows it pressed in the overlays panel', () => {
    ui.mount(host as unknown as HTMLElement);
    const panel = dom.getElementById('overlays')!;
    expect(panel.innerHTML).toContain('data-overlay="fertility" aria-pressed="false"');
    ui.toggleOverlay('fertility');
    expect(panel.innerHTML).toContain('data-overlay="fertility" aria-pressed="true"');
  });

  it('unmount clears the statistics region', () => {
    ui.mount(host as unknown as HTMLElement);
    ui.unmount();
    expect(dom.getElementById('statistics')!.innerHTML).toBe('');
  });
});
