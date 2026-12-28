/** Nobody is drawn in the campfire: every walk glide goes round the tiles to
 *  stand beside (stand-beside.ts), and the flame sorts among the villagers. */
import { afterEach, describe, it, expect } from 'vitest';
import { StandBeside, standBeside } from '../../src/renderer/stand-beside.js';
import { walkGlide } from '../../src/renderer/interpolate.js';
import { entityDepth } from '../../src/renderer/frame-entities.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import { campfireDepth } from '../../src/renderer/systems/campfire.js';

const FIRE = { x: 10, y: 10 };
const OTHER = { x: 20, y: 4 };
const screen = (p: { x: number; y: number }) => ({ x: (p.x - p.y) * HALF_TW, y: (p.x + p.y) * HALF_TH });
const scene = new StandBeside();
scene.tiles = [FIRE, OTHER];

afterEach(() => {
  standBeside.tiles = [];
});

describe('standing beside a tile', () => {
  it('one on any listed tile is drawn clear of it, level with it', () => {
    for (const tile of [FIRE, OTHER]) {
      const [at, centre] = [screen(scene.draw(tile)), screen(tile)];
      expect(Math.abs(at.x - centre.x)).toBeGreaterThan(24);
      expect(at.y).toBeCloseTo(centre.y);
    }
  });

  it('one a tile or more away, or in a scene with no such tile, is drawn where it stands', () => {
    for (const p of [
      { x: 11, y: 10 },
      { x: 10, y: 9 },
      { x: 14, y: 3 },
    ])
      expect(scene.draw(p)).toEqual(p);
    expect(new StandBeside().draw(FIRE)).toEqual(FIRE);
  });

  it('a walker crossing the tile curves round it: no hop from one step to the next', () => {
    let last = scene.draw({ x: 8.5, y: 10 });
    for (let x = 8.5; x <= 11.5; x += 0.05) {
      const p = scene.draw({ x, y: 10 });
      expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThan(0.1);
      last = p;
    }
  });

  it('every walk glide draws by the shared list, and still ends each walk on its own tile', () => {
    standBeside.tiles = [FIRE];
    const glide = walkGlide();
    expect(glide.at('villager:1', 10, 10, 0)).toEqual(scene.draw(FIRE));
    let last = scene.draw(FIRE);
    for (let now = 250; now <= 1000; now += 16) last = glide.at('villager:1', 11, 10, now);
    expect(last).toEqual({ x: 11, y: 10 });
  });

  it('the flame is behind who stands at it or in front, and before who stands further back', () => {
    const depth = campfireDepth(FIRE.x, FIRE.y);
    const beside = scene.draw(FIRE);
    expect(entityDepth(beside.x, beside.y, 'villager')).toBeGreaterThan(depth);
    expect(entityDepth(11, 10, 'villager')).toBeGreaterThan(depth);
    expect(entityDepth(9, 10, 'villager')).toBeLessThan(depth);
  });
});
