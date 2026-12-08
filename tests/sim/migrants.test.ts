import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_DAY } from '../../src/sim/config.js';
import { Villager } from '../../src/sim/villager.js';
import type { World } from '../../src/sim/ecs.js';

/**
 * Admitted migrants are people (BRIEF: the council accepts or refuses migrants;
 * PLAN: newcomers bring disease and skills). Until docs/devlog/30 an admitted
 * group only added grain to the stock: seed 11 admitted 8 newcomers a year and
 * none of them ever lived in the town, which is why towns grew too slowly (M3).
 */
const SEED = 11;
const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

/** Tick until the first 'admitted' event; returns the settlement just after it. */
function untilFirstAdmission(): { s: Settlement; before: number; tick: number } {
  const s = new Settlement(SEED);
  const limit = 6 * DAYS_PER_MONTH * TICKS_PER_DAY; // the first group comes within months
  for (let t = 0; t < limit; t++) {
    const before = s.getPopulation();
    s.tick();
    if (s.drainTradeEvents().some((e) => e.startsWith('economy: admitted'))) {
      return { s, before, tick: s.getTickCount() };
    }
  }
  throw new Error('no migrant group admitted in six months');
}

describe('migrants join the town', () => {
  it('an admitted group adds living adults to the population and the genealogy', () => {
    const { s, before, tick } = untilFirstAdmission();
    expect(s.getPopulation()).toBe(before + 2);
    const living = s.getGenealogyRecords().filter((r) => !r.dead);
    expect(living).toHaveLength(s.getPopulation());
    const newcomers = s.getGenealogyRecords().filter((r) => r.bornTick === tick && r.mother === null);
    expect(newcomers).toHaveLength(2);
    for (const r of newcomers) {
      expect(r.father).toBeNull();
      expect(r.ageDays / DAYS_PER_YEAR).toBeGreaterThanOrEqual(16);
    }
    // One man and one woman, so a group can found a family.
    expect(newcomers.map((r) => r.sex).sort()).toEqual(['female', 'male']);
  }, 60_000);

  it('the newcomers are villagers in the ECS world who live, eat and can be housed', () => {
    const { s } = untilFirstAdmission();
    const world = (s as unknown as { world: World }).world;
    let alive = 0;
    for (const [, v] of world.query(Villager)) if (!v.dead) alive += 1;
    expect(alive).toBe(s.getPopulation());
  }, 60_000);

  it('a save taken after an admission restores the newcomers', () => {
    const { s } = untilFirstAdmission();
    const restored = new Settlement(SEED);
    restored.setState(structuredClone(s.getState()));
    expect(restored.getPopulation()).toBe(s.getPopulation());
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      s.tick();
      restored.tick();
    }
    expect(restored.getPopulation()).toBe(s.getPopulation());
    expect(restored.getGenealogyRecords().map((r) => r.ageDays)).toEqual(
      s.getGenealogyRecords().map((r) => r.ageDays),
    );
  }, 60_000);
});
