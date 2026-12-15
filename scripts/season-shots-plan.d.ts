// Hand-written typings for ./season-shots-plan.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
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

/** What one saved frame reported on window.Hollowmere. */
export interface ShotResult {
  name: string;
  placeholderCount: number | undefined | null;
  placeholderKeys?: Record<string, number> | null;
  standInCount?: number | undefined | null;
  standInKeys?: Record<string, number> | null;
}

export interface ShotCheck {
  errors: string[];
  onScreen: { key: string; frames: number; shots: string[] }[];
}

export function seasonShots(calendar: { daysPerMonth: number; monthsPerYear: number }): SeasonShot[];

export function openingShots(calendar: { daysPerMonth: number; monthsPerYear: number }): SeasonShot[];

export function shotSet(
  name: string,
  calendar: { daysPerMonth: number; monthsPerYear: number },
): { shots: SeasonShot[]; out: string; table: string };

export function placeholderFailures(results: ShotResult[]): string[];

export function checkShots(results: ShotResult[], assets: Record<string, { standIn?: unknown }>): ShotCheck;

export function shotTable(set: string, results: ShotResult[], check: ShotCheck): string[];

export const TABLE_START: string;
export const TABLE_END: string;

export function spliceTable(doc: string | null, table: string[]): string;

export function shotReport(results: ShotResult[]): string[];
