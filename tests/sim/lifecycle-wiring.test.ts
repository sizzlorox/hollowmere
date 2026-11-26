import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import type { VillagerRecord } from '../../src/sim/genealogy.js';

function runYears(seed: number, years: number) {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

function livingCount(state: { genealogy: unknown }): number {
  const genealogy = state.genealogy as unknown as VillagerRecord[];
  return genealogy.filter((g) => !g.dead).length;
}

describe('settlement: lifecycle is the sole population driver', () => {
  it('population stays in sync with the genealogy living count across seeds and years', () => {
    for (const seed of [1, 2, 3, 4, 5, 42]) {
      const s = runYears(seed, 3);
      const state = s.getState();
      expect(state.population).toBe(livingCount(state));
    }
  });

  it('yearly records sum deaths by cause to the total deaths', () => {
    const s = runYears(7, 3);
    const records = s.snapshot().records;
    for (const record of records) {
      expect(record.births).toBeGreaterThanOrEqual(0);
      expect(record.deaths).toBeGreaterThanOrEqual(0);
      expect(record.population).toBeGreaterThanOrEqual(0);
      const causes = record.deathsByCause;
      expect(causes.starvation + causes.cold + causes.other).toBe(
        record.deaths,
      );
    }
  });

  it('is deterministic: same seed yields identical yearly records', () => {
    const a = runYears(11, 3).snapshot().records;
    const b = runYears(11, 3).snapshot().records;
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('a newborn is mirrored into the genealogy with its parents', () => {
    const s = runYears(42, 4);
    const state = s.getState();
    const genealogy = state.genealogy as unknown as VillagerRecord[];
    const children = genealogy.filter((g) => g.bornTick !== 0);
    if (children.length > 0) {
      const child = children[0];
      expect(child.mother !== null).toBe(true);
      expect(child.ageAtDeath).toBeNull();
    }
  });
});
