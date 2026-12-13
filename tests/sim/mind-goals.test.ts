import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { Settlement, MIND_ACTIONS, MIND_GOALS } from '../../src/sim/settlement.js';
import { plan } from '../../src/sim/planner.js';
import { drawnAction } from '../../src/worker/render-state.js';

/**
 * Every villager think tick ends in a goal and a plan for it.
 *
 * Since work became a duty only for villagers with a job (74f49ae), a jobless
 * villager with no pressing need chose nothing at all: two thirds of
 * villager-hours in seed 42's first 60 days had no goal and no plan. It now
 * takes leisure (the lowest motive, so it never displaces a need or a job).
 * The same change exposed goals no action could reach: a jobless villager's
 * purpose falls, and 'purpose' (like 'safety' and 'health') had no action, and
 * the planning state did not even carry the purpose and safety needs.
 */

type Snap = ReturnType<Settlement['getVillagers']>[number];

describe('every villager goal has a plan', () => {
  // The planning state a villager in need starts from (settlement worldState):
  // every need low, nothing done yet, away from home, nothing in store.
  const inNeed = {
    at: 'field', fed: false, drunk: false, warm: false, rested: false, worked: false, socialized: false, idled: false,
    hunger: 0.2, thirst: 0.2, warmth: 0.2, rest: 0.2, health: 0.2, social: 0.2, purpose: 0.2, safety: 0.2,
    foodStock: 0, firewoodStock: 0, timeOfDay: 600, season: 1, temperature: 10, weather: 'clear',
  };

  it.each(Object.keys(MIND_GOALS))('goal "%s" is unmet in need and the planner reaches it', (id) => {
    const goal = MIND_GOALS[id];
    expect(goal.isSatisfied(inNeed)).toBe(false);
    const result = plan(inNeed, goal, MIND_ACTIONS);
    expect(result).not.toBeNull();
    expect(result!.steps.length).toBeGreaterThan(0);
  });
});

describe('leisure: the goal of a villager with nothing to do', () => {
  it('a map-less town with no jobs: every villager takes leisure with an idle plan by day', () => {
    // 08:00 to 10:00: at night (21:00-06:00) everyone sleeps instead
    // (tests/planner.test.ts, the night sleep block).
    const s = new Settlement(42);
    for (let t = 0; t < 10 * 60; t++) s.tick();
    const living = s.getVillagers().filter((v) => !v.dead);
    expect(living.length).toBeGreaterThan(0);
    for (const v of living) {
      expect(v.workSkill).toBeNull();
      expect(v.currentGoalId).toBe('leisure');
      expect(v.currentPlan).toEqual(['idle']);
      expect(drawnAction(v.currentPlan, v.atWork)).toBe('idle');
    }
  });

  describe('seed 42 with its map, sampled every game hour for 3 days', () => {
    const samples: Snap[][] = [];
    beforeAll(() => {
      init(42);
      for (let t = 1; t <= 3 * 1440; t++) {
        tick();
        if (t % 60 === 0) samples.push(ww.settlement!.getVillagers().filter((v) => !v.dead));
      }
    }, 120_000);

    it('every living villager has a goal and a non-empty plan once it has thought', () => {
      // Hour 1 onward: each villager has had its staggered think tick.
      const bare = samples.flat().filter((v) => v.currentGoalId === null || v.currentPlan.length === 0);
      expect(bare.map((v) => `${v.name}: ${v.currentGoalId} [${v.currentPlan.join(',')}]`)).toEqual([]);
    });

    it('both kinds occur: villagers at leisure and villagers working', () => {
      const goals = new Set(samples.flat().map((v) => v.currentGoalId));
      expect(goals.has('leisure')).toBe(true);
      expect(goals.has('work')).toBe(true);
    });

    it('leisure never displaces a job: a villager at leisure has none', () => {
      const leisure = samples.flat().filter((v) => v.currentGoalId === 'leisure');
      expect(leisure.length).toBeGreaterThan(0);
      expect(leisure.filter((v) => v.workSkill !== null).map((v) => v.name)).toEqual([]);
    });
  });
});
