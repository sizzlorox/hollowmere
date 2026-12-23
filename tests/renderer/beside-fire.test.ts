/** Nobody is drawn in the campfire: movers go round it (beside-fire.ts) and
 *  the flame sorts among them (systems/campfire.ts). */
import { describe, it, expect } from 'vitest';
import { besideFire } from '../../src/renderer/beside-fire.js';
import { entityDepth } from '../../src/renderer/frame-entities.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import { campfireDepth } from '../../src/renderer/systems/campfire.js';

const FIRE = { x: 10, y: 10 };
const screen = (p: { x: number; y: number }) => ({ x: (p.x - p.y) * HALF_TW, y: (p.x + p.y) * HALF_TH });

describe('beside the campfire', () => {
  it('one on the fire tile is drawn clear of the flames, level with them', () => {
    const [at, fire] = [screen(besideFire(FIRE, FIRE)), screen(FIRE)];
    expect(Math.abs(at.x - fire.x)).toBeGreaterThan(24);
    expect(at.y).toBeCloseTo(fire.y);
  });

  it('one a tile or more away, or in a town with no camp, is drawn where it stands', () => {
    for (const p of [{ x: 11, y: 10 }, { x: 10, y: 9 }, { x: 14, y: 3 }]) expect(besideFire(p, FIRE)).toEqual(p);
    expect(besideFire(FIRE, null)).toEqual(FIRE);
  });

  it('a walker crossing the tile curves round it: no hop from one step to the next', () => {
    let last = besideFire({ x: 8.5, y: 10 }, FIRE);
    for (let x = 8.5; x <= 11.5; x += 0.05) {
      const p = besideFire({ x, y: 10 }, FIRE);
      expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThan(0.1);
      last = p;
    }
  });

  it('the flame is behind who stands at it or in front, and before who stands further back', () => {
    const depth = campfireDepth(FIRE.x, FIRE.y);
    const beside = besideFire(FIRE, FIRE);
    expect(entityDepth(beside.x, beside.y, 'villager')).toBeGreaterThan(depth);
    expect(entityDepth(11, 10, 'villager')).toBeGreaterThan(depth);
    expect(entityDepth(9, 10, 'villager')).toBeLessThan(depth);
  });
});
