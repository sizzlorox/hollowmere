import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, DAYS_PER_MONTH, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

// A mother can only conceive, and give birth, when her own home has a free slot.
// If deaths and births leave one home full while another has room, a pregnancy
// waits forever and the town stalls below its housing capacity. Seed 1 lost a
// villager in its first year and hit exactly that (docs/devlog/21-acceptance-m0-m3.md).
describe('settlement homes stay balanced as villagers are born and die', () => {
  it('never leaves a home full while another home has two or more free slots', () => {
    // Seed 5 loses a villager to wolves on day 97, so a home empties mid-year.
    const settlement = new Settlement(5);
    const capacity = simData.settlement.houseCapacity;
    const ticksPerMonth = TICKS_PER_DAY * DAYS_PER_MONTH;
    let deathsSeen = 0;
    for (let t = 1; t <= TICKS_PER_YEAR; t++) {
      settlement.tick();
      if (t % ticksPerMonth !== 0) continue;
      const occupancy = settlement.getHomeOccupancy();
      const housed = occupancy.reduce((a, b) => a + b, 0);
      expect(housed).toBe(settlement.getPopulation());
      expect(Math.max(...occupancy)).toBeLessThanOrEqual(capacity);
      expect(Math.max(...occupancy) - Math.min(...occupancy)).toBeLessThanOrEqual(1);
      deathsSeen = Object.values(settlement.getDeathsByCause()).reduce((a, b) => a + b, 0);
    }
    // The property is only exercised if someone actually died.
    expect(deathsSeen + settlement.snapshot().records.reduce((n, r) => n + r.deaths, 0)).toBeGreaterThan(0);
  }, 120_000);
});
