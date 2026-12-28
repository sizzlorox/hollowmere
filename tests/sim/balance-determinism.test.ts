import { createHash } from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { runBalance, runSeed, type BalanceReport, type PerSeedResult } from '../../src/sim/balance.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import type { Valley } from '../../src/sim/valley.js';
import { chronicle, init, jsonSerialize, statsHistory, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { DEATH_IN_FIRST_YEAR_SEED } from './balance-seeds.js';

// Moved out of tests/sim/balance.test.ts so each file stays under two minutes alone
// (docs/devlog/04-test-budget.md); the two files run in parallel.
//
// 4 seed-years (~20 s each): one seed run twice for whole-report equality, and the
// same seed after another seed for "a seed does not depend on what ran before it".
// Determinism is structural (seeded RNG per Settlement and Council), so one
// seed-year shows it. The comparison with the browser's game below is 4 more.

describe('balance harness (M2): determinism', () => {
  let oneSeed: BalanceReport;
  let oneSeedAgain: BalanceReport;
  let afterAnotherSeed: BalanceReport;

  beforeAll(() => {
    oneSeed = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
    oneSeedAgain = runBalance({ seeds: [DEATH_IN_FIRST_YEAR_SEED], years: 1 });
    afterAnotherSeed = runBalance({ seeds: [0, DEATH_IN_FIRST_YEAR_SEED], years: 1 });
  }, 10 * 60_000);

  it('is deterministic: identical inputs yield an identical report', () => {
    expect(oneSeed.perSeed).toHaveLength(1);
    expect(oneSeedAgain).toEqual(oneSeed);
  });

  it('gives a seed the same result whichever seeds ran before it in the report', () => {
    // Seed 1 alone matches seed 1 run after seed 0.
    const inTwoSeeds = afterAnotherSeed.perSeed.find((e) => e.seed === DEATH_IN_FIRST_YEAR_SEED);
    expect(inTwoSeeds).toEqual(oneSeed.perSeed[0]);
  });
});

// The balance report is the evidence for the game on screen, so a run of the
// harness must be the very game the browser plays. It once held its own council
// loop: seed 42 parted from the worker on day 91, and ordered its trading post
// a year early.
describe('balance plays the game the browser plays: seed 42 for 2 years', () => {
  const SEED = 42;
  const YEARS = 2;

  /** What the town holds as a month turns. */
  interface MonthTurn {
    tick: number;
    population: number;
    stocks: Record<string, number>;
  }
  const monthTurn = (tickCount: number): boolean => tickCount % (DAYS_PER_MONTH * TICKS_PER_DAY) === 0;
  const hash = (state: unknown): string => createHash('sha256').update(jsonSerialize(state)).digest('hex');
  /** Everything that shapes the ticks to come, a hash each. */
  const everything = (v: Pick<Valley, 'settlement' | 'climate' | 'ecology' | 'council'>): Record<string, string> => ({
    ...Object.fromEntries(Object.entries(v.settlement.saveState()).map(([field, value]) => [field, hash(value)])),
    climate: hash(v.climate.getState()),
    ecology: hash(v.ecology.getState()),
    council: hash(v.council.getState()),
  });

  let report: PerSeedResult;
  let balanceTown: Valley;
  const balanceMonths: MonthTurn[] = [];
  const workerMonths: MonthTurn[] = [];

  beforeAll(() => {
    report = runSeed(SEED, YEARS, {
      watch: (valley) => {
        balanceTown = valley;
        const { settlement } = valley;
        if (!monthTurn(settlement.getTickCount())) return;
        balanceMonths.push({
          tick: settlement.getTickCount(),
          population: settlement.getPopulation(),
          stocks: Object.fromEntries(settlement.getBoardKnowledge().stocks),
        });
      },
    });
    init(SEED);
    for (let t = 0; t < YEARS * TICKS_PER_YEAR; t++) tick();
    // The worker's own history (the statistics panel): the founding, then each month.
    for (const { tick: at, population, stocks } of statsHistory().samples) {
      if (at > 0) workerMonths.push({ tick: at, population, stocks });
    }
  }, 5 * 60_000);

  it('has the same people and stocks as every month turns', () => {
    expect(workerMonths).toHaveLength(YEARS * 12);
    expect(balanceMonths).toEqual(workerMonths);
  });

  it('writes the same chronicle', () => {
    expect(chronicle().length).toBeGreaterThan(0);
    expect(balanceTown.council.chronicle()).toEqual(chronicle());
  });

  it('ends in the same state, down to every villager, tree and animal', () => {
    const { settlement, climate, ecology, council } = ww;
    expect(everything(balanceTown)).toEqual(
      everything({ settlement: settlement!, climate: climate!, ecology: ecology!, council: council! }),
    );
  });

  it('reports the monthly figures the statistics panel shows', () => {
    // The report's first month is sampled on tick 1, the panel's at the founding.
    const panel = workerMonths.filter((m) => m.tick < YEARS * TICKS_PER_YEAR);
    expect(report.monthlyPopulation.slice(1)).toEqual(panel.map((m) => m.population));
    const shown = Object.keys(report.monthlyStocks[0]);
    expect(report.monthlyStocks.slice(1)).toEqual(
      panel.map((m) => Object.fromEntries(shown.map((id) => [id, Math.round((m.stocks[id] ?? 0) * 100) / 100]))),
    );
  });
});
