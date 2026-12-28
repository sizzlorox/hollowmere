import { describe, it, expect } from 'vitest';
import { familyOf, lifeEventMood, needsMood, situationMood, villagerMood, type Situation } from '../src/sim/mood.js';
import { createNeeds } from '../src/sim/needs.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';

const DAY = TICKS_PER_DAY;

function rec(id: number, over: Partial<VillagerRecord> = {}): VillagerRecord {
  return {
    id,
    name: `V${id}`,
    sex: 'female',
    ageDays: 9000,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    dead: false,
    causeOfDeath: null,
    ageAtDeath: null,
    bornTick: 0,
    deathTick: null,
    ...over,
  };
}

/** 0+1 married founders with child 2 (born day 0 of the run) and an
 *  unrelated founder 3. */
function family(): VillagerRecord[] {
  return [
    rec(0, { spouse: 1, children: [2] }),
    rec(1, { sex: 'male', spouse: 0, children: [2] }),
    rec(2, { mother: 0, father: 1, ageDays: 3000, bornTick: 0 }),
    rec(3),
  ];
}

describe('needsMood', () => {
  it('is the mean of the seven felt needs', () => {
    const n = {
      ...createNeeds(),
      hunger: 0,
      thirst: 0.7,
      warmth: 0.7,
      rest: 0.7,
      social: 0.7,
      safety: 0.7,
      purpose: 0.7,
      health: 0,
      mood: 0.9,
    };
    expect(needsMood(n)).toBeCloseTo(0.6, 10);
  });
});

describe('lifeEventMood', () => {
  it('is zero for everyone when nothing happened (founders are not births)', () => {
    const r = [rec(0), rec(1, { spouse: 0 })];
    expect([...lifeEventMood(r, 400 * DAY)]).toEqual([0, 0]);
  });

  it('a death grieves the family far more than the rest of the town, and the dead feel nothing', () => {
    const r = family();
    r[1] = { ...r[1], dead: true, deathTick: 500 * DAY };
    const m = lifeEventMood(r, 501 * DAY); // a day later, the birth long faded
    expect(m[1]).toBe(0);
    expect(m[3]).toBeLessThan(0); // the town mourns
    expect(m[0]).toBeLessThan(m[3]); // the widow more
    expect(m[2]).toBeLessThan(m[3]); // and the child
  });

  it('town grief fades within a month; family grief lasts much longer and then fades too', () => {
    const r = family();
    r[1] = { ...r[1], dead: true, deathTick: 500 * DAY };
    const at = (days: number) => lifeEventMood(r, (500 + days) * DAY);
    expect(at(1)[3]).toBeLessThan(at(15)[3]);
    expect(at(45)[3]).toBe(0);
    expect(at(45)[0]).toBeLessThan(0);
    expect(at(45)[0]).toBeGreaterThan(at(1)[0]);
    expect(at(2000)[0]).toBe(0);
  });

  it('a birth lifts the parents most and the town a little', () => {
    const r = family();
    r[2] = { ...r[2], bornTick: 800 * DAY, ageDays: 1 };
    const m = lifeEventMood(r, 801 * DAY);
    expect(m[3]).toBeGreaterThan(0);
    expect(m[0]).toBeGreaterThan(m[3]);
    expect(m[1]).toBeGreaterThan(m[3]);
  });

  it('a death before now-tick only counts once it has happened', () => {
    const r = family();
    r[3] = { ...r[3], dead: true, deathTick: 900 * DAY };
    expect(lifeEventMood(r, 899 * DAY)[0]).toBe(0);
  });
});

describe('villagerMood', () => {
  it('moves needs mood by life events and recorded events, clamped to 0..1', () => {
    const n = createNeeds(); // all needs met: 1
    expect(villagerMood(n, 0)).toBe(1);
    expect(villagerMood(n, -0.3)).toBeCloseTo(0.7, 10);
    expect(villagerMood(n, -0.3, 0.4)).toBeCloseTo(0.6, 10);
    expect(
      villagerMood({ ...n, hunger: 0, thirst: 0, warmth: 0, rest: 0, social: 0, safety: 0, purpose: 0 }, -0.3),
    ).toBe(0);
  });
});

