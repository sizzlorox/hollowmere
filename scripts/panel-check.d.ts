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

export const MIN_CANVAS_SHARE: number;
export const OPENED_PANELS: readonly string[];

export function isConsoleProblem(type: string, text: string): boolean;

export function panelCheckProblems(
  snap: PanelSnapshot,
  expect: { overlayIds: readonly string[]; briefCharts: readonly string[] },
): string[];
