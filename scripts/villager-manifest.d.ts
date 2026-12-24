// Hand-written typings for ./villager-manifest.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export interface SheetInfo {
  cell: number;
  perDirection: number;
  anchor: number[];
}

export function readSheet(file: string, root?: string, feetSeenFrom?: string): SheetInfo;
export function sheetFile(key: string): string;
export function entryFor(spec: Json, sheet: Json, info: SheetInfo): Json;
export function buildFragments(spec: Json, root?: string): Record<string, string>;
