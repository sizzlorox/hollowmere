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
 *  - The ground holds the rain and dries out day by day; crops grow by the
 *    day's warmth and the water in it (cropGrowthShare).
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
import type { SimClimate, SimDayRhythm } from '../../data/sim.d.js';

const DAYS_PER_YEAR = 360;
const DAYS_PER_SEASON = 90;
const TICKS_PER_DAY = 1440;

/** Share of day `dayOfYear` that is daylight: a sinusoidal annual curve,
 *  longest at mid-summer, shortest at mid-winter. Day 0 and day 180 (starts of
 *  spring and autumn) are equal. */
export function dayLengthOn(dayOfYear: number): number {
  const { dayLengthBase, dayLengthAmplitude } = simData.climate;
  const fraction = dayLengthBase + dayLengthAmplitude * Math.sin((2 * Math.PI * dayOfYear) / DAYS_PER_YEAR);
  // Round to kill floating-point noise (e.g. sin(pi) !== 0 exactly).
  return Math.round(fraction * 1e6) / 1e6;
}

/** Temperature of `dayOfYear` on the seasonal curve, before the day's noise:
 *  coldest in winter, warmest in summer, freezing between. */
export function usualTemperature(dayOfYear: number): number {
  const { temperatureAnnualMean, temperatureAnnualAmplitude, temperaturePeakDay } = simData.climate;
  return temperatureAnnualMean + temperatureAnnualAmplitude * Math.cos((2 * Math.PI * (dayOfYear - temperaturePeakDay)) / DAYS_PER_YEAR);
}

/** Degrees above climate.growingDegreeBase at which a crop grows its fastest. */
const FULL_GROWTH_DEGREES = 8;
/** Water in the ground, mm of rain, that is all a crop can use. */
export const MOIST_SOIL_MM = 12;
/** Share of the water in the ground that dries off or drains away in a day. */
const SOIL_DRYING_PER_DAY = 0.05;

/** How much of its fastest growth a crop makes on a day of `temperature` with
 *  `soilMoisture` mm in the ground, 0..1: a warm day in dust grows nothing. */
export function cropGrowthShare(temperature: number, soilMoisture: number): number {
  const warmth = Math.min(1, Math.max(0, (temperature - simData.climate.growingDegreeBase) / FULL_GROWTH_DEGREES));
  return warmth * Math.min(1, soilMoisture / MOIST_SOIL_MM);
}

/** Sunrise and sunset, minutes since midnight. */
export interface SunTimes {
  readonly sunrise: number;
  readonly sunset: number;
}

/** `daylightTicks` of light centred on noon. */
export function sunAround(daylightTicks: number): SunTimes {
  const sunrise = Math.round((TICKS_PER_DAY - daylightTicks) / 2);
  return { sunrise, sunset: TICKS_PER_DAY - sunrise };
}

/** When the sun rises and sets on `dayOfYear` (0..359). */
export function sunTimes(dayOfYear: number): SunTimes {
  return sunAround(TICKS_PER_DAY * dayLengthOn(dayOfYear));
}

/** The hours a town keeps on one day, minutes since midnight: work from dawn
 *  to dusk, the evening at home until bedtime, then sleep until dawn. */
export interface DayHours {
  readonly dawn: number;
  readonly dusk: number;
  readonly bedtime: number;
}

const rhythm: SimDayRhythm = simData.dayRhythm;

/** Every day's hours, by day of the year: the scorer asks each minute. */
const HOURS: readonly DayHours[] = Array.from({ length: DAYS_PER_YEAR }, (_, dayOfYear) => {
  const { sunrise, sunset } = sunTimes(dayOfYear);
  return {
    dawn: Math.max(rhythm.earliestStartHour * 60, sunrise - rhythm.startBeforeSunriseMinutes),
    dusk: sunset,
    bedtime: Math.min(rhythm.latestBedHour * 60, Math.max(rhythm.earliestBedHour * 60, sunset + rhythm.eveningMinutes)),
  };
});

/** The town's hours on `dayOfYear` (0..359; data/sim.json dayRhythm). */
export function dayHours(dayOfYear: number): DayHours {
  return HOURS[dayOfYear];
}

