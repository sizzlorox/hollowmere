import simData from '../../data/sim.json';
import type { SimCalendar } from '../../data/sim.d';

export const TICKS_PER_DAY: number = simData.calendar.ticksPerDay;
export const DAYS_PER_MONTH: number = simData.calendar.daysPerMonth;
export const MONTHS_PER_YEAR: number = simData.calendar.monthsPerYear;
export const TICKS_PER_YEAR: number =
  TICKS_PER_DAY * DAYS_PER_MONTH * MONTHS_PER_YEAR;

export const calendar = simData.calendar as SimCalendar;
