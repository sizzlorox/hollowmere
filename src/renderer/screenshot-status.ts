/** What `window.Hollowmere.status()` reports, for `npm run screenshot`. */
export interface ScreenshotStatus {
  /** The world is on screen at its start date (after any fast-forward), drawn
   *  with its art, with any requested panel or overlay data in. */
  readonly ready: boolean;
  readonly tickCount: number;
  /** Game day (0-based) of the latest render state. */
  readonly day: number;
  /** Rejected URL params. */
  readonly errors: readonly string[];
}

/** Whether a capture now shows the game: the sim reached its start date, the
 *  art finished loading (before that every entity is a coloured placeholder;
 *  at day 0 there is no fast-forward to hide the load), and the requested
 *  panel and overlay data arrived. */
export function screenshotReady(s: { simReady: boolean; artReady: boolean; dataArrived: boolean }): boolean {
  return s.simReady && s.artReady && s.dataArrived;
}
