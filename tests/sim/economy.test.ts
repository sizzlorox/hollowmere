import { describe, it, expect } from 'vitest';
import { EconomySystem } from '../../src/sim/economy.js';
import type { TownBoardKnowledge } from '../../src/sim/council.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

function councilMock(accept = true): { evaluateMigrants: (c: number, b: TownBoardKnowledge) => { accept: boolean; reasons: string[] } } {
  return {
    evaluateMigrants: (_count: number) => ({ accept, reasons: ['mock verdict'] }),
  };
}

function context({
  year = 0,
  month = 0,
  season = 0,
  dayOfYear = 0,
  population = 8,
  farms = 2,
  houses = 2,
  food = 5000,
  tick = 0,
}: {
  year?: number;
  month?: number;
  season?: number;
  dayOfYear?: number;
  population?: number;
  farms?: number;
  houses?: number;
  food?: number;
  tick?: number;
} = {}): Parameters<EconomySystem['advanceDay']>[0] {
  return {
    tick,
    year,
    month,
    season,
    dayOfYear,
    population,
    farms,
    houses,
    food,
  };
}

function runYears(years: number, populationSchedule: (year: number) => number) {
  const economy = new EconomySystem(7, councilMock(true));
  for (let y = 0; y < years; y++) {
    for (let m = 0; m < 12; m++) {
      const season = Math.floor(m / 3);
      for (let d = 0; d < 30; d++) {
        const dayOfYear = y * 360 + m * 30 + d;
        const pop = populationSchedule(y);
        economy.advanceDay(
          {
            tick: dayOfYear * 1440,
            year: y,
            month: m,
            season,
            dayOfYear,
            population: pop,
            farms: 2,
            houses: 2,
            food: 5000,
          },
          { temperature: 14, dayOfYear, lastFrost: null, firstFrost: null },
        );
      }
    }
  }
  return economy;
}

describe('economy system', () => {
  it('exercises every production chain over a long run with growing population', () => {
    // Population ramps up so every workshop unlock threshold is reached.
    const pop = (y: number) => Math.min(40, 8 + y * 4);
    const economy = runYears(30, pop);
    const audit = economy.audit({
      tick: 30 * TICKS_PER_YEAR,
      year: 30,
      month: 0,
      season: 0,
      dayOfYear: 30 * 360,
      population: 40,
      farms: 2,
      houses: 2,
      food: 5000,
    });

    const exercised = new Set(audit.chainsExercised);
    // Every recipe chain must be exercised at least once.
    for (const chain of [
      'woodcutter-firewood',
      'woodcutter-planks',
      'woodcutter-charcoal',
      'mill-flour',
      'bakery-bread',
      'smithy-iron',
      'smithy-tool',
      'tailor-cloth',
      'tailor-clothing-cloth',
      'tailor-leather',
      'tailor-clothing-leather',
      'potter-pottery',
      'herbalist-remedy',
      'dairy-cheese',
      'smokehouse-dried',
      'agriculture-grain',
      'orchard-fruit',
      'livestock-wool',
      'livestock-milk',
      'livestock-eggs',
      'livestock-slaughter',
      'trade-barter',
      'migration',
    ]) {
      expect(exercised.has(chain), `chain not exercised: ${chain}`).toBe(true);
    }
  });

  it('keeps every stock bounded (no unbounded growth)', () => {
    const pop = (y: number) => Math.min(40, 8 + y * 4);
    const economy = runYears(30, pop);
    const audit = economy.audit({
      tick: 30 * TICKS_PER_YEAR,
      year: 30,
      month: 0,
      season: 0,
      dayOfYear: 30 * 360,
      population: 40,
      farms: 2,
      houses: 2,
      food: 5000,
    });
    expect(audit.unbounded).toEqual([]);
  });

  it('is deterministic: same seed and schedule yields an identical audit', () => {
    const pop = (y: number) => Math.min(40, 8 + y * 4);
    const a = runYears(15, pop).audit({
      tick: 15 * TICKS_PER_YEAR,
      year: 15,
      month: 0,
      season: 0,
      dayOfYear: 15 * 360,
      population: 40,
      farms: 2,
      houses: 2,
      food: 5000,
    });
    const b = runYears(15, pop).audit({
      tick: 15 * TICKS_PER_YEAR,
      year: 15,
      month: 0,
      season: 0,
      dayOfYear: 15 * 360,
      population: 40,
      farms: 2,
      houses: 2,
      food: 5000,
    });
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(a.chainsExercised).toEqual(b.chainsExercised);
  });

  it('production scales with population (larger towns produce more)', () => {
    const economySmall = runYears(5, () => 8);
    const economyLarge = runYears(5, () => 40);
    const a = economySmall.audit({
      tick: 5 * TICKS_PER_YEAR,
      year: 5,
      month: 0,
      season: 0,
      dayOfYear: 5 * 360,
      population: 8,
      farms: 2,
      houses: 2,
      food: 5000,
    });
    const b = economyLarge.audit({
      tick: 5 * TICKS_PER_YEAR,
      year: 5,
      month: 0,
      season: 0,
      dayOfYear: 5 * 360,
      population: 40,
      farms: 2,
      houses: 2,
      food: 5000,
    });
    const firewoodA = a.chainProduction.get('woodcutter-firewood') ?? 0;
    const firewoodB = b.chainProduction.get('woodcutter-firewood') ?? 0;
    expect(firewoodB).toBeGreaterThan(firewoodA);
  });
});
