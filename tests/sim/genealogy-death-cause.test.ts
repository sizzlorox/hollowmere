/**
 * Regression test for the death-cause schema expansion:
 *
 * The settlement now attributes disaster kills to the new causes
 * (fire, wolf, accident, disease, ...) and genealogy.recordDeath() stores
 * them, but Genealogy.setState() still rejected every cause except the old
 * six (starvation, cold, thirst, health, oldAge, infant). A saved game
 * containing a villager killed by any new cause therefore could not be
 * loaded: setState() threw RangeError: genealogy: invalid villager record.
 *
 * Every DeathCause must round-trip through Genealogy.setState(), and the
 * settlement-level save/load path must accept a saved game whose genealogy
 * contains a disaster death with a new cause. Unknown causes still reject.
 */
import { describe, it, expect } from 'vitest';
import { Genealogy } from '../../src/sim/genealogy.js';
import { Settlement } from '../../src/sim/settlement.js';
import type { DeathCause } from '../../src/sim/needs.js';
import type { WorldState } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { ITEM_TYPES } from '../../src/sim/items.js';
import { withFoodPool } from '../food-pool.js';

const CAUSES: DeathCause[] = [
  'starvation',
  'cold',
  'thirst',
  'health',
  'oldAge',
  'infant',
  'fire',
  'disease',
  'famine',
  'storm',
  'flood',
  'wolf',
  'blight',
  'livestock',
  'accident',
  'other',
];

function founderState(): Record<string, unknown>[] {
  const g = new Genealogy(3);
  g.init(2);
  return g.getState() as Record<string, unknown>[];
}

describe('genealogy.setState restores every death cause', () => {
  it.each([...CAUSES, null])('restores causeOfDeath %s', (cause) => {
    const [victim, spouse] = founderState();
    const dead = cause !== null;
    const record = {
      ...victim,
      dead,
      causeOfDeath: cause,
      ageAtDeath: dead ? 33 : null,
    };
    const next = new Genealogy(4);
    expect(() => next.setState([record, spouse])).not.toThrow();
    expect(next.getDead().length).toBe(dead ? 1 : 0);
    if (dead) {
      expect(next.getDead()[0].causeOfDeath).toBe(cause);
    }
  });

  it('still rejects an unknown causeOfDeath with RangeError and leaves the genealogy untouched', () => {
    const [victim, spouse] = founderState();
    const record = { ...victim, dead: true, causeOfDeath: 'plague', ageAtDeath: 10 };
    const next = new Genealogy(4);
    expect(() => next.setState([record, spouse])).toThrow(RangeError);
    expect(next.getLiving().length).toBe(0);
    expect(next.getDead().length).toBe(0);
  });
});

describe('settlement.setState: save/load with a new-cause death', () => {
  it('restores a saved game whose genealogy contains a wolf death', () => {
    const s = new Settlement(3);
    const state = s.getState();
    const genealogy = [...(state.genealogy as Record<string, unknown>[])];
    genealogy[0] = { ...genealogy[0], dead: true, causeOfDeath: 'wolf', ageAtDeath: 33 };
    const copy = new Settlement(1);
    expect(() => copy.setState({ ...state, population: 7, genealogy } as WorldState)).not.toThrow();
    const restored = copy.getState().genealogy as Record<string, unknown>[];
    expect(restored[0].causeOfDeath).toBe('wolf');
    expect(copy.getPopulation()).toBe(7);
  });
});

/**
 * Bug (24-final.md #1): the chronicle dated founder deaths decades in the
 * future because the UI derived the death tick from bornTick + ageDays, and a
 * founder's bornTick is 0 while ageDays is their adult age. The genealogy must
 * record the tick a villager actually died on, from the sim clock.
 */
describe('genealogy records the tick a villager died on', () => {
  function clocked(start: number): { g: Genealogy; set: (t: number) => void } {
    let now = start;
    const g = new Genealogy(5, () => now);
    g.init(4);
    return {
      g,
      set: (t) => {
        now = t;
      },
    };
  }

  it('recordDeath stamps the clock tick, not bornTick + ageDays', () => {
    const { g, set } = clocked(0);
    set(4321);
    const id = g.recordDeath('starvation');
    expect(id).not.toBeNull();
    const rec = g.getVillagers().find((v) => v.id === id)!;
    expect(rec.bornTick).toBe(0);
    expect(rec.ageDays).toBeGreaterThan(5000); // a founder: bornTick + ageDays is far in the future
    expect(rec.deathTick).toBe(4321);
  });

  it('recordDeathById and old age stamp the clock tick at that moment', () => {
    const { g, set } = clocked(0);
    set(100);
    expect(g.recordDeathById(1, 'wolf')).toBe(true);
    set(900);
    expect(g.recordDeathById(1, 'fire')).toBe(false); // already dead: tick untouched
    expect(g.getVillagers()[1].deathTick).toBe(100);

    const v0 = g.getVillagers()[0];
    v0.ageDays = 80 * 360; // past maxAge: the next ageDay kills of old age
    set(7777);
    g.ageDay();
    expect(v0.dead).toBe(true);
    expect(v0.causeOfDeath).toBe('oldAge');
    expect(v0.deathTick).toBe(7777);
  });

  it('the living have no deathTick, and it round-trips through getState/setState', () => {
    const { g, set } = clocked(0);
    set(2500);
    const id = g.recordDeath('cold')!;
    const next = new Genealogy(9);
    next.setState(g.getState());
    for (const v of next.getVillagers()) {
      expect(v.deathTick).toBe(v.id === id ? 2500 : null);
    }
  });

  it('a save from before deathTick existed still loads, with deathTick null', () => {
    const [victim, spouse] = founderState();
    const legacy: Record<string, unknown> = { ...victim, dead: true, causeOfDeath: 'cold', ageAtDeath: 30 };
    delete legacy.deathTick;
    const next = new Genealogy(4);
    expect(() => next.setState([legacy, spouse])).not.toThrow();
    expect(next.getDead()[0].deathTick).toBeNull();
  });

  it('rejects a deathTick that is not a non-negative integer', () => {
    const [victim, spouse] = founderState();
    for (const bad of [-1, 1.5, 'soon', Number.NaN]) {
      const next = new Genealogy(4);
      const record = { ...victim, dead: true, causeOfDeath: 'cold', ageAtDeath: 30, deathTick: bad };
      expect(() => next.setState([record, spouse])).toThrow(RangeError);
    }
  });

  it('a settlement starvation death is stamped with the settlement tick', () => {
    const s = new Settlement(3);
    // No food anywhere: the town eats its granary (the cart's grain) once the pool is bare.
    const state: WorldState = withFoodPool(s.getState(), 0);
    state.economy.stocks = state.economy.stocks.filter(([id]) => !ITEM_TYPES.get(id)?.edible);
    s.setState(state);
    const start = s.getTickCount();
    // An unfed villager lasts weeks (starvationGraceDays), so the first death can take a while.
    for (let i = 0; i < TICKS_PER_DAY * 120 && s.getGenealogyRecords().every((v) => !v.dead); i++) s.tick();
    const dead = s.getGenealogyRecords().filter((v) => v.dead);
    expect(dead.length).toBeGreaterThan(0);
    expect(s.getDeathsByCause().starvation).toBeGreaterThan(0);
    for (const v of dead) {
      expect(v.deathTick).not.toBeNull();
      expect(v.deathTick!).toBeGreaterThan(start);
      expect(v.deathTick!).toBeLessThanOrEqual(s.getTickCount());
    }
  });
});
