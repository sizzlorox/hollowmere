/**
 * pace-check.js: the verdict of `npm run check-pace` over one live window at
 * 1x (scripts/check-pace.mjs gathers the numbers from the page). Pure.
 *
 * 1x must feel like Banished (docs/notes/pace.md): game time runs no faster
 * than PACE_GAME_MINUTES_PER_SECOND, and every villager walks: no drawn
 * villager moves more than MAX_JUMP_TILES between two consecutive frames.
 * The window must also prove something: the clock ran, frames were drawn and
 * villagers actually walked, so a paused or frozen page cannot pass.
 */

/** The chosen 1x pace: game minutes per real second (docs/notes/pace.md). A
 *  game day (1440 minutes) takes 6 real minutes. */
export const PACE_GAME_MINUTES_PER_SECOND = 4;

/** Timer slack on the pace: the worker clock carries fractions, so over a
 *  window of seconds it is off by at most a tick or two. */
export const PACE_TOLERANCE = 0.05;

/** Largest distance (tiles) a drawn villager may move between two frames. */
export const MAX_JUMP_TILES = 1;

/** Below this many frames a second the window cannot judge motion. */
export const MIN_FPS = 5;

/** Villagers must walk at least this many tiles in all over the window. */
export const MIN_WALKED_TILES = 3;

/**
 * @param {{ seconds: number, gameMinutes: number, frames: number,
 *   maxJump: number, maxJumpKey: string | null, walked: number }} w
 * @returns {string[]} problems; empty when the window passes
 */
export function paceProblems(w) {
  const problems = [];
  const rate = w.seconds > 0 ? w.gameMinutes / w.seconds : NaN;
  const ceiling = PACE_GAME_MINUTES_PER_SECOND * (1 + PACE_TOLERANCE);
  if (!(w.seconds > 0)) problems.push(`window too short: ${w.seconds} s`);
  if (rate > ceiling) {
    problems.push(
      `game time runs at ${rate.toFixed(2)} game min/s, faster than the 1x pace ${PACE_GAME_MINUTES_PER_SECOND}`,
    );
  }
  if (!(rate >= PACE_GAME_MINUTES_PER_SECOND / 2)) {
    problems.push(`game time runs at ${rate.toFixed(2)} game min/s: the clock is not running at 1x, nothing to judge`);
  }
  if (!(w.frames >= MIN_FPS * w.seconds)) {
    problems.push(`only ${w.frames} frames in ${w.seconds.toFixed(1)} s: too few to judge motion`);
  }
  if (w.maxJump > MAX_JUMP_TILES) {
    problems.push(
      `${w.maxJumpKey} jumped ${w.maxJump.toFixed(2)} tiles between two frames (max ${MAX_JUMP_TILES}): it teleported`,
    );
  }
  if (!(w.walked >= MIN_WALKED_TILES)) {
    problems.push(`villagers walked only ${w.walked.toFixed(2)} tiles: no motion to judge`);
  }
  return problems;
}
