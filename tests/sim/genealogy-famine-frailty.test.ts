/**
 * Bug (docs/devlog/40 #1): starvation picked its victim uniformly over all ages,
 * so a town that survived two famines lost its prime-age adults as often as its
 * frail elders and toddlers. Seed 3 lost 160 people to hunger and ended year 40
 * with a life-table e0 of 9.1 y, outside M4's plausible 15-60 y.
 *
 * In real famines the old and the very young die first and older children and
 * young adults are the hardiest. The victim draw is weighted by
 * `lifecycle.exposureFrailtyByAge` for the exposure deaths (starvation, cold);
 * every other cause keeps its own draw.
 */
import { describe, it, expect } from 'vitest';
import { Genealogy } from '../../src/sim/genealogy.js';
import type { DeathCause } from '../../src/sim/needs.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

/** Fresh town of `ages.length` villagers with the given ages; kill one by `cause` and return its age. */
function victimAge(seed: number, ages: number[], cause: DeathCause): number {
  const g = new Genealogy(seed);
  g.init(ages.length);
  const vs = g.getVillagers() as ReadonlyArray<{ ageDays: number }>;
  ages.forEach((a, i) => {
    vs[i].ageDays = a * DAYS_PER_YEAR;
  });
  const id = g.recordDeath(cause);
  return Math.floor(g.getVillagers()[id!].ageDays / DAYS_PER_YEAR);
}

/** Share of `trials` single deaths that land on a villager aged `age`. */
function shareHitting(age: number, ages: number[], cause: DeathCause, trials = 400): number {
  let hits = 0;
  for (let s = 0; s < trials; s++) if (victimAge(s + 1, ages, cause) === age) hits++;
  return hits / trials;
}

describe('exposure deaths fall on the frail first', () => {
  // Half prime-age adults, half elders: uniform would hit each half 50%.
  const adultsAndElders = [25, 25, 25, 25, 70, 70, 70, 70];
  // Half older children, half toddlers.
  const childrenAndToddlers = [10, 10, 10, 10, 1, 1, 1, 1];

  it('starvation takes elders well over half the time against prime-age adults', () => {
    expect(shareHitting(70, adultsAndElders, 'starvation')).toBeGreaterThan(0.7);
  });

  it('cold takes elders well over half the time too', () => {
    expect(shareHitting(70, adultsAndElders, 'cold')).toBeGreaterThan(0.7);
  });

  it('starvation takes toddlers before older children', () => {
    expect(shareHitting(1, childrenAndToddlers, 'starvation')).toBeGreaterThan(0.6);
  });

  it('mouths that cannot work go before the hands that bring in the harvest', () => {
    // Killing a 50-year-old field hand first deepens the labour-bound famine
    // spiral (needs.ts fieldsBroughtIn); in the 8x50 balance that turned two
    // more towns into crashes (docs/devlog/40).
    expect(shareHitting(1, [1, 1, 1, 1, 50, 50, 50, 50], 'starvation')).toBeGreaterThan(0.6);
  });

  it('prime-age adults are never spared outright: a town of adults still starves', () => {
    expect(shareHitting(25, [25, 25, 25, 25], 'starvation', 20)).toBe(1);
  });

  it('other causes keep their own draw: a fire is still blind to age', () => {
    const share = shareHitting(70, adultsAndElders, 'fire');
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
  });

  it('the weights live in data/sim.json, positive and ordered by age', () => {
    const bands = (simData.lifecycle as { exposureFrailtyByAge?: Array<{ fromYears: number; weight: number }> })
      .exposureFrailtyByAge;
    expect(bands).toBeDefined();
    expect(bands![0].fromYears).toBe(0);
    for (let i = 1; i < bands!.length; i++) expect(bands![i].fromYears).toBeGreaterThan(bands![i - 1].fromYears);
    for (const b of bands!) expect(b.weight).toBeGreaterThan(0);
  });
});