/**
 * The settlers arrive with the thaw. March 1 of this climate averages
 * -2.5 C under a deep pack (later years' Spring day 0 lies under 8-13 units),
 * but the exiles set out once the snow broke: Year 1 opens in a warm spell
 * that lifts the seasonal curve by OPENING_THAW_WARMTH on day 0 and fades
 * linearly to nothing by OPENING_THAW_DAYS, where the curve itself reaches
 * the same ~6 C. Year 1 Spring M1-M2 therefore sits near 6 C (5-10 C before
 * the +/-4 C daily noise) instead of dipping below freezing.
 *
 * What is left of the winter are drifts, OPENING_DRIFTS of snow cover on
 * day 0, shrinking linearly to nothing by OPENING_DRIFT_DAYS. The renderer
 * draws snow above snowLine(cover) = 1 - cover / 2 (at 0.5, elevation 0.75:
 * the peaks, ~1% of worldgen land, above even a camp on a rise) and in drift
 * patches on driftShare(cover) of the ground below it (~7% at 0.5). The
 * drifts follow the calendar, not the daily temperature: melting them by the
 * +/-4 C noise turned the map all white or all green within a day. They are
 * reported on top of the weather's own pack (snapshot), and being a function
 * of the date they need no saved state.
 *
 * None of this draws RNG, so the weather series is unchanged. Only
 * presentation and ecology read this climate's temperature and snow cover.
 */
export const OPENING_THAW_WARMTH = 9;
export const OPENING_THAW_DAYS = 45;
export const OPENING_DRIFTS = 0.6;
export const OPENING_DRIFT_DAYS = 6;

/** Snow cover of the opening drifts on `dayOfYear` of `year`. */
export function openingDrifts(year: number, dayOfYear: number): number {
  if (year !== 0 || dayOfYear < 0 || dayOfYear >= OPENING_DRIFT_DAYS) return 0;
  return OPENING_DRIFTS * (1 - dayOfYear / OPENING_DRIFT_DAYS);
}
/** Year 1's last spring frost fell before the settlers arrived (day -1), so
 *  the growing season is open from day 0 (ecology needs a known last frost)
 *  and a frost inside the thaw still moves it later. */
export const OPENING_LAST_FROST = -1;

/** Extra warmth of the Year 1 opening thaw on `dayOfYear` of `year`. */
export function openingThaw(year: number, dayOfYear: number): number {
  if (year !== 0 || dayOfYear < 0 || dayOfYear >= OPENING_THAW_DAYS) return 0;
  return OPENING_THAW_WARMTH * (1 - dayOfYear / OPENING_THAW_DAYS);
}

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
  soilMoisture: number; // mm of rain held in the ground, 0..unbounded
  growingDegreeDays: number; // accumulated this year, resets at year boundary
  frostDates: { lastFrost: number | null; firstFrost: number | null };
}

/** Whether plants grow on day `day` of the year: after the last frost so far
 *  and before autumn's first. Neither is known ahead, so a date still null
 *  bars nothing. */
export function inGrowingSeason({ lastFrost, firstFrost }: ClimateSnapshot['frostDates'], day: number): boolean {
  return (lastFrost === null || day > lastFrost) && (firstFrost === null || day < firstFrost);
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
  private snowCover = 0; // the weather's own pack; see openingDrifts()
  private soilMoisture = MOIST_SOIL_MM; // the thaw leaves the ground wet
  private growingDegreeDays = 0;
  private lastFrost: number | null = OPENING_LAST_FROST;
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

    this.dayLengthFraction = dayLengthOn(today);
    this.daylightTicks = TICKS_PER_DAY * this.dayLengthFraction;

    // Temperature: the seasonal curve plus daily noise.
    const baseTemp = usualTemperature(today) + openingThaw(this.year, today);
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
    if (inGrowingSeason({ lastFrost: this.lastFrost, firstFrost: this.firstFrost }, today) && this.temperature > base) {
      this.growingDegreeDays += this.temperature - base;
    }

    // Precipitation.
    this.precipitation = 0;
    if (this.rng.nextFloat() < this.tuning.seasonPrecipitationChance[season]) {
      this.precipitation = this.rng.nextFloat() * 5;
    }
    this.soilMoisture = this.soilMoisture * (1 - SOIL_DRYING_PER_DAY) + this.precipitation;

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
      snowCover: this.snowCover + openingDrifts(this.year, this.dayOfYear),
      soilMoisture: this.soilMoisture,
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
    soilMoisture: number;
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
      soilMoisture: this.soilMoisture,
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
    /** Absent in saves from before the ground held water. */
    soilMoisture?: number;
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

    const soilMoisture = state.soilMoisture === undefined ? MOIST_SOIL_MM : state.soilMoisture;
    if (typeof soilMoisture !== 'number' || !Number.isFinite(soilMoisture) || soilMoisture < 0) {
      throw new RangeError('climate.setState: soilMoisture must be a non-negative number');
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
    this.soilMoisture = soilMoisture;
    this.growingDegreeDays = growingDegreeDays;
    this.lastFrost = lastFrost;
    this.firstFrost = firstFrost;
    this.rng.setState(state.rng);
  }
}
