import { describe, expect, it } from 'vitest';
import { Disasters } from '../../src/sim/disasters.js';
import { fireMaterial, layFireMap, type FireSite } from '../../src/sim/fire-map.js';

const W = 12;
const HOUSE = 1 * W + 1;
const CAMP = 5 * W + 5;

const site = (typeId: string, gx: number, gy: number, state = 'active'): FireSite => ({ typeId, gx, gy, state });
/** A finished well with `bucketLine` of a full line passing buckets from it. */
const manned = (gx: number, gy: number, bucketLine = 1, state = 'active'): FireSite => ({
  ...site('well', gx, gy, state),
  bucketLine,
});

function lay(sites: FireSite[], seed = 1): Disasters {
  const d = new Disasters(seed, W, W);
  layFireMap(d, sites);
  return d;
}

const calmDay = (tick: number): Parameters<Disasters['advanceDay']>[0] => ({
  tick,
  dayOfYear: 10,
  season: 0,
  temperature: 10,
  precipitation: 1,
  wind: { dx: 0, dy: 0 },
  foodStockKg: 1e6,
  population: 10,
  herdSize: 0,
  cropAcres: 0,
  wolfPop: 0,
  hasHealer: false,
  hasQuarantine: false,
  hasMigrant: false,
  flood: null,
  malnutrition: 0,
  crowding: 0,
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

  it('a bucket line from a well next door puts fires out sooner, the more people the better', () => {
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
    const house = site('woodenHouse', 1, 1);
    expect(burningAfterADay([house, site('well', 3, 1)])).toBe(100); // nobody there
    const full = burningAfterADay([house, manned(3, 1)]);
    expect(full).toBeLessThan(70);
    const short = burningAfterADay([house, manned(3, 1, 1 / 3)]);
    expect(short).toBeGreaterThan(full);
    expect(short).toBeLessThan(100);
  });

  it('the camp has no buckets until a well is dug, and says how its fire went out', () => {
    const endings = (sites: FireSite[]): Set<string> => {
      const how = new Set<string>();
      for (let seed = 0; seed < 40; seed++) {
        const d = lay(sites, seed);
        d.trigger('fire', { x: 5, y: 5 });
        d.takeEvents();
        for (let day = 1; d.isBurning(CAMP); day++) {
          for (const e of d.advanceDay(calmDay(day * 1440)).events)
            if (e.type === 'fire' && e.x === 5 && e.y === 5) how.add(e.description);
        }
      }
      return how;
    };
    expect([...endings([])]).toEqual(['fire burnt out']);
    expect(endings([manned(7, 7, 1, 'under construction')])).toEqual(new Set(['fire burnt out']));
    expect(endings([site('well', 7, 7)])).toEqual(new Set(['fire burnt out'])); // nobody there
    expect(endings([manned(7, 7)])).toContain('fire put out by a bucket line');
  });

  it('a fire goes on where the building has gone since, and burns out there', () => {
    const d = lay([site('woodenHouse', 1, 1)]);
    d.trigger('fire', { x: 1, y: 1 });
    d.takeEvents();
    layFireMap(d, []);
    expect(d.canIgnite(HOUSE)).toBe(false);
    expect(d.burningTiles()).toMatchObject([{ x: 1, y: 1 }]);
    const fires = [1, 2, 3].flatMap((day) => d.advanceDay(calmDay(day * 1440)).events).filter((e) => e.type === 'fire');
    expect(fires).toMatchObject([{ x: 1, y: 1, description: 'fire burnt out' }]);
  });

  it('bare ground a building once stood on does not catch', () => {
    const d = lay([site('woodenHouse', 1, 1)]);
    layFireMap(d, []);
    expect(d.canIgnite(HOUSE)).toBe(false);
  });

  it('draws the same natural fires whatever order the map was laid in', () => {
    const strikes = (relaid: boolean): number[] => {
      const houses = [site('woodenHouse', 1, 1), site('woodenHouse', 10, 10)];
      const d = lay(relaid ? [] : houses, 5);
      if (relaid) layFireMap(d, houses);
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
