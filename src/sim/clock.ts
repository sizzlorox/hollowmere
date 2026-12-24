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

/** Hour of day 1 the live game opens at. The sim still starts at tick 0
 *  (midnight); the game simulates the settlers' first night headlessly and
 *  opens once day 1 is in full light (spring sunrise is about 06:00, full
 *  light an hour later) and the settlers are up and out at work. */
export const OPENING_HOUR = 7;

/** The tick the live game opens at: OPENING_HOUR on day 1. */
export function openingTick(ticksPerDay: number): number {
  return Math.round((OPENING_HOUR * ticksPerDay) / 24);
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

  /** The calendar of the day `ticks` is in. Asked for some twenty times a game
   *  minute and the same all day, so it is worked out once a day; `ticks` may
   *  also be set outright, to any day (a load). */
  private today(): CalendarDay {
    const { day, ticks, ticksPerDay } = this;
    if (ticks >= day.start && ticks < day.start + ticksPerDay) return day;
    const index = Math.floor(ticks / ticksPerDay);
    const dayOfYear = index % (this.daysPerMonth * this.monthsPerYear);
    const month = Math.floor(dayOfYear / this.daysPerMonth);
    return (this.day = {
      start: index * ticksPerDay,
      dayOfYear,
      dayOfMonth: index % this.daysPerMonth,
      month,
      season: Math.floor(month / 3),
    });
  }
  private day: CalendarDay = { start: NaN, dayOfYear: 0, dayOfMonth: 0, month: 0, season: 0 };

  /** Minute of the current day, 0..ticksPerDay-1. */
  get timeOfDay(): number {
    return this.ticks - this.today().start;
  }

  /** Day index within the current year, 0..daysPerYear-1. */
  get dayOfYear(): number {
    return this.today().dayOfYear;
  }

  /** Day of the current month, 0..daysPerMonth-1. */
  get dayOfMonth(): number {
    return this.today().dayOfMonth;
  }

  /** Month of the current year, 0..monthsPerYear-1. */
  get month(): number {
    return this.today().month;
  }

  /** Completed years since the world started (0 in the first year). */
  get year(): number {
    return Math.floor(this.ticks / this.ticksPerYear);
  }

  /** Season index, 0..3 for a 4-season year. */
  get season(): number {
    return this.today().season;
  }
}

/** One day of the calendar. */
interface CalendarDay {
  /** Its first tick. */
  readonly start: number;
  readonly dayOfYear: number;
  readonly dayOfMonth: number;
  readonly month: number;
  readonly season: number;
}
