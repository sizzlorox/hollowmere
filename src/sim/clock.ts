/**
 * Fixed game clock: 1 tick = 1 game minute. The clock advances by exactly one minute
 * per tick and never skips, even if the renderer drops frames at high speed.
 * All derived calendar fields are pure functions of the tick count, so the clock is
 * fully deterministic for a given seed (the seed drives systems, not the clock).
 */

export interface CalendarSpec {
  ticksPerDay: number;
  daysPerMonth: number;
  monthsPerYear: number;
}

export class GameClock {
  /** Game minutes elapsed since the world started. */
  ticks = 0;

  private readonly ticksPerDay: number;
  private readonly daysPerMonth: number;
  private readonly monthsPerYear: number;

  constructor(spec: CalendarSpec) {
    if (
      !Number.isFinite(spec.ticksPerDay) ||
      spec.ticksPerDay <= 0 ||
      !Number.isFinite(spec.daysPerMonth) ||
      spec.daysPerMonth <= 0 ||
      !Number.isFinite(spec.monthsPerYear) ||
      spec.monthsPerYear <= 0
    ) {
      throw new RangeError('clock: calendar spec must be positive finite numbers');
    }
    this.ticksPerDay = spec.ticksPerDay;
    this.daysPerMonth = spec.daysPerMonth;
    this.monthsPerYear = spec.monthsPerYear;
  }

  get ticksPerYear(): number {
    return this.ticksPerDay * this.daysPerMonth * this.monthsPerYear;
  }

  /** Advance the simulation by exactly one game minute. */
  step(): void {
    this.ticks += 1;
  }

  /** Minute of the current day, 0..ticksPerDay-1. */
  get timeOfDay(): number {
    return this.ticks % this.ticksPerDay;
  }

  /** Day index within the current year, 0..daysPerYear-1. */
  get dayOfYear(): number {
    return Math.floor(this.ticks / this.ticksPerDay) % (this.daysPerMonth * this.monthsPerYear);
  }

  /** Day of the current month, 0..daysPerMonth-1. */
  get dayOfMonth(): number {
    return Math.floor(this.ticks / this.ticksPerDay) % this.daysPerMonth;
  }

  /** Month of the current year, 0..monthsPerYear-1. */
  get month(): number {
    return Math.floor(this.dayOfYear / this.daysPerMonth);
  }

  /** Completed years since the world started (0 in the first year). */
  get year(): number {
    return Math.floor(this.ticks / this.ticksPerYear);
  }

  /** Season index, 0..3 for a 4-season year. */
  get season(): number {
    return Math.floor(this.month / 3);
  }
}
