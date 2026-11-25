import { describe, it, expect } from 'vitest';
import type { ClimateSnapshot } from '../src/sim/climate.js';
import { Climate } from '../src/sim/climate.js';

const DAYS_PER_YEAR = 360;

/** Contract from data/sim.json climate tuning. If retuning, update both files. */
const SEASON_TEMPERATURE_BOUNDS: [number, number][] = [
  [-20, 24], // Spring
  [-5, 34],  // Summer
  [-5, 34],  // Autumn
  [-20, 24], // Winter
];

/** One deterministic run: one snapshot per simulated day. */
function runYears(seed: number, years: number): ClimateSnapshot[] {
  const climate = new Climate(seed);
  const days: ClimateSnapshot[] = [];
  for (let y = 0; y < years; y++) {
    for (let d = 0; d < DAYS_PER_YEAR; d++) {
      climate.advanceDay();
      days.push(climate.snapshot());
    }
  }
  return days;
}

describe('climate (deterministic calendar + weather)', () => {
  it('keeps temperature within seasonal bounds, with noise and a seasonal curve', () => {
    const days = runYears(42, 3);
    for (const d of days) {
      const [min, max] = SEASON_TEMPERATURE_BOUNDS[d.season];
      expect(d.temperature).toBeGreaterThanOrEqual(min);
      expect(d.temperature).toBeLessThanOrEqual(max);
    }

    // Winters are clearly colder than summers; spring and autumn lie between.
    // A constant or season-agnostic temperature fails this.
    const mean = (season: number) =>
      days
        .filter((d) => d.season === season)
        .map((d) => d.temperature)
        .reduce((a, b) => a + b, 0) / days.filter((d) => d.season === season).length;
    expect(mean(3)).toBeLessThan(mean(0));
    expect(mean(3)).toBeLessThan(mean(2));
    expect(mean(0)).toBeLessThan(mean(1));
    expect(mean(2)).toBeLessThan(mean(1));

    // Temperature moves day to day: noise plus cold snaps / heat waves.
    let varied = false;
    for (let i = 1; i < days.length; i++) {
      if (Math.abs(days[i].temperature - days[i - 1].temperature) > 2) {
        varied = true;
        break;
      }
    }
    expect(varied).toBe(true);

    // Frost and summer heat both occur.
    expect(Math.min(...days.map((d) => d.temperature))).toBeLessThan(0);
    expect(Math.max(...days.map((d) => d.temperature))).toBeGreaterThan(20);
  });

  it('accumulates growing-degree-days only in the frost-bounded growing season', () => {
    const days = runYears(42, 3);
    let annualGDD = 0;

    for (let i = 1; i < days.length; i++) {
      const prev = days[i - 1];
      const d = days[i];
      if (d.dayOfYear === 0) {
        annualGDD = 0; // GDD resets at the year boundary
        continue;
      }

      const delta = d.growingDegreeDays - prev.growingDegreeDays;
      expect(delta).toBeGreaterThanOrEqual(0);

      if (delta > 0) {
        // Only growing days (temperature above base) add GDD...
        expect(d.temperature).toBeGreaterThan(5);
        // ...and only within the frost-bounded growing season (last spring frost
        // to first autumn frost). Frost dates vary year to year, so this is a
        // real constraint, not a calendar month check.
        const fd = d.frostDates;
        const growing =
          (fd.lastFrost === null || d.dayOfYear > fd.lastFrost) &&
          (fd.firstFrost === null || d.dayOfYear < fd.firstFrost);
        expect(growing).toBe(true);
        annualGDD += delta;
      }
    }

    // Growth actually happens in a simulated year.
    expect(annualGDD).toBeGreaterThan(0);
  });

  it('has frost dates that differ between years, but are deterministic for a seed', () => {
    const years = 6;
    const days = runYears(42, years);

    // Frost dates are final on the last day of each year.
    const yearEndFrost: [number | null, number | null][] = [];
    for (let y = 0; y < years; y++) {
      const end = days[(y + 1) * DAYS_PER_YEAR - 1];
      yearEndFrost.push([end.frostDates.lastFrost, end.frostDates.firstFrost]);
    }

    // Winter exists in this climate.
    expect(yearEndFrost.every((fd) => fd[0] !== null && fd[1] !== null)).toBe(true);

    // Dates vary from year to year.
    let differs = false;
    for (let y = 1; y < years; y++) {
      if (
        yearEndFrost[y][0] !== yearEndFrost[0][0] ||
        yearEndFrost[y][1] !== yearEndFrost[0][1]
      ) {
        differs = true;
        break;
      }
    }
    expect(differs).toBe(true);

    // Same seed reproduces the identical history.
    expect(runYears(42, years)).toEqual(days);
  });

  it('day length varies by season', () => {
    const days = runYears(7, 1);
    const bySeason = (season: number) =>
      days.find((d) => d.season === season)!.dayLengthFraction;

    expect(bySeason(3)).toBeGreaterThan(0);
    expect(bySeason(3)).toBeLessThan(bySeason(0));
    expect(bySeason(0)).toBe(bySeason(2));
    expect(bySeason(0)).toBeLessThan(bySeason(1));

    for (const d of days) {
      expect(d.dayLengthFraction).toBeGreaterThan(0);
      expect(d.dayLengthFraction).toBeLessThan(1);
      expect(d.daylightTicks).toBe(1440 * d.dayLengthFraction);
    }
  });

  it('produces precipitation and snow cover', () => {
    const days = runYears(42, 3);
    let anyPrecipitation = false;
    let anyWinterSnow = false;

    for (const d of days) {
      expect(d.precipitation).toBeGreaterThanOrEqual(0);
      expect(d.snowCover).toBeGreaterThanOrEqual(0);
      if (d.precipitation > 0) anyPrecipitation = true;
      if (d.season === 3 && d.snowCover > 0) anyWinterSnow = true;
      // Summer months: no snow on the ground.
      if (d.month >= 3 && d.month <= 5) expect(d.snowCover).toBe(0);
    }

    expect(anyPrecipitation).toBe(true);
    expect(anyWinterSnow).toBe(true);
  });

  it('is deterministic: same seed gives an identical series, different seeds diverge', () => {
    expect(runYears(11, 2)).toEqual(runYears(11, 2));
    expect(JSON.stringify(runYears(1, 2))).not.toEqual(JSON.stringify(runYears(2, 2)));
  });
});
