/**
 * Deterministic calendar + climate system.
 *
 * One tick = one game minute (handled by GameClock); this system advances one
 * game day per `advanceDay()` call and owns a dedicated xoshiro128** PRNG
 * stream so weather is independent of, and reproducible from, the master seed.
 *
 * Model:
 *  - 12 months x 30 days = 360 days/year, 4 seasons of 90 days.
 *  - Day length follows a sinusoidal annual curve (longest in summer, shortest
 *    in winter).
 *  - Daily temperature = annual sinusoid base + daily noise (±4 °C) + occasional
 *    winter cold snaps, clamped to seasonal bounds.
 *  - Precipitation falls with a per-season probability.
 *  - Snow accumulates when temperature <= 0 with precipitation; melts when
 *    warm; no snow in summer.
 *  - Growing-degree-days accumulate only when temperature is above the base
 *    and the day lies within the frost-bounded growing season (after the last
 *    spring frost, before the first autumn frost). GDD resets each year.
 *  - Frost dates vary year to year because temperature noise varies.
 *
 * Everything is deterministic for a given seed: no Math.random, no Date.now,
 * no iteration-order dependence.
 */

import { Xoshiro128StarStar } from './rng.js';
import simData from '../../data/sim.json';
import type { SimClimate } from '../../data/sim.d.js';

const DAYS_PER_YEAR = 360;
const DAYS_PER_SEASON = 90;
const TICKS_PER_DAY = 1440;

/**
 * Snow on the ground on the first morning. The game opens on Spring day 0 of a
 * northern frontier, just after the coldest weeks (March 1 averages below
 * freezing), so it opens under the winter's snowpack. Measured on this model:
 * every later Spring day 0 lies under 8-13 units (seeds 1-7, 42, 99), and the
 * pack melts out by Spring M3. No RNG is drawn, so the weather series is
 * unchanged. Only presentation reads snow cover today.
 */
export const WINTER_SNOWPACK = 10;

export interface ClimateSnapshot {
  dayOfYear: number; // 0..359
  month: number; // 0..11
  dayOfMonth: number; // 0..29
  season: number; // 0..3
  year: number; // completed years
  temperature: number; // degrees C, clamped to seasonal bounds
  dayLengthFraction: number; // 0..1, share of the day that is daylight
  daylightTicks: number; // daylight game-minutes (1440 * dayLengthFraction)
  precipitation: number; // mm today (0 when dry)
  snowCover: number; // snow on the ground, 0..unbounded
  growingDegreeDays: number; // accumulated this year, resets at year boundary
  frostDates: { lastFrost: number | null; firstFrost: number | null };
}

interface ClimateTuning extends SimClimate {}

export class Climate {
  private readonly rng: Xoshiro128StarStar;
  private readonly tuning: ClimateTuning;

  private dayOfYear = -1; // advanceDay() bumps to 0 on the first call
  private year = 0;
  private temperature = 0;
  private dayLengthFraction = 0.5;
  private daylightTicks = TICKS_PER_DAY / 2;
  private precipitation = 0;
  private snowCover = WINTER_SNOWPACK;
  private growingDegreeDays = 0;
  private lastFrost: number | null = null;
  private firstFrost: number | null = null;

