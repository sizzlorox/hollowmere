/**
 * The forest must outlive a town that cuts it. The ecology once let trees grow
 * only on days between two known frost dates, and autumn's is known only once
 * it has come: one day a year. Seedlings piled up, the old trees died, and
 * with no axe near it seed 42 went from 8600 mature trees to 3200 in 12 years.
 * Towns ran out of wood and froze.
 */
import { describe, it, expect } from 'vitest';
import { Climate, inGrowingSeason } from '../../src/sim/climate.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../../src/sim/config.js';
import { foundLand, liveDay } from '../../src/sim/land.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const SEED = 42;
const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

describe('the growing season', () => {
  it('runs from the last spring frost to the first autumn one, not only the day before it', () => {
    expect(inGrowingSeason({ lastFrost: 40, firstFrost: null }, 40)).toBe(false);
    expect(inGrowingSeason({ lastFrost: 40, firstFrost: null }, 41)).toBe(true);
    expect(inGrowingSeason({ lastFrost: 40, firstFrost: 240 }, 240)).toBe(false);

    const climate = new Climate(SEED);
    let days = 0;
    for (let d = 0; d < DAYS_PER_YEAR; d++) {
      climate.advanceDay();
      const { dayOfYear, frostDates } = climate.snapshot();
      if (inGrowingSeason(frostDates, dayOfYear)) days++;
    }
    expect(days).toBeGreaterThan(120);
    expect(days).toBeLessThan(270);
  });
});

describe('the wild forest', () => {
  it('replaces its old trees: as many mature ones after 12 years, give or take a third', () => {
    const land = foundLand(SEED, generateWorld(SEED));
    const mature = (): number =>
      land.ecology
        .snapshot()
        .treesByStage.slice(3)
        .reduce((a, b) => a + b, 0);
    const start = mature();
    for (let d = 0; d < 12 * DAYS_PER_YEAR; d++) liveDay(land);
    expect(mature()).toBeGreaterThan(start * 0.67);
    expect(mature()).toBeLessThan(start * 1.33);
  }, 120_000);
});
