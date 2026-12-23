import { describe, expect, it } from 'vitest';
import { Disasters } from '../../src/sim/disasters.js';
import { fireMaterial, layFireMap, type FireSite } from '../../src/sim/fire-map.js';

const W = 12;
const CAMP_WELL = 6 * W + 6;
const HOUSE = 1 * W + 1; // in the corner, out of reach of the camp's well

const site = (typeId: string, gx: number, gy: number, state = 'active'): FireSite => ({ typeId, gx, gy, state });

function lay(sites: FireSite[], seed = 1): Disasters {
  const d = new Disasters(seed, W, W);
  layFireMap(d, CAMP_WELL, sites);
  return d;
}

const calmDay = (tick: number): Parameters<Disasters['advanceDay']>[0] => ({
  tick, dayOfYear: 10, season: 0, temperature: 10, precipitation: 1, wind: { dx: 0, dy: 0 },
  foodStockKg: 1e6, population: 10, herdSize: 0, cropAcres: 0, wolfPop: 0,
  hasHealer: false, hasQuarantine: false, hasTrader: false, hasMigrant: false, hasRiver: false,
  malnutrition: 0, crowding: 0,
});

describe('fire map', () => {
  it('knows wood from stone, and that fields and wells do not burn', () => {
    expect(fireMaterial('woodenHouse')).toBe('wood');
    expect(fireMaterial('stoneHouse')).toBe('stone');
    expect(fireMaterial('field')).toBeNull();
    expect(fireMaterial('well')).toBeNull();
  });

  it('lets a finished building burn, not a site still being built nor bare ground', () => {
    expect(lay([]).canIgnite(HOUSE)).toBe(false);
    expect(lay([site('woodenHouse', 1, 1, 'planned')]).canIgnite(HOUSE)).toBe(false);
    expect(lay([site('woodenHouse', 1, 1)]).canIgnite(HOUSE)).toBe(true);
  });

  it('ignores buildings outside the grid instead of failing', () => {
    expect(() => lay([site('woodenHouse', -1, 3), site('woodenHouse', 12, 40)])).not.toThrow();
  });

  it('a well built next door puts fires out sooner', () => {
    const burningAfterADay = (sites: FireSite[]): number => {
      let burning = 0;
      for (let seed = 0; seed < 100; seed++) {
        const d = lay(sites, seed);
        d.trigger('fire', { x: 1, y: 1 });
        d.advanceDay(calmDay(1440));
        if (d.isBurning(HOUSE)) burning++;
      }
      return burning;
    };
    expect(burningAfterADay([site('woodenHouse', 1, 1)])).toBe(100);
    expect(burningAfterADay([site('woodenHouse', 1, 1), site('well', 3, 1)])).toBeLessThan(70);
  });

  it('draws the same natural fires whatever order the map was laid in', () => {
    const strikes = (relaid: boolean): number[] => {
      const houses = [site('woodenHouse', 1, 1), site('woodenHouse', 10, 10)];
      const d = lay(relaid ? [] : houses, 5);
      if (relaid) layFireMap(d, CAMP_WELL, houses);
      const out: number[] = [];
      for (let day = 1; day <= 60_000 && out.length < 3; day++) {
        for (const e of d.advanceDay(calmDay(day * 1440)).effects) if (e.kind === 'ignite') out.push(e.y * W + e.x);
      }
      return out;
    };
    const laidOnce = strikes(false);
    expect(laidOnce.length).toBeGreaterThan(0);
    expect(strikes(true)).toEqual(laidOnce);
  });
});
