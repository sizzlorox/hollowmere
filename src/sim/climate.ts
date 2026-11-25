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
  private snowCover = 0;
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
}
