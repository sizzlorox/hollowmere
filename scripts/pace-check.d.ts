// Hand-written typings for ./pace-check.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
export const PACE_GAME_MINUTES_PER_SECOND: number;
export const PACE_TOLERANCE: number;
export const MAX_JUMP_TILES: number;
export const MIN_FPS: number;
export const MIN_WALKED_TILES: number;
export interface PaceWindow {
  seconds: number;
  gameMinutes: number;
  frames: number;
  maxJump: number;
  maxJumpKey: string | null;
  walked: number;
}
export function paceProblems(w: PaceWindow): string[];
