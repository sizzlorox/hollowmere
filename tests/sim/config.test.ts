import { describe, it, expect } from 'vitest';
import simData from '../../data/sim.json';
import {
  TICKS_PER_DAY,
  DAYS_PER_MONTH,
  MONTHS_PER_YEAR,
  TICKS_PER_YEAR,
} from '../../src/sim/config.js';

describe('sim config (loaded from data file, headless Node)', () => {
  it('pins the calendar constants from BRIEF.md / PLAN.md', () => {
    expect(TICKS_PER_DAY).toBe(1440);
    expect(DAYS_PER_MONTH).toBe(30);
    expect(MONTHS_PER_YEAR).toBe(12);
    expect(TICKS_PER_YEAR).toBe(1440 * 30 * 12);
    expect(TICKS_PER_YEAR).toBe(518400);
  });

  it('loads tuning data from data/sim.json', () => {
    expect(simData.seasons).toEqual(['Spring', 'Summer', 'Autumn', 'Winter']);
    expect(simData.calendar.ticksPerDay).toBe(TICKS_PER_DAY);
  });
});
