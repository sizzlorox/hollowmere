// Hand-written typings for ./panel-check.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
export interface PanelSnapshot {
  label: string;
  consoleErrors: string[];
  canvasShare: number;
  folded: Record<string, boolean>;
  overlayButtons: string[];
  overlaysDrawn: Record<string, number>;
  chronicle: { entries: number; jump: { entry: string; expected: string; marker: string | null } | null };
  /** value: the chart's headline as shown (e.g. "17", "0"). */
  charts: { id: string; marks: number; noData: boolean; value?: string }[];
  overlaps: { a: string; b: string; rect: { left: number; top: number; right: number; bottom: number } }[];
}

/** A live ?debug=1 session: the debug menu's buttons, and per click whether
 *  the control bar confirmed the spawn and the chronicle listed it. */
export interface DebugMenuSnapshot {
  /** The menu rendered on a page opened without ?debug=1. */
  normalModeMenu: boolean;
  buttons: string[];
  spawns: { type: string; status: string; chronicled: boolean }[];
}

export const MIN_CANVAS_SHARE: number;
export const OPENED_PANELS: readonly string[];

export function isConsoleProblem(type: string, text: string): boolean;

export function panelCheckProblems(
  snap: PanelSnapshot,
  expect: { overlayIds: readonly string[]; briefCharts: readonly string[] },
): string[];

export function debugMenuProblems(snap: DebugMenuSnapshot, expect: { disasters: readonly string[] }): string[];
