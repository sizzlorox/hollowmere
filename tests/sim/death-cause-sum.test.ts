/**
 * Regression test for the death-cause schema expansion:
 *
 * The settlement now attributes every death to one bucket of the full
 * DeathCause schema (starvation, cold, oldAge, fire, disease, wolf,
 * accident, ...). The gate's verify scripts previously summed only
 * {starvation, cold, other}, which is no longer equal to deathsThisYear
 * once any other cause kills a villager (reproduced: seed 1, day 30, an
 * old-age death made deathsThisYear=1 while starvation+cold+other=0).
 *
 * This test locks in the correct invariant: deathsThisYear must equal the
 * sum of every cause bucket, and the old 3-cause sum must be provably
 * insufficient once a non-{starvation,cold,other} death occurs.
 */
import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

function allCauseSum(s: Settlement): number {
  return Object.values(s.getDeathsByCause()).reduce((a, b) => a + b, 0);
}

function threeCauseSum(s: Settlement): number {
  const c = s.getDeathsByCause();
  return c.starvation + c.cold + c.other;
}

describe('deaths-by-cause: all-cause invariant', () => {
  it('deathsThisYear equals the sum of every cause bucket', () => {
    const s = new Settlement(1);
    for (let t = 0; t < 40 * TICKS_PER_DAY; t++) {
      s.tick();
    }
    expect(s.getState().deathsThisYear).toBe(allCauseSum(s));
  });

  it('the {starvation, cold, other} sum is insufficient once another cause kills', () => {
    const s = new Settlement(5);
    for (let t = 0; t < 100 * TICKS_PER_DAY; t++) {
      s.tick();
    }
    const all = allCauseSum(s);
    const three = threeCauseSum(s);
    // Seed 5 loses a villager to wolves on day 97: at least one death is
    // attributed outside {starvation, cold, other}, so the 3-cause sum
    // undercounts deathsThisYear. The verify scripts' old invariant is
    // therefore invalid and must sum every bucket instead.
    expect(all).toBeGreaterThan(0);
    expect(three).toBeLessThan(all);
  });
});
