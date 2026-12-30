import { describe, it, expect } from 'vitest';
import simData from '../../data/tuning.js';
import { Council, type CouncilTuning, type TownBoardKnowledge } from '../../src/sim/council.js';

// M6 (docs/devlog/26-acceptance-m6.md): a grain shortfall (fodder, the mill) used
// to order 'expand-farming', and every such field also fed the town 400 kg of food
// a year. Seed 0 had 14 farms for 37 people by year 12, ten years of food in store,
// and famine could never happen. Grain for the economy is a grain field; food for
// the town is a farm. The council orders the one the shortfall asks for.

const TUNING: CouncilTuning = {
  forecastHorizonMonths: 6,
  planningBudgetPerMonth: 20,
  projectCost: new Map([
    ['expand-farming', 4],
    ['sow-grain', 4],
    ['build-house', 6],
  ]),
  foodShortfallRiskThreshold: 0.4,
  housingOccupancyThreshold: 0.85,
  safetyMarginMultiplier: 1.5,
};

function board(
  stocks: [string, number][],
  consumption: [string, number][],
  production: [string, number][],
): TownBoardKnowledge {
  return {
    tick: 0,
    year: 1,
    month: 5,
    season: 1,
    population: 20,
    stocks: new Map(stocks),
    consumptionPerMonth: new Map(consumption),
    productionPerMonth: new Map(production),
    housingCapacity: 100,
    housingOccupied: 20,
  };
}

function projects(b: TownBoardKnowledge): string[] {
  const council = new Council(1, TUNING);
  return council
    .act(b.tick, b, council.prioritise(council.assess(b), b))
    .filter((d) => d.type === 'project')
    .map((d) => d.projectId ?? '');
}

describe('council: grain fields and food farms', () => {
  it('sows grain, not a food farm, when only grain is short', () => {
    // Food is in store and the farms make more than the town eats.
    const p = projects(
      board(
        [
          ['food', 5000],
          ['grain', 0],
        ],
        [
          ['food', 60],
          ['grain', 30],
        ],
        [['food', 100]],
      ),
    );
    expect(p).toContain('sow-grain');
    expect(p).not.toContain('expand-farming');
  });

  it('expands farming when food is short', () => {
    // Grain is in store and the fields make more than the economy uses.
    const p = projects(
      board(
        [
          ['food', 0],
          ['grain', 5000],
        ],
        [
          ['food', 60],
          ['grain', 30],
        ],
        [['grain', 50]],
      ),
    );
    expect(p).toContain('expand-farming');
    expect(p).not.toContain('sow-grain');
  });

  // M5 (docs/devlog/83): fields that in an ordinary year just made the mill's
  // grain filled the store in the best years only, so grain a head followed the
  // weather and climbed for a decade after a run of failed harvests.
  it('plans grain fields for bad years too, as it does farms, and stops there', () => {
    const { foodFieldMargin, safetyMarginMultiplier } = simData.council;
    const ordered = (production: number): string[] => {
      const council = new Council(1);
      const b = board(
        [
          ['food', 50_000],
          ['grain', 0],
        ],
        [['grain', 100]],
        [['grain', production]],
      );
      return council.act(b.tick, b, council.prioritise(council.assess(b), b)).map((d) => d.projectId ?? '');
    };
    expect(ordered(100 * safetyMarginMultiplier)).toContain('sow-grain');
    expect(ordered(100 * safetyMarginMultiplier * foodFieldMargin)).not.toContain('sow-grain');
  });
});
