/** Fallback canvas size when no browser window is available (node, tests). */
export const FALLBACK_W = 960;
export const FALLBACK_H = 640;

/** The canvas size: the whole browser viewport, so no blank page shows beside
 *  the map. Falls back per axis when the window is missing or reports an
 *  invalid size. */
export function viewportSize(
  win: { innerWidth: number; innerHeight: number } | undefined,
): { width: number; height: number } {
  const pick = (v: number | undefined, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
  return {
    width: pick(win?.innerWidth, FALLBACK_W),
    height: pick(win?.innerHeight, FALLBACK_H),
  };
}
