/**
 * Seed 45 lost 59 -> 8 people to a famine from year 10 (docs/devlog/62). Its
 * harvests fail five years running (harvestWeather, fixed by the seed), and the
 * town made it worse (docs/devlog/63-seed-45-famine.md). This plays the town and
 * its council from the founding through the third failed harvest.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { runSeed, type PerSeedResult } from '../../src/sim/balance.js';
import { harvestWeather } from '../../src/sim/disasters.js';

const YEARS = 12;

describe('seed 45 through its failed harvests', () => {
  let run: PerSeedResult;
  beforeAll(() => {
    run = runSeed(45, YEARS);
  }, 900_000);

  it('the harvests of years 10, 11 and 12 failed', () => {
    expect([9, 10, 11].map((year) => harvestWeather(45, year).failed)).toEqual([true, true, true]);
  });

  it('nobody starves', () => {
    expect(run.deathsByCause.starvation).toBe(0);
  });

  it('the town does not shrink', () => {
    const beforeFamine = run.monthlyPopulation[9 * 12];
    expect(beforeFamine).toBeGreaterThanOrEqual(40);
    expect(run.population).toBeGreaterThan(0.85 * beforeFamine);
  });
});
