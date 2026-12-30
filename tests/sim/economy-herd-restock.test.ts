/**
 * docs/devlog/41-balance-50x50.md (M5): seed 45 kept a single cow for years
 * (one animal cannot breed), then lost it; milk and cheese sat at zero for the
 * last eleven years of a 30-year run while the dairy stood. A trader came about
 * once every three years, so the only way back for the herd almost never came.
 *
 * Each spring a town whose workshop needs a species' product (milk for the
 * dairy, wool for the tailor) and that keeps fewer than a breeding pair buys a
 * pair at market. It barters for them as it does with traders, from the goods
 * it holds a surplus of, kilogram for kilogram of the pair's meat: nothing
 * appears for free.
 */
import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import simData from '../../data/tuning.js';

const cattle = simData.livestock.species.find((s) => s.id === 'cattle')!;
const PAIR_PRICE = 2 * cattle.meatPerSlaughter;
/** The barter keeps this much of each good (the trader rule in economy.ts). */
const KEPT = 100;

function head(econ: EconomySystem, species: string): number {
  let n = 0;
  for (const p of econ.getState().pastures) n += p.animals.get(species) ?? 0;
  return n;
}

/** A town with a pasture holding `cows` cattle and some hens, and `logKg` of logs. */
function town(cows: number, logKg: number, dairy = true): EconomySystem {
  const econ = new EconomySystem(4, new Map([['log', logKg]]));
  if (dairy) econ.addBuilding('dairy');
  econ.addPasture();
  econ.addAnimals('chicken', 6);
  if (cows > 0) econ.addAnimals('cattle', cows);
  return econ;
}

/** One tick in a new spring (the season's herd round runs on its first tick). */
function spring(econ: EconomySystem): void {
  econ.tick(1, 0, 10, false, undefined, FULL_TABLE);
}

describe('economy: a town restocks a lost herd its workshop needs', () => {
  it.each([0, 1])('with %s cows and a dairy, spring brings a breeding pair, paid from surplus goods', (cows) => {
    const econ = town(cows, 500);
    const logsBefore = econ.getStock('log');
    spring(econ);
    expect(head(econ, 'cattle')).toBeGreaterThanOrEqual(2);
    // Logs are also gathered every tick (at most a kilogram).
    expect(econ.getStock('log')).toBeLessThanOrEqual(logsBefore - PAIR_PRICE + 1);
  });

  it('pays only from the surplus: no surplus to barter, no cattle', () => {
    const econ = town(1, KEPT + PAIR_PRICE - 5);
    spring(econ);
    expect(head(econ, 'cattle')).toBe(1);
    expect(econ.getStock('log')).toBeGreaterThan(KEPT + PAIR_PRICE - 5);
  });

  it('food and firewood are never bartered for it', () => {
    const econ = new EconomySystem(
      4,
      new Map([
        ['firewood', 1000],
        ['food', 1000],
        ['driedFood', 0],
      ]),
    );
    econ.addBuilding('dairy');
    econ.addPasture();
    spring(econ);
    expect(head(econ, 'cattle')).toBe(0);
    expect(econ.getStock('firewood')).toBeCloseTo(1000, 6);
    expect(econ.getStock('food')).toBe(1000);
  });

  it('no dairy, no cattle bought', () => {
    const econ = town(0, 500, false);
    const logs = econ.getStock('log');
    spring(econ);
    expect(head(econ, 'cattle')).toBe(0);
    expect(econ.getStock('log')).toBeGreaterThanOrEqual(logs);
  });

  it('a town with a breeding pair buys none', () => {
    const econ = town(2, 500);
    const logs = econ.getStock('log');
    spring(econ);
    expect(econ.getStock('log')).toBeGreaterThanOrEqual(logs);
  });

  it('buys once a year, not every tick of spring', () => {
    const econ = town(0, 5000);
    spring(econ);
    // Cattle that die again within the same spring wait for the next one.
    econ.setState({
      ...econ.getState(),
      pastures: econ
        .getState()
        .pastures.map((p) => ({ ...p, animals: new Map([...p.animals].filter(([s]) => s !== 'cattle')) })),
    });
    const logs = econ.getStock('log');
    for (let t = 2; t < 50; t++) econ.tick(t, 0, 10, false, undefined, FULL_TABLE);
    expect(head(econ, 'cattle')).toBe(0);
    expect(econ.getStock('log')).toBeGreaterThanOrEqual(logs);
  });
});
