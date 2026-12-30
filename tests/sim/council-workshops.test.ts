import { describe, it, expect } from 'vitest';
import { Council, type CouncilTuning, type TownBoardKnowledge } from '../../src/sim/council.js';
import simData from '../../data/tuning.js';

// M5 in the live game (docs/devlog/22-acceptance-m4-m6.md): the council used to order
// the same workshop month after month (31 bakeries by year 5 on seed 3) because a
// workshop's output never counted against its shortfall and an unfinished building
// was invisible to it. These tests pin the two rules that stop that.

const TUNING: CouncilTuning = {
  forecastHorizonMonths: 6,
  planningBudgetPerMonth: 20,
  projectCost: new Map([
    ['expand-farming', 4],
    ['build-house', 6],
    ['bakery', 5],
  ]),
  foodShortfallRiskThreshold: 0.4,
  housingOccupancyThreshold: 0.85,
  safetyMarginMultiplier: 1.5,
};

function board(overrides: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
  return {
    tick: 0,
    year: 1,
    month: 5,
    season: 1,
    population: 20,
    // Plenty of food and housing, so the only problem in play is bread. Flour
    // in store: without it the council orders the mill first (council.test).
    stocks: new Map([
      ['food', 5000],
      ['bread', 0],
      ['flour', 50],
    ]),
    consumptionPerMonth: new Map([
      ['food', 100],
      ['bread', 20],
    ]),
    productionPerMonth: new Map([['food', 200]]),
    housingCapacity: 100,
    housingOccupied: 20,
    ...overrides,
  };
}

function bakeryOrders(b: TownBoardKnowledge): number {
  const council = new Council(1, TUNING);
  const decisions = council.act(b.tick, b, council.prioritise(council.assess(b), b));
  return decisions.filter((d) => d.type === 'project' && d.projectId === 'bakery').length;
}

describe('council: workshops', () => {
  it('orders a bakery when bread is short and nothing makes it', () => {
    expect(bakeryOrders(board())).toBe(1);
  });

  it('does not order another bakery when the standing ones already make enough bread', () => {
    const b = board({
      productionPerMonth: new Map([
        ['food', 200],
        ['bread', 360],
      ]),
    });
    expect(bakeryOrders(b)).toBe(0);
  });

  it('orders no more bakeries while the most it may have unfinished are still being built', () => {
    const max = simData.council.maxUnfinishedPerType;
    expect(bakeryOrders(board({ underway: new Map([['bakery', max]]) }))).toBe(0);
    // A site nobody reaches stays planned forever, so one stalled order must not block the type.
    expect(bakeryOrders(board({ underway: new Map([['bakery', max - 1]]) }))).toBe(1);
  });

  it('keeps the stock-only forecast for food: fields yield at harvest, not monthly', () => {
    const council = new Council(1, TUNING);
    const b = board({
      stocks: new Map([['food', 50]]),
      consumptionPerMonth: new Map([['food', 120]]),
      productionPerMonth: new Map([['food', 150]]),
    });
    const food = council.assess(b).find((f) => f.resourceId === 'food');
    expect(food?.shortfallKg).toBeGreaterThan(0);
  });
});
