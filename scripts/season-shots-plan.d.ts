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

export function placeholderFailures(
  results: { name: string; placeholderCount: number | undefined | null }[],
): string[];
