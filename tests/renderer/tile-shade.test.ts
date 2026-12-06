import { describe, it, expect } from 'vitest';
import { shade, speckles } from '../../src/renderer/tile-shade.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255);
}

describe('shade: lighten/darken a placeholder tile colour', () => {
  it('lightens with a positive amount and darkens with a negative one', () => {
    const base = '#6fa84f';
    expect(lum(shade(base, 0.25))).toBeGreaterThan(lum(base));
    expect(lum(shade(base, -0.25))).toBeLessThan(lum(base));
  });

  it('returns a valid #rrggbb string and clamps at white/black', () => {
    expect(shade('#808080', 0)).toBe('#808080');
    expect(shade('#ffffff', 1)).toBe('#ffffff');
    expect(shade('#000000', -1)).toBe('#000000');
    expect(shade('#6fa84f', 0.4)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('speckles: deterministic texture dots inside the floor diamond', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(speckles(7, 12)).toEqual(speckles(7, 12));
    expect(speckles(7, 12)).not.toEqual(speckles(8, 12));
  });

  it('returns the requested count, every dot strictly inside the diamond', () => {
    const dots = speckles(3, 40);
    expect(dots).toHaveLength(40);
    for (const { dx, dy } of dots) {
      expect(Math.abs(dx) / HALF_TW + Math.abs(dy) / HALF_TH).toBeLessThan(0.85);
    }
  });
});
