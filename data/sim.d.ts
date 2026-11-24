export interface SimCalendar {
  ticksPerDay: number;
  daysPerMonth: number;
  monthsPerYear: number;
}

declare const simData: {
  calendar: SimCalendar;
  seasons: string[];
};
export default simData;
