/**
 * The one way to print a game date, and to read one. The sim's calendar fields are 0-based
 * (Clock.year = floor(ticks / ticksPerYear), month 0..11, dayOfMonth 0..29);
 * every surface the observer reads (HUD, chronicle, statistics) shows the
 * human calendar instead: the first year is Y1, the first month M1, the
 * first day 1.
 */
import { GameClock } from '../sim/clock.js';
import { calendar, DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_DAY } from '../sim/config.js';

/** 0-based sim year as "Y1". */
export function yearLabel(year: number): string {
  return `Y${year + 1}`;
}

/** 0-based sim year and month as "Y1 M1". */
export function dateLabel(year: number, month: number): string {
  return `${yearLabel(year)} M${month + 1}`;
}

/** A month index since world start (the statistics x axis) as "Y1 M1". */
export function monthIndexLabel(monthIndex: number): string {
  const whole = Math.floor(monthIndex);
  return dateLabel(Math.floor(whole / MONTHS_PER_YEAR), whole % MONTHS_PER_YEAR);
}

/** A fractional month index since world start as "Y1 M1 d8": the statistics
 *  x axis while its history spans less than a month. */
export function monthIndexDayLabel(monthIndex: number): string {
  const whole = Math.floor(monthIndex);
  const day = Math.min(DAYS_PER_MONTH - 1, Math.floor((monthIndex - whole) * DAYS_PER_MONTH + 1e-9));
  return `${monthIndexLabel(whole)} d${day + 1}`;
}

/** The HUD's date: 0-based sim year, month and day as "Year 1  M1 day 1". */
export function hudDateLabel(year: number, month: number, dayOfMonth: number): string {
  return `Year ${year + 1}  M${month + 1} day ${dayOfMonth + 1}`;
}

/** Game minute as HH:MM. */
export function gameClockLabel(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = Math.floor(minute % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function clockAt(tick: number): GameClock {
  const clock = new GameClock(calendar);
  clock.ticks = tick;
  return clock;
}

/** The game day a sim tick falls on, "Y1 M2 D6". */
export function tickDayLabel(tick: number): string {
  const { year, month, dayOfMonth } = clockAt(tick);
  return `${dateLabel(year, month)} D${dayOfMonth + 1}`;
}

/** The game date of a sim tick, "Y1 M2 D6 16:30". */
export function tickDateLabel(tick: number): string {
  return `${tickDayLabel(tick)} ${gameClockLabel(clockAt(tick).timeOfDay)}`;
}

/** The sim tick a game date like "Y1 M2 D6 16:30" names. Parts left out are
 *  the first: "D5" is Y1 M1 D5 00:00, "16:30" is the first afternoon. */
export function tickOfDate(text: string): number {
  const parts = /^(?:Y(\d+))?\s*(?:M(\d+))?\s*(?:D(\d+))?\s*(?:(\d{1,2}):(\d{2}))?$/i.exec(text.trim());
  const [year, month, day, hour, minute] = (parts ?? []).slice(1).map((p, i) => Number(p ?? (i < 3 ? 1 : 0)));
  const inCalendar =
    year >= 1 &&
    month >= 1 &&
    month <= MONTHS_PER_YEAR &&
    day >= 1 &&
    day <= DAYS_PER_MONTH &&
    hour < 24 &&
    minute < 60;
  if (text.trim() === '' || !inCalendar) throw new Error(`"${text}" is not a game date like "Y1 M2 D6 16:30"`);
  const days = ((year - 1) * MONTHS_PER_YEAR + month - 1) * DAYS_PER_MONTH + day - 1;
  return days * TICKS_PER_DAY + hour * 60 + minute;
}
