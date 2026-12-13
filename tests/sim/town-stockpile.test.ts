import { describe, it, expect } from 'vitest';
import { campOrigin } from '../../src/sim/camp.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { init, tick } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';

/**
 * The town stockpile that supplies construction materials stands at the camp.
 * It used to sit at world tile (0,0): on day one all eight settlers walked
 * about 128 tiles to the map corner for the first build's materials and back,
 * so for most of the first morning the camera on the camp showed nobody.
 */
describe('day one: the founders stay at their camp', () => {
  it('no settler strays far from the camp in the first game day (seed 42)', () => {
    const camp = campOrigin(generateWorld(42));
    init(42);
    let farthest = 0;
    let where = '';
    for (let t = 0; t < 720; t++) {
      tick();
      if (t % 20 !== 0) continue;
      for (const v of renderState().villagers) {
        const d = Math.max(Math.abs(v.x - camp.x), Math.abs(v.y - camp.y));
        if (d > farthest) {
          farthest = d;
          where = `tick ${t}: ${v.name} at ${v.x},${v.y}, camp ${camp.x},${camp.y}`;
        }
      }
    }
    // Hauling within the town's working radius is fine; a trip to the map
    // corner is not.
    expect(farthest, where).toBeLessThan(24);
  });
});
