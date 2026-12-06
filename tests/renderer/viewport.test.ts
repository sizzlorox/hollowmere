import { describe, expect, it } from 'vitest';
import { viewportSize } from '../../src/renderer/viewport.js';

describe('viewportSize', () => {
  it('fills the browser window so no blank page shows beside the canvas', () => {
    expect(viewportSize({ innerWidth: 1264, innerHeight: 655 })).toEqual({
      width: 1264,
      height: 655,
    });
  });

  it('falls back to 960x640 when there is no window (node, tests)', () => {
    expect(viewportSize(undefined)).toEqual({ width: 960, height: 640 });
  });

  it('falls back when the window reports a zero or invalid size', () => {
    expect(viewportSize({ innerWidth: 0, innerHeight: 0 })).toEqual({
      width: 960,
      height: 640,
    });
    expect(viewportSize({ innerWidth: NaN, innerHeight: 500 })).toEqual({
      width: 960,
      height: 500,
    });
  });
});