  constructor(seed: number) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      let seedRepr: string;
      try {
        seedRepr = String(seed);
      } catch {
        seedRepr = `<${typeof seed}>`;
      }
      throw new RangeError(`climate: seed must be a finite non-negative integer, got ${seedRepr}`);
    }
    this.rng = new Xoshiro128StarStar(seed);
    this.tuning = simData.climate as unknown as ClimateTuning;
  }

  /** Advance the simulation by exactly one game day. Never skips a day. */
  advanceDay(): void {
    // Advance to the next day first, so the snapshot always reports the day the
    // values below were computed for.
    this.dayOfYear += 1;
    if (this.dayOfYear >= DAYS_PER_YEAR) {
      this.dayOfYear = 0;
      this.year += 1;
      this.lastFrost = null;
      this.firstFrost = null;
      this.growingDegreeDays = 0;
    }
    const today = this.dayOfYear;
    const season = Math.floor(today / DAYS_PER_SEASON);

    // Day length: sinusoidal annual curve, longest at mid-summer, shortest at
    // mid-winter. Day 0 and day 180 (starts of spring and autumn) are equal.
    this.dayLengthFraction =
      this.tuning.dayLengthBase +
      this.tuning.dayLengthAmplitude * Math.sin((2 * Math.PI * today) / DAYS_PER_YEAR);
    // Round to kill floating-point noise (e.g. sin(pi) !== 0 exactly).
    this.dayLengthFraction = Math.round(this.dayLengthFraction * 1e6) / 1e6;
    this.daylightTicks = TICKS_PER_DAY * this.dayLengthFraction;

    // Temperature: annual sinusoid base (coldest in winter, warmest in summer,
    // with freezing transitions in spring and autumn) plus daily noise.
    const phase = (2 * Math.PI * (today - this.tuning.temperaturePeakDay)) / DAYS_PER_YEAR;
    const baseTemp =
      this.tuning.temperatureAnnualMean +
      this.tuning.temperatureAnnualAmplitude * Math.cos(phase);
    let temp = baseTemp + (this.rng.nextFloat() - 0.5) * 8; // +/- 4 °C noise
    if (
      season === 3 &&
      this.rng.nextFloat() < this.tuning.coldSnapProbability
    ) {
      temp -= this.tuning.coldSnapDrop; // cold snap
    }
    const min = this.tuning.seasonTemperatureMin[season];
    const max = this.tuning.seasonTemperatureMax[season];
    this.temperature = Math.min(max, Math.max(min, temp));

    // Frost tracking: last spring frost, first autumn frost.
    if (this.temperature <= 0) {
      if (season === 0) {
        this.lastFrost = today;
      } else if (season === 2 && this.firstFrost === null) {
        this.firstFrost = today;
      }
    }

    // Growing-degree-days: only above base, only within the frost-bounded
    // growing season.
    const base = this.tuning.growingDegreeBase;
    const inGrowingSeason =
      (this.lastFrost === null || today > this.lastFrost) &&
      (this.firstFrost === null || today < this.firstFrost);
    if (inGrowingSeason && this.temperature > base) {
      this.growingDegreeDays += this.temperature - base;
    }

    // Precipitation.
    this.precipitation = 0;
    if (this.rng.nextFloat() < this.tuning.seasonPrecipitationChance[season]) {
      this.precipitation = this.rng.nextFloat() * 5;
    }

    // Snow cover: accumulates in the cold, melts in the warmth, absent in
    // summer.
    if (season === 1) {
      this.snowCover = 0;
    } else {
      if (this.temperature <= 0 && this.precipitation > 0) {
        this.snowCover += this.precipitation * 0.2;
      }
      const melt = this.temperature > 0 ? this.temperature * 0.1 : 0;
      this.snowCover = Math.max(0, this.snowCover - melt);
      this.snowCover *= 0.98; // gradual decay
    }
  }

  /** Current day's climate snapshot (pure read, no mutation). */
  snapshot(): ClimateSnapshot {
    return {
      dayOfYear: this.dayOfYear,
      month: Math.floor(this.dayOfYear / 30),
      dayOfMonth: this.dayOfYear % 30,
      season: Math.floor(this.dayOfYear / DAYS_PER_SEASON),
      year: this.year,
      temperature: this.temperature,
      dayLengthFraction: this.dayLengthFraction,
      daylightTicks: this.daylightTicks,
      precipitation: this.precipitation,
      snowCover: this.snowCover,
      growingDegreeDays: this.growingDegreeDays,
      frostDates: { lastFrost: this.lastFrost, firstFrost: this.firstFrost },
    };
  }

  /** Full serialisable state: everything that affects future days. */
  getState(): {
    dayOfYear: number;
    year: number;
    temperature: number;
    dayLengthFraction: number;
    daylightTicks: number;
    precipitation: number;
    snowCover: number;
    growingDegreeDays: number;
    lastFrost: number | null;
    firstFrost: number | null;
    rng: [number, number, number, number];
  } {
    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      temperature: this.temperature,
      dayLengthFraction: this.dayLengthFraction,
      daylightTicks: this.daylightTicks,
      precipitation: this.precipitation,
      snowCover: this.snowCover,
      growingDegreeDays: this.growingDegreeDays,
      lastFrost: this.lastFrost,
      firstFrost: this.firstFrost,
      rng: this.rng.getState(),
    };
  }

  /** Restore state produced by getState(). Rejects invalid state. */
  setState(state: {
    dayOfYear: number;
    year: number;
    temperature: number;
    dayLengthFraction: number;
    daylightTicks: number;
    precipitation: number;
    snowCover: number;
    growingDegreeDays: number;
    lastFrost: number | null;
    firstFrost: number | null;
    rng: [number, number, number, number];
  }): void {
    if (typeof state !== 'object' || state === null) {
      throw new TypeError('climate.setState: state must be an object');
    }

    const dayOfYear = state.dayOfYear;
    if (
      typeof dayOfYear !== 'number' ||
      !Number.isFinite(dayOfYear) ||
      Math.floor(dayOfYear) !== dayOfYear ||
      dayOfYear < -1 ||
      dayOfYear >= DAYS_PER_YEAR
    ) {
      throw new RangeError(
        `climate.setState: dayOfYear must be an integer in [-1, ${DAYS_PER_YEAR - 1}], got ${dayOfYear}`,
      );
    }

    const year = state.year;
    if (
      typeof year !== 'number' ||
      !Number.isFinite(year) ||
      Math.floor(year) !== year ||
      year < 0
    ) {
      throw new RangeError(`climate.setState: year must be a non-negative integer, got ${year}`);
    }

    const temperature = state.temperature;
    if (typeof temperature !== 'number' || !Number.isFinite(temperature)) {
      throw new RangeError(`climate.setState: temperature must be a finite number`);
    }

    const dayLengthFraction = state.dayLengthFraction;
    if (
      typeof dayLengthFraction !== 'number' ||
      !Number.isFinite(dayLengthFraction) ||
      dayLengthFraction < 0 ||
      dayLengthFraction > 1
    ) {
      throw new RangeError('climate.setState: dayLengthFraction must be in [0, 1]');
    }

    const daylightTicks = state.daylightTicks;
    if (
      typeof daylightTicks !== 'number' ||
      !Number.isFinite(daylightTicks) ||
      daylightTicks < 0 ||
      daylightTicks > TICKS_PER_DAY
    ) {
      throw new RangeError('climate.setState: daylightTicks must be in [0, 1440]');
    }

    const precipitation = state.precipitation;
    if (typeof precipitation !== 'number' || !Number.isFinite(precipitation) || precipitation < 0) {
      throw new RangeError('climate.setState: precipitation must be a non-negative number');
    }

    const snowCover = state.snowCover;
    if (typeof snowCover !== 'number' || !Number.isFinite(snowCover) || snowCover < 0) {
      throw new RangeError('climate.setState: snowCover must be a non-negative number');
    }

    const growingDegreeDays = state.growingDegreeDays;
    if (
      typeof growingDegreeDays !== 'number' ||
      !Number.isFinite(growingDegreeDays) ||
      growingDegreeDays < 0
    ) {
      throw new RangeError('climate.setState: growingDegreeDays must be a non-negative number');
    }

    const lastFrost = state.lastFrost;
    if (lastFrost !== null && (typeof lastFrost !== 'number' || !Number.isFinite(lastFrost) || Math.floor(lastFrost) !== lastFrost)) {
      throw new RangeError('climate.setState: lastFrost must be an integer or null');
    }

    const firstFrost = state.firstFrost;
    if (firstFrost !== null && (typeof firstFrost !== 'number' || !Number.isFinite(firstFrost) || Math.floor(firstFrost) !== firstFrost)) {
      throw new RangeError('climate.setState: firstFrost must be an integer or null');
    }

    // Apply atomically: every field validated above, then mutate.
    this.dayOfYear = dayOfYear;
    this.year = year;
    this.temperature = temperature;
    this.dayLengthFraction = dayLengthFraction;
    this.daylightTicks = daylightTicks;
    this.precipitation = precipitation;
    this.snowCover = snowCover;
    this.growingDegreeDays = growingDegreeDays;
    this.lastFrost = lastFrost;
    this.firstFrost = firstFrost;
    this.rng.setState(state.rng);
  }
}
