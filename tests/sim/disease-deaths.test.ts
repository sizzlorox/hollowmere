import { describe, it, expect } from 'vitest';
import { diseaseDeathsToday } from '../../src/sim/disasters.js';
import simData from '../../data/tuning.js';

// M4/M6 (docs/devlog/22-acceptance-m4-m6.md): the settlement turned an outbreak into
// round(severity * 0.1) deaths a day. Severity is at most 1, so that was always 0 and
// thousands of disease days across the balance runs killed nobody.

describe('disease deaths', () => {
  const cfr = simData.disasters.disease.caseFatalityPerDay;

  it('has a case fatality rate in data/sim.json that kills a few percent of the sick over an illness', () => {
    // Expected share of a case that dies over its mean infectious period (1 / gamma days).
    const overIllness = 1 - (1 - cfr) ** (1 / simData.disasters.disease.gamma);
    expect(overIllness).toBeGreaterThan(0.01);
    expect(overIllness).toBeLessThan(0.15);
  });

  it('kills the expected number of the infected each day, rounding the fraction by the roll', () => {
    const infected = 1000 / cfr + 0.5 / cfr; // expected deaths: 1000.5
    expect(diseaseDeathsToday(infected, cfr, 0.49)).toBe(1001);
    expect(diseaseDeathsToday(infected, cfr, 0.51)).toBe(1000);
  });

  it('kills nobody when nobody is infected, and a small outbreak still kills sometimes', () => {
    expect(diseaseDeathsToday(0, cfr, 0)).toBe(0);
    const rolls = Array.from({ length: 1000 }, (_, i) => i / 1000);
    const deaths = rolls.reduce((n, r) => n + diseaseDeathsToday(10, cfr, r), 0);
    expect(deaths).toBe(Math.round(10 * cfr * 1000));
  });
});
