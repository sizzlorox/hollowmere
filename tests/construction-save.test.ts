/**
 * Save/load keeps the town's construction (finding 98f4400f): building
 * entities, site piles, the town stockpile, open haul jobs and what haulers
 * carry. Before, setState rebuilt only the villagers. Every site vanished,
 * builders lost their jobs, and the next council build crashed on a stale
 * stockpile entity.
 */
import { describe, it, expect } from 'vitest';
import { Settlement, type WorldState } from '../src/sim/settlement.js';
import type { CouncilDecision } from '../src/sim/council.js';

function buildHouse(x: number, y: number): CouncilDecision {
  return {
    decision: 'Council orders build-house',
    type: 'project',
    projectId: 'build-house',
    buildingTypeId: 'woodenHouse',
    site: { x, y },
    roadTiles: [],
    budgetSpent: 6,
    reasons: ['housing shortage'],
  };
}

const sites = (s: Settlement): Array<{ typeId: string; x: number; y: number; state: string }> =>
  s.getBuildingSites().map(({ typeId, x, y, state }) => ({ typeId, x, y, state }));

/** A seed-42 town with a house site mid-haul: some loads carried, none finished. */
function midHaul(): Settlement {
  const s = new Settlement(42);
  expect(s.applyProject(buildHouse(10, 10))).toBe(true);
  const carrying = (): boolean => s.getState().construction!.hauls.some((h) => h.state === 'carrying');
  for (let t = 0; t < 2000 && !carrying(); t++) s.tick();
  const c = s.getState().construction!;
  expect(c.buildings[0].state).not.toBe('active');
  expect(c.hauls.some((h) => h.state === 'carrying')).toBe(true);
  return s;
}

describe('construction-save: a load keeps the town being built', () => {
  it('setState(getState()) keeps every site, pile, stockpile stack and haul job', () => {
    const s = midHaul();
    const before = s.getState();
    const sitesBefore = sites(s);
    expect(sitesBefore.length).toBe(1);

    s.setState(before);
    expect(sites(s)).toEqual(sitesBefore);
    expect(s.getState().construction).toEqual(before.construction);
  });

  it('a loaded town finishes the house on the same tick a continuous one does', () => {
    const continuous = midHaul();
    const loaded = midHaul();
    loaded.setState(loaded.getState());
    for (let t = 0; t < 4000 && sites(continuous)[0].state !== 'active'; t++) {
      continuous.tick();
      loaded.tick();
      expect(sites(loaded)).toEqual(sites(continuous));
    }
    expect(sites(continuous)[0].state).toBe('active');
    expect(loaded.getState()).toEqual(continuous.getState());
  });

  it('the council can build again after a load', () => {
    const s = midHaul();
    s.setState(s.getState());
    expect(() => s.applyProject(buildHouse(14, 10))).not.toThrow();
    expect(sites(s).map((b) => [b.x, b.y])).toEqual([
      [10, 10],
      [14, 10],
    ]);
  });

  it('rejects a corrupt construction payload before touching the world', () => {
    const s = midHaul();
    const good = s.getState();
    const bad = structuredClone(good) as WorldState;
    bad.construction!.buildings[0].typeId = 'no-such-building';
    expect(() => s.setState(bad)).toThrow(/construction building 0 type "no-such-building" is unknown/);
    const hauler = structuredClone(good) as WorldState;
    hauler.construction!.hauls[0].dest = 7;
    expect(() => s.setState(hauler)).toThrow(/construction haul 0 dest/);
    expect(s.getState()).toEqual(good);
  });
});
