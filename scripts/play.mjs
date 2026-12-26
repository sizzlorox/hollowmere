/**
 * How the check-* scripts play the running game from one moment to the next.
 * The game pauses itself on the tick (window.Hollowmere.pauseAt) and says when
 * the frame, the HUD and the panels show it, so what is read or shot next is
 * that moment.
 */

/** Press `speed`, let the town run to `tick` and pause it there. Resolves with
 *  the tick the page then shows. */
export function playTo(page, speed, tick) {
  return page.evaluate(
    ([to, at]) => {
      const shown = window.Hollowmere.pauseAt(to);
      document.querySelector(`button[data-speed="${at}"]`).click();
      return shown;
    },
    [tick, speed],
  );
}

/** Let a paused town run `minutes` on at `speed`. */
export async function playOn(page, speed, minutes) {
  const now = await page.evaluate(() => window.Hollowmere.status().tickCount);
  return playTo(page, speed, now + minutes);
}

/** Wait until the page shows a paused town as it is now: after opening it, or
 *  after a click that picks someone or moves the camera. */
export function settled(page) {
  return page.evaluate(() => window.Hollowmere.pauseAt(window.Hollowmere.status().tickCount));
}

/** Play a paused town at `speed` until what `look` reads off the page is
 *  `wanted`, and return it, the town paused at that moment. Looks every quarter
 *  of a second of play. */
export async function playUntil(page, speed, look, wanted, what, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const now = await look();
    if (wanted(now)) return now;
    if (Date.now() > deadline) throw new Error(`${what} never showed; the page shows: ${JSON.stringify(now)}`);
    await playOn(page, speed, speed);
  }
}
