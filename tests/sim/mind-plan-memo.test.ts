import { describe, it, expect } from 'vitest';
import { plan, type WorldState } from '../../src/sim/planner.js';
import { MIND_ACTIONS, MIND_GOALS, planMind } from '../../src/sim/settlement.js';

/**
 * planMind memoises villager plans by the few facts the villager actions and
 * goals read. It must return exactly what the uncached planner returns for
 * every start state, or the memo changes what villagers do. Sweep every goal
 * over start states that vary each fact the actions or goals test, plus the
 * values they ignore, in both call orders so a cached entry is reused.
 */
const FIELDS: Record<string, readonly unknown[]> = {
  at: ['home', 'field', undefined],
  foodStock: [0, 1, 7.5, undefined],
  firewoodStock: [0, 3, undefined],
  fed: [false, true, undefined, 1, 0],
  drunk: [false, true, 1],
  warm: [false, true, 1],
  rested: [false, true, 1],
  worked: [false, true, 1],
  socialized: [false, true, 1],
  purposeful: [false, true, 1],
  safe: [false, true, 1],
  healthy: [false, true, 1],
  idled: [false, true, 1],
  merry: [false, true, 1], // the tavern's own fact (registerMindPieces)
  hunger: [0.2, 0.6, 0.9, undefined],
  thirst: [0.2, 0.9, undefined],
  warmth: [0.2, 0.9, undefined],
  rest: [0.2, 0.9, undefined],
  social: [0.2, 0.9, undefined],
  health: [0.2, 0.9, undefined],
  purpose: [0.2, 0.9, undefined],
  safety: [0.2, 0.9, undefined],
  // Read by neither actions nor goals: must not split the memo.
  timeOfDay: [0, 300, 1200],
  temperature: [-4, 18],
};

/** Each field drawn independently (a fixed LCG), so no fact rides on another. */
function startStates(count: number): WorldState[] {
  let seed = 12345;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const out: WorldState[] = [];
  for (let i = 0; i < count; i++) {
    const s: WorldState = { season: 1, weather: 'clear' };
    for (const [key, values] of Object.entries(FIELDS)) s[key] = values[next(values.length)];
    out.push(s);
  }
  return out;
}

describe('planMind: memoised villager planning', () => {
  const states = startStates(1500);

  it('covers every goal and a varied start-state sweep', () => {
    expect(Object.keys(MIND_GOALS).length).toBeGreaterThanOrEqual(9);
    expect(states.length).toBeGreaterThan(400);
  });

  for (const order of ['forward', 'reverse'] as const) {
    it(`returns exactly what plan() returns for every goal and state (${order})`, () => {
      const list = order === 'forward' ? states : [...states].reverse();
      let nonEmpty = 0;
      for (const goal of Object.values(MIND_GOALS)) {
        for (const state of list) {
          const expected = plan(state, goal, MIND_ACTIONS);
          const actual = planMind(state, goal, MIND_ACTIONS);
          expect(actual, `${goal.id} from ${JSON.stringify(state)}`).toEqual(expected);
          if (expected && expected.steps.length > 0) nonEmpty++;
        }
      }
      // The sweep must exercise real searches, not only already-satisfied goals.
      expect(nonEmpty).toBeGreaterThan(1000);
    });
  }

  it('falls back to the full search for a goal or action set it does not know', () => {
    const state = states[0];
    const goal = { id: 'eat', facts: {}, isSatisfied: (s: WorldState) => s.drunk === true };
    expect(planMind(state, goal, MIND_ACTIONS)).toEqual(plan(state, goal, MIND_ACTIONS));
    const actions = MIND_ACTIONS.slice(3);
    expect(planMind(state, MIND_GOALS.eat, actions)).toEqual(plan(state, MIND_GOALS.eat, actions));
  });

  it('hands each caller its own steps array', () => {
    // A start the work goal really plans from (by property, not by index:
    // the sweep's draws move whenever a field is added).
    const state = states.find((s) => (plan(s, MIND_GOALS.work, MIND_ACTIONS)?.steps.length ?? 0) > 0)!;
    expect(state).toBeDefined();
    const a = planMind(state, MIND_GOALS.work, MIND_ACTIONS)!;
    const b = planMind(state, MIND_GOALS.work, MIND_ACTIONS)!;
    expect(a.steps).toEqual(b.steps);
    expect(a.steps).not.toBe(b.steps);
  });
});
