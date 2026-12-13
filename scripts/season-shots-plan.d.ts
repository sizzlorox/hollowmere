export interface SeasonShot {
  name: string;
  what: string;
  seed: number;
  day: number;
  hour: number;
  select?: string;
  panel?: string;
  debug?: string;
  zoom?: number;
}

export function seasonShots(calendar: { daysPerMonth: number; monthsPerYear: number }): SeasonShot[];

export function openingShots(calendar: { daysPerMonth: number; monthsPerYear: number }): SeasonShot[];

export function shotSet(
  name: string,
  calendar: { daysPerMonth: number; monthsPerYear: number },
): { shots: SeasonShot[]; out: string };

export function placeholderFailures(
  results: { name: string; placeholderCount: number | undefined | null; standInCount?: number | undefined | null }[],
): string[];

export function shotReport(
  results: { name: string; placeholderCount: number | undefined | null; standInCount?: number | undefined | null }[],
): string[];
