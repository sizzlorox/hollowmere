import { describe, it, expect } from 'vitest';
import { lifeEventMood, needsMood, villagerMood } from '../src/sim/mood.js';
import { createNeeds } from '../src/sim/needs.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';

const DAY = TICKS_PER_DAY;

function rec(id: number, over: Partial<VillagerRecord> = {}): VillagerRecord {
  return {
    id, name: `V${id}`, sex: 'female', ageDays: 9000,
    mother: null, father: null, spouse: null, children: [],
    dead: false, causeOfDeath: null, ageAtDeath: null, bornTick: 0, deathTick: null,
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
    const n = { ...createNeeds(), hunger: 0, thirst: 0.7, warmth: 0.7, rest: 0.7, social: 0.7, safety: 0.7, purpose: 0.7, health: 0, mood: 0.9 };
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
    expect(villagerMood({ ...n, hunger: 0, thirst: 0, warmth: 0, rest: 0, social: 0, safety: 0, purpose: 0 }, -0.3)).toBe(0);
  });
});
