/**
 * A starved town of a hundred used to linger as one villager for up to
 * seventeen years (docs/devlog/77-towns-die-again.md, queue manual:a064ed34).
 * Now its last few hungry people leave, and it stands empty.
 */
import { describe, expect, it } from 'vitest';
import simData from '../../data/sim.json';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Settlement } from '../../src/sim/settlement.js';
import { withFoodPool } from '../food-pool.js';

const FEW = simData.migrant.abandonPopulation;

/** Ten days of a town of `people`, hungry since the harvest or not. */
function tenDays(people: number, starvedSinceHarvest: boolean): Settlement {
  const town = new Settlement(11);
  town.buildContext().applyKill(town.getPopulation() - people, 'disease');
  town.setState({ ...withFoodPool(town.getState(), 2000), starvedSinceHarvest });
  for (let t = 0; t < 10 * TICKS_PER_DAY; t++) town.tick();
  return town;
}

const gone = (town: Settlement) => town.getGenealogyRecords().filter((r) => r.causeOfDeath === 'left');

describe('the last people of a starved town', () => {
  it('give up as soon as they are fewer than its founders', () => {
    const founders = simData.settlement.startingPopulation;
    expect(tenDays(founders - 1, true).getPopulation()).toBe(0);
    expect(tenDays(founders, true).getPopulation()).toBe(founders);
  });

  it('leave together, and are not counted among its dead', () => {
    const town = tenDays(FEW, true);
    expect(town.getPopulation()).toBe(0);
    expect(gone(town)).toHaveLength(FEW);
    expect(town.getGenealogyRecords().every((r) => r.dead)).toBe(true);
    expect(town.getVillagers().every((v) => v.dead)).toBe(true);
    const deaths = Object.values(town.getDeathsByCause()).reduce((a, b) => a + b, 0);
    expect(deaths + FEW).toBe(town.getGenealogyRecords().length);
  });

  it('stay when there is one more of them', () => {
    const town = tenDays(FEW + 1, true);
    expect(town.getPopulation()).toBe(FEW + 1);
    expect(gone(town)).toHaveLength(0);
  });

  it('stay when nobody has starved since the harvest', () => {
    const town = tenDays(FEW, false);
    expect(town.getPopulation()).toBe(FEW);
    expect(gone(town)).toHaveLength(0);
  });

  it('are still gone after a save and load', () => {
    const town = tenDays(FEW, true);
    const loaded = new Settlement(11);
    loaded.setState(town.getState());
    expect(loaded.getPopulation()).toBe(0);
    expect(gone(loaded)).toHaveLength(FEW);
  });
});