describe('situationMood', () => {
  /** A housed, married worker of middling skill, one child, a two-food table. */
  const base: Situation = {
    home: 'woodenHouse',
    strangers: 0,
    spouse: true,
    children: 1,
    kin: 2,
    jobSkill: 0.5,
    foodVariety: 3,
  };

  it('a house of their own beats one shared with another family, up to a point', () => {
    expect(situationMood({ ...base, strangers: 2 })).toBeLessThan(situationMood({ ...base, strangers: 1 }));
    expect(situationMood({ ...base, strangers: 1 })).toBeLessThan(situationMood(base));
    expect(situationMood({ ...base, strangers: 30 })).toBe(situationMood({ ...base, strangers: 10 }));
  });

  it('a plain wooden house with every need met leaves headroom below full mood', () => {
    // So two villagers with all needs met still read differently (no clamp at 1).
    expect(situationMood({ ...base, jobSkill: 1 })).toBeLessThan(0);
  });

  it('ranks homes: stone house above wooden house above tent above homeless', () => {
    const at = (home: string | null): number => situationMood({ ...base, home });
    expect(at('stoneHouse')).toBeGreaterThan(at('woodenHouse'));
    expect(at('woodenHouse')).toBeGreaterThan(at('tent'));
    expect(at('tent')).toBeGreaterThan(at(null));
    expect(at('unfinished')).toBeLessThan(at('woodenHouse'));
  });

  it('a family lifts mood; having no kin left lowers it', () => {
    const single = situationMood({ ...base, spouse: false, children: 0, kin: 1 });
    expect(situationMood(base)).toBeGreaterThan(single);
    expect(situationMood({ ...base, spouse: false, children: 0, kin: 0 })).toBeLessThan(single);
    // Children help, but only up to a point.
    expect(situationMood({ ...base, children: 3 })).toBeGreaterThan(situationMood(base));
    expect(situationMood({ ...base, children: 30 })).toBe(situationMood({ ...base, children: 10 }));
  });

  it('skill at their job and a varied table lift mood; no job is neutral', () => {
    expect(situationMood({ ...base, jobSkill: 0.9 })).toBeGreaterThan(situationMood(base));
    expect(situationMood({ ...base, jobSkill: 0.1 })).toBeLessThan(situationMood(base));
    expect(situationMood({ ...base, jobSkill: null })).toBe(situationMood(base));
    expect(situationMood({ ...base, foodVariety: 4 })).toBeGreaterThan(situationMood(base));
    expect(situationMood({ ...base, foodVariety: 0 })).toBeLessThan(situationMood(base));
    expect(situationMood({ ...base, foodVariety: 40 })).toBe(situationMood({ ...base, foodVariety: 5 }));
  });

  it('stays a nudge, not the whole mood', () => {
    const best = situationMood({
      home: 'stoneHouse',
      strangers: 0,
      spouse: true,
      children: 9,
      kin: 9,
      jobSkill: 1,
      foodVariety: 9,
    });
    const worst = situationMood({
      home: null,
      strangers: 0,
      spouse: false,
      children: 0,
      kin: 0,
      jobSkill: 0,
      foodVariety: 0,
    });
    expect(best).toBeGreaterThan(0);
    expect(best).toBeLessThan(0.25);
    expect(worst).toBeLessThan(-0.2);
    expect(worst).toBeGreaterThan(-0.6);
  });
});

describe('familyOf', () => {
  it('counts only the living: spouse, children, and all kin', () => {
    const r = family();
    const sorted = (f: { spouse: boolean; children: number; kin: number[] }): unknown => ({
      ...f,
      kin: [...f.kin].sort(),
    });
    expect(familyOf(r).map(sorted)).toEqual([
      { spouse: true, children: 1, kin: [1, 2] },
      { spouse: true, children: 1, kin: [0, 2] },
      { spouse: false, children: 0, kin: [0, 1] },
      { spouse: false, children: 0, kin: [] },
    ]);
    r[1] = { ...r[1], dead: true };
    const after = familyOf(r).map(sorted);
    expect(after[0]).toEqual({ spouse: false, children: 1, kin: [2] });
    expect(after[1]).toEqual({ spouse: false, children: 0, kin: [] });
    expect(after[2]).toEqual({ spouse: false, children: 0, kin: [0] });
  });
});
