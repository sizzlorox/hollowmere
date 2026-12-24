/** A well dug late in a town's life can stand beyond the fire grid: its line
 *  still puts out the fires within its reach. */
import { describe, expect, it } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';

describe('a well just outside the fire grid', () => {
  it('its bucket line puts out a fire in its reach', () => {
    let out = 0;
    let manned = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = new Settlement(seed);
      const { world } = s.agentView();
      const put = (typeId: string, x: number, y: number): number => {
        const e = world.createEntity();
        world.addComponent(e, Position, { x, y });
        world.addComponent(e, Building, { typeId, state: 'active' });
        return e;
      };
      // No map: the camp is (0,0), so the fire grid runs from -6 to 5.
      put('woodenHouse', -5, -5);
      put('well', -8, -5);
      s.strikeDisaster('fire', { x: -5, y: -5 });
      for (let i = 0; i < TICKS_PER_DAY - 1; i++) s.tick();
      if (s.getBurningTiles().length > 0) manned++;
      s.tick();
      if (!s.getBurningTiles().some((t) => t.x === -5 && t.y === -5)) out++;
    }
    expect(manned).toBe(60);
    expect(out).toBeGreaterThan(18);
  }, 120_000);
});
