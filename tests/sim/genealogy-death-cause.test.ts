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
    expect(() =>
      copy.setState({ ...state, population: 7, genealogy } as WorldState),
    ).not.toThrow();
    const restored = copy.getState().genealogy as Record<string, unknown>[];
    expect(restored[0].causeOfDeath).toBe('wolf');
    expect(copy.getPopulation()).toBe(7);
  });
});
