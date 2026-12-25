import { describe, it, expect } from 'vitest';
import { EconomySystem, FULL_TABLE } from '../../src/sim/economy.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

// M5 (docs/devlog/29): seed 7's wool climbed through the last third of a
// 25-year run. The tailor stops at its cloth target, so wool shorn every day
// from a growing flock had no sink. Sheep are shorn and cows milked only while
// the store is below what the workshops that use the product will draw: the
// output's stock target times the recipe's input per unit.

function runDays(econ: EconomySystem, days: number, population: number): void {
  for (let t = 0; t < days * TICKS_PER_DAY; t++) {
    econ.tick(t, 1, population, t % TICKS_PER_DAY === 0, undefined, FULL_TABLE);
  }
}

function flock(species: string, head: number): EconomySystem {
  const econ = new EconomySystem(7, new Map());
  econ.addPasture();
  econ.addAnimals(species, head);
  return econ;
}

describe('raw livestock products stop at what the workshops will use', () => {
  it('a flock with nothing to weave does not pile wool up without end', () => {
    // 20 sheep shear 1 kg a day. In summer (season 1) wool rots 2% a day,
    // so without a cap the store settles near 50 kg; the tailor's cloth target
    // (20 units x 2 wool) caps it at 40.
    const econ = flock('sheep', 20);
    runDays(econ, 300, 10);
    const wool = econ.getStock('wool');
    expect(wool).toBeGreaterThan(30);
    expect(wool).toBeLessThanOrEqual(41);
  });

  it('shearing resumes once the tailor draws the store down', () => {
    const econ = flock('sheep', 20);
    runDays(econ, 200, 10);
    const capped = econ.getStock('wool');
    econ.addBuilding('tailor');
    econ.addBuilding('tanner');
    runDays(econ, 30, 10);
    // The tailor turned wool into cloth, and the flock kept the store topped up.
    expect(econ.getStock('cloth')).toBeGreaterThan(0);
    expect(econ.getStock('wool')).toBeGreaterThan(capped * 0.5);
  });
});
