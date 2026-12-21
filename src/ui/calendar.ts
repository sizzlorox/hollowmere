/**
 * The one way to print a game date. The sim's calendar fields are 0-based
 * (Clock.year = floor(ticks / ticksPerYear), month 0..11, dayOfMonth 0..29);
 * every surface the observer reads (HUD, chronicle, statistics) shows the
 * human calendar instead: the first year is Y1, the first month M1, the
 * first day 1.
 */
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../sim/config.js';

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
