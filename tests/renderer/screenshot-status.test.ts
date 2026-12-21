import { describe, it, expect } from 'vitest';
import { screenshotReady } from '../../src/renderer/screenshot-status.js';

/**
 * `npm run screenshot` captures as soon as window.Hollowmere.status() says
 * ready. At day 0 the sim needs no fast-forward and was ready before the art
 * manifest finished preloading, so a Y1 M1 capture showed 1881 coloured
 * placeholders instead of the game. Ready must wait for the art.
 */
describe('screenshot status: ready only once the frame can show the game', () => {
  const all = { simReady: true, artReady: true, dataArrived: true };

  it('is ready when the sim is on its date, the art has loaded and the requested data arrived', () => {
    expect(screenshotReady(all)).toBe(true);
  });

  it('is not ready while the art is still loading, even with the sim on its date', () => {
    expect(screenshotReady({ ...all, artReady: false })).toBe(false);
  });

  it('is not ready before the sim reaches its date, or before panel/overlay data arrives', () => {
    expect(screenshotReady({ ...all, simReady: false })).toBe(false);
    expect(screenshotReady({ ...all, dataArrived: false })).toBe(false);
  });
});
