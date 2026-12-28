/** The measured skylines see-through.ts judges buildings by (src/renderer/roofline.ts). */
import { describe, it, expect } from 'vitest';
import committed from '../../assets/rooflines.json';
import { measureRooflines } from '../../scripts/rooflines.mjs';
import { measureRoofline, roofAt } from '../../src/renderer/roofline.js';

describe('rooflines', () => {
  it('assets/rooflines.json is what the building PNGs measure (else: npm run rooflines)', () => {
    const measured = measureRooflines();
    expect(Object.keys(measured).length).toBeGreaterThan(100);
    expect(committed).toEqual(measured);
  });

  it('finds the top opaque pixel of a column, in the first frame only', () => {
    // 16 x 4 sheet of two 8 x 4 frames; opaque at (0, 2), (4, 1) and, in the second frame, (8, 0).
    const rgba = new Uint8Array(16 * 4 * 4);
    for (const [x, y] of [
      [0, 2],
      [0, 3],
      [4, 1],
      [8, 0],
    ])
      rgba[(y * 16 + x) * 4 + 3] = 255;
    const line = measureRoofline({ width: 16, rgba }, 8, 4);
    expect(line).toEqual([2, 1]);
    expect(roofAt(line, 1)).toBe(2);
    expect(roofAt(line, 3)).toBe(1);
    expect(roofAt(line, -5)).toBeNull();
    expect(roofAt(line, 40)).toBeNull();
  });
});
