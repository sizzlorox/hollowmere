import { describe, it, expect } from 'vitest';
import {
  type Action,
  type Goal,
  plan,
  type WorldState,
} from '../src/sim/planner.js';
import {
  scoreMotives,
  pickMotive,
  type Motive,
  type ScoreContext,
} from '../src/sim/scorer.js';

/** ---------------------------------------------------------------------------
 * Fixtures: "fetch 3 firewood and put it on the home hearth"
 *
 * The villager starts at home, the storehouse holds firewood, and the goal is
 * to have 3 firewood on the home hearth. A valid plan is:
 *   walk to storehouse → take 3 firewood → walk home → put 3 firewood on hearth
 * -------------------------------------------------------------------------- */

function firewoodState(overrides: Partial<WorldState> = {}): WorldState {
  return {
    at: 'home',
    'at.home': true,
    carrying: null,
    'inventory.firewood': 0,
    'homeHearth.firewood': 0,
    'storehouse.firewood': 10,
    ...overrides,
  } as WorldState;
}

function num(s: WorldState, key: string): number {
  return (s[key] ?? 0) as number;
}

const hearthGoal: Goal = {
  id: 'put 3 firewood on home hearth',
  facts: { 'at.home': true, 'homeHearth.firewood': 3 },
  isSatisfied: (s: WorldState) =>
    s['at.home'] === true && num(s, 'homeHearth.firewood') >= 3,
};

const firewoodActions: Action[] = [
  {
    id: 'walk to storehouse',
    cost: 1,
    isApplicable: (s) => s.at !== 'storehouse',
    apply: (s) => ({ ...s, at: 'storehouse', 'at.home': false }),
  },
  {
    id: 'walk home',
    cost: 1,
    isApplicable: (s) => s.at !== 'home',
    apply: (s) => ({ ...s, at: 'home', 'at.home': true }),
  },
  {
    id: 'take 3 firewood from storehouse',
    cost: 1,
    isApplicable: (s) =>
      s.at === 'storehouse' &&
      num(s, 'storehouse.firewood') >= 3 &&
      s.carrying === null,
    apply: (s) =>
      ({
        ...s,
        carrying: 'firewood',
        'inventory.firewood': 3,
        'storehouse.firewood': num(s, 'storehouse.firewood') - 3,
      } as WorldState),
  },
  {
    id: 'put 3 firewood on home hearth',
    cost: 1,
    isApplicable: (s) =>
      s['at.home'] === true &&
      s.carrying === 'firewood' &&
      num(s, 'inventory.firewood') >= 3,
    apply: (s) =>
      ({
        ...s,
        carrying: null,
        'inventory.firewood': 0,
        'homeHearth.firewood': num(s, 'homeHearth.firewood') + 3,
      } as WorldState),
  },
];

function applyPlan(
  state: WorldState,
  steps: { readonly actionId: string }[],
): { ok: boolean; final: WorldState; failure?: string } {
  const actionsById = new Map(firewoodActions.map((a) => [a.id, a]));
  let current = state;
  for (const step of steps) {
    const action = actionsById.get(step.actionId);
    if (!action) {
      return { ok: false, final: current, failure: `unknown action ${step.actionId}` };
    }
    if (!action.isApplicable(current)) {
      return {
        ok: false,
        final: current,
        failure: `precondition failed for ${step.actionId}`,
      };
    }
    current = action.apply(current);
  }
  return { ok: true, final: current };
}

describe('planner: fetch 3 firewood and put it on the home hearth', () => {
  it('emits a valid ordered action sequence that satisfies the goal', () => {
    const result = plan(firewoodState(), hearthGoal, firewoodActions);
    expect(result).not.toBeNull();
    expect(result!.steps.map((s) => s.actionId)).toEqual([
      'walk to storehouse',
      'take 3 firewood from storehouse',
      'walk home',
      'put 3 firewood on home hearth',
    ]);

    const applied = applyPlan(firewoodState(), result!.steps);
    expect(applied.ok).toBe(true);
    expect(hearthGoal.isSatisfied(applied.final)).toBe(true);
    expect(applied.final['homeHearth.firewood']).toBe(3);
    expect(applied.final['storehouse.firewood']).toBe(7);
    expect(applied.final.carrying).toBeNull();
  });

  it('returns null when the goal is impossible (no firewood anywhere)', () => {
    const result = plan(
      firewoodState({ 'storehouse.firewood': 0 }),
      hearthGoal,
      firewoodActions,
    );
    expect(result).toBeNull();
  });

  it('returns an empty plan when the goal is already satisfied', () => {
    const result = plan(
      firewoodState({ 'homeHearth.firewood': 5 }),
      hearthGoal,
      firewoodActions,
    );
    expect(result).not.toBeNull();
    expect(result!.steps).toHaveLength(0);
    expect(result!.cost).toBe(0);
  });

  it('re-plans after an interruption invalidates the next step', () => {
    // The villager walked to the storehouse and took 3 firewood. While carrying
    // it home, a storm soaks the hearth: the hearth can no longer hold firewood,
    // so the original plan's final step is invalid. Re-planning must produce a
    // new valid plan or null, never throw.
    const interrupted: WorldState = {
      ...firewoodState(),
      at: 'storehouse',
      'at.home': false,
      carrying: 'firewood',
      'inventory.firewood': 3,
      'storehouse.firewood': 7,
      'homeHearth.firewood': -1, // hearth destroyed: unusable
    } as WorldState;

    const replanned = plan(interrupted, hearthGoal, firewoodActions);
    if (replanned !== null) {
      const applied = applyPlan(interrupted, replanned.steps);
      expect(applied.ok).toBe(true);
      expect(hearthGoal.isSatisfied(applied.final)).toBe(true);
    }
  });

  it('is deterministic: identical inputs yield an identical plan', () => {
    const a = plan(firewoodState(), hearthGoal, firewoodActions);
    const b = plan(firewoodState(), hearthGoal, firewoodActions);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });
});

/** ---------------------------------------------------------------------------
 * Utility AI scorer
 * -------------------------------------------------------------------------- */

function baseContext(overrides: Partial<ScoreContext> = {}): ScoreContext {
  const needs: Record<string, number> = {
    hunger: 1,
    thirst: 1,
    warmth: 1,
    rest: 1,
    health: 1,
    social: 1,
    safety: 1,
    purpose: 1,
    mood: 1,
  };
  return {
    needs,
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    timeOfDay: 600, // midday
    dayOfYear: 135,
    season: 1, // summer
    temperature: 18,
    weather: 'clear',
    jobDuty: null,
    familyObligations: [],
    knownFacts: {},
    ...overrides,
  } as unknown as ScoreContext;
}

function motive(id: string, partial: Partial<Motive> = {}): Motive {
  return {
    id,
    type: 'personal',
    basePriority: 0.5,
    facts: {},
    isSatisfied: () => false,
    ...partial,
  } as Motive;
}

describe('scorer: picks the highest-priority need goal', () => {
  it('critical hunger makes the survival eat goal outrank a high-priority work duty', () => {
    const ctx = baseContext({
      needs: {
        hunger: 0.1, // below critical 0.2
        thirst: 1,
        warmth: 1,
        rest: 1,
        health: 1,
        social: 1,
        safety: 1,
        purpose: 1,
        mood: 1,
      },
    });

    const eat = motive('eat', { type: 'survival', need: 'hunger', basePriority: 0.1 });
    const work = motive('work', { type: 'duty', basePriority: 0.9 });

    const scored = scoreMotives(ctx, [work, eat]);
    expect(scored[0].motive.id).toBe('eat');
    expect(scored[0].score).toBeGreaterThan(scored[1].score);

    const picked = pickMotive(ctx, [work, eat]);
    expect(picked?.id).toBe('eat');
  });

  it('survival override: need at/below critical beats work despite a much lower base priority', () => {
    const ctx = baseContext({
      needs: {
        warmth: 0.1, // below critical 0.2 in winter cold
        hunger: 1,
        thirst: 1,
        rest: 1,
        health: 1,
        social: 1,
        safety: 1,
        purpose: 1,
        mood: 1,
      },
      temperature: -6,
      season: 3, // winter
      weather: 'storm',
    });

    const warmth = motive('warmth', {
      type: 'survival',
      need: 'warmth',
      basePriority: 0.05,
    });
    const work = motive('work', { type: 'duty', basePriority: 0.95 });

    expect(pickMotive(ctx, [work, warmth])?.id).toBe('warmth');
  });

  it('when needs are satisfied, a high-priority duty outranks a low-urgency need', () => {
    const ctx = baseContext();

    const eat = motive('eat', { type: 'survival', need: 'hunger', basePriority: 0.1 });
    const work = motive('work', { type: 'duty', basePriority: 0.9 });

    expect(pickMotive(ctx, [eat, work])?.id).toBe('work');
  });

  it('time of day: night boosts the rest motive, day boosts duty', () => {
    const rest = motive('rest', { type: 'personal', need: 'rest', basePriority: 0.1 });
    const work = motive('work', { type: 'duty', basePriority: 0.5 });

    const atNight = baseContext({ timeOfDay: 1320 }); // 22:00
    expect(pickMotive(atNight, [rest, work])?.id).toBe('rest');

    const atDay = baseContext({ timeOfDay: 600 }); // 10:00
    expect(pickMotive(atDay, [rest, work])?.id).toBe('work');
  });

  it('scoring is deterministic and breaks ties by motive id', () => {
    const ctx = baseContext();
    const a = motive('zeta', { basePriority: 0.5 });
    const b = motive('alpha', { basePriority: 0.5 });

    const first = scoreMotives(ctx, [a, b]);
    const second = scoreMotives(ctx, [b, a]);
    expect(JSON.stringify(first)).toEqual(JSON.stringify(second));
    expect(first[0].motive.id).toBe('alpha');
    expect(first[1].motive.id).toBe('zeta');
  });
});

/** ---------------------------------------------------------------------------
 * Planner cost-optimality (cheapest-plan guarantee)
 * -------------------------------------------------------------------------- */

describe('planner: returns the cheapest plan, not the first plan found', () => {
  it('does not lock in a costlier path to a goal state when a cheaper one exists', () => {
    // State is just the villager's position; the goal is to reach 'C'.
    // A direct but expensive action (100) is listed before a cheap two-step
    // path (A -> B -> C, cost 2). Visited-at-push locks 'C' at cost 100.
    const state: WorldState = { pos: 'A' };
    const goal: Goal = {
      id: 'reach C',
      facts: { pos: 'C' },
      isSatisfied: (s: WorldState) => s.pos === 'C',
    };
    const actions: Action[] = [
      {
        id: 'expensive direct to C',
        cost: 100,
        isApplicable: () => true,
        apply: (s: WorldState) => ({ ...s, pos: 'C' }),
      },
      {
        id: 'to B',
        cost: 1,
        isApplicable: (s: WorldState) => s.pos !== 'B',
        apply: (s: WorldState) => ({ ...s, pos: 'B' }),
      },
      {
        id: 'B to C',
        cost: 1,
        isApplicable: (s: WorldState) => s.pos === 'B',
        apply: (s: WorldState) => ({ ...s, pos: 'C' }),
      },
    ];

    const result = plan(state, goal, actions);
    expect(result).not.toBeNull();
    // Cheapest plan is A->B->C at cost 2, not the direct action at cost 100.
    expect(result!.cost).toBe(2);
    expect(result!.steps.map((s) => s.actionId)).toEqual(['to B', 'B to C']);
  });
});

/** ---------------------------------------------------------------------------
 * Search cost: a goal no action can reach must not stall the tick.
 *
 * The settlement asks the planner for goals like 'purpose' or 'health' that no
 * villager action can satisfy, so the search walks every reachable state before
 * it gives up. With N independent flags there are 2^N states and each is
 * re-discovered by many paths. The frontier must hold one live entry per state
 * and pop the cheapest in O(log n), or every unreachable goal costs seconds and
 * a multi-year test run never ends.
 * -------------------------------------------------------------------------- */

/** N independent "set flag i" actions over a state of N false flags. */
function flagWorld(n: number): { state: WorldState; actions: Action[] } {
  const state: WorldState = {};
  const actions: Action[] = [];
  for (let i = 0; i < n; i++) {
    const key = `f${String(i).padStart(2, '0')}`;
    state[key] = false;
    actions.push({
      id: `set ${key}`,
      cost: 1,
      isApplicable: (s: WorldState) => s[key] !== true,
      apply: (s: WorldState) => ({ ...s, [key]: true }),
    });
  }
  return { state, actions };
}

/**
 * CPU time (user + system, this process only), in ms. As in tests/perf.test.ts:
 * the merge gate runs test files side by side on shared cores, so wall time
 * there measures the neighbours (about 60 ms alone, 5 s in a loaded gate);
 * CPU time measures this search.
 */
function cpuMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

describe('planner: exhaustive search stays bounded and fast', () => {
  // 2^13 = 8192 states, under MAX_EXPANSIONS, each reachable by up to 13 paths.
  const FLAGS = 13;

  it('returns null for an unreachable goal after visiting every state, within 1 s', () => {
    const { state, actions } = flagWorld(FLAGS);
    let satisfiedChecks = 0;
    const goal: Goal = {
      id: 'unreachable',
      facts: { never: true },
      isSatisfied: () => {
        satisfiedChecks++;
        return false;
      },
    };
    const start = cpuMs();
    const result = plan(state, goal, actions);
    const elapsed = cpuMs() - start;
    expect(result).toBeNull();
    // One check up front, then one per distinct state: every state is visited
    // exactly once, none twice.
    expect(satisfiedChecks).toBe(1 + 2 ** FLAGS);
    expect(elapsed).toBeLessThan(1000);
  });

  it('finds the cheapest plan to the deepest state, in caller action order, within 1 s', () => {
    const { state, actions } = flagWorld(FLAGS);
    const goal: Goal = {
      id: 'all set',
      facts: {},
      isSatisfied: (s: WorldState) => Object.values(s).every((v) => v === true),
    };
    const start = cpuMs();
    const result = plan(state, goal, actions);
    const elapsed = cpuMs() - start;
    expect(result).not.toBeNull();
    expect(result!.cost).toBe(FLAGS);
    // Ties break by insertion order, so the flags are set in action order.
    expect(result!.steps.map((s) => s.actionId)).toEqual(actions.map((a) => a.id));
    expect(elapsed).toBeLessThan(1000);
  });
});
/** ---------------------------------------------------------------------------
 * Settlement wiring: utility AI and the GOAP planner run on every think tick.
 * -------------------------------------------------------------------------- */

import { Settlement } from '../src/sim/settlement.js';
import { NeedsComponent } from '../src/sim/villager.js';
import { init as initWorker, tick as tickWorker } from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';

/** Run `ticks` minutes and return every villager's goal/plan snapshots. */
function snapVillagers(s: Settlement): Array<{ goal: string | null; plan: string[] }> {
  return s.getVillagers().filter((v) => !v.dead).map((v) => ({
    goal: v.currentGoalId,
    plan: v.currentPlan,
  }));
}

function runSeed(seed: number, ticks: number): Array<{ goal: string | null; plan: string[] }> {
  const s = new Settlement(seed);
  for (let t = 0; t < ticks; t++) s.tick();
  return snapVillagers(s);
}

describe('settlement: utility AI and planner wired into the tick', () => {
  // Think interval is 60 minutes, staggered by entity id, so running 120
  // minutes gives every villager at least one think tick.
  //
  // A goal comes from an unmet need or a job. Since jobless villagers stopped
  // taking a 'work' goal with nowhere to go (tests/sim/motion-and-work.test.ts),
  // a villager with neither takes 'leisure' with the plan ['idle'] (drawn idle).
  // Every think ends in a goal and a plan (tests/sim/mind-goals.test.ts).

  it('a villager with an unmet need plans for it; one with no need and no job takes leisure', () => {
    // By day (from 08:00): at night the no-need, no-job villager sleeps
    // (the night sleep block at the end of this file).
    const s = new Settlement(42);
    for (let t = 0; t < 8 * 60; t++) s.tick();
    const [hungry, ...rest] = s.getVillagers();
    expect(rest.length).toBeGreaterThan(0);
    s.agentView().world.getComponent(hungry.entity, NeedsComponent)!.hunger = 0.2;
    for (let t = 1; t < 120; t++) s.tick();

    const after = s.getVillagers();
    const h = after.find((v) => v.entity === hungry.entity)!;
    expect(h.currentGoalId).toBe('eat');
    expect(h.currentPlan.length).toBeGreaterThan(0);
    for (const v of after.filter((x) => x.entity !== hungry.entity && !x.dead)) {
      // The bare settlement binds no map, so nobody has a job here.
      expect(v.workSkill).toBeNull();
      expect(v.currentGoalId).toBe('leisure');
      expect(v.currentPlan).toEqual(['idle']);
    }
  });

  it('every living villager produces a goal id and a non-empty plan each think tick', () => {
    // The worker binds the map and founds the camp's sites, so builders get jobs.
    initWorker(42);
    for (let t = 0; t < 120; t++) tickWorker();
    const villagers = ww.settlement!.getVillagers().filter((v) => !v.dead);
    const employed = villagers.filter((v) => v.workSkill !== null);
    expect(employed.length).toBeGreaterThan(0);
    for (const v of villagers) {
      expect(v.currentGoalId).not.toBeNull();
      expect(v.currentPlan.length).toBeGreaterThan(0);
    }
    // Work is a duty only with a job: the jobless take a need or leisure.
    for (const v of villagers.filter((x) => x.workSkill === null)) expect(v.currentGoalId).not.toBe('work');
  });

  it('plans are deterministic per seed: identical seeds yield identical goals and plans', () => {
    expect(JSON.stringify(runSeed(42, 120))).toEqual(JSON.stringify(runSeed(42, 120)));
  });

  it('goal and plan persist across ticks until the think tick re-evaluates them', () => {
    initWorker(42);
    for (let t = 0; t < 120; t++) tickWorker();
    const snap = (): string => JSON.stringify(
      ww.settlement!.getVillagers().map((v) => [v.entity, v.currentGoalId, v.currentPlan]),
    );
    const thought = snap();
    expect(JSON.parse(thought).some((v: [number, string | null]) => v[1] !== null)).toBe(true);
    // One minute later most villagers have no think tick due; with needs
    // still met, the ones that re-think choose the same goal again.
    tickWorker();
    expect(snap()).toBe(thought);
  });
});

/** ---------------------------------------------------------------------------
 * Night sleep: villagers walk home to sleep (tests/sim/villagers-walk.test.ts).
 * The planner sees where the villager really stands, and the sleep goal is met
 * only by sleeping at home, so a worker on its job tile walks home first.
 * -------------------------------------------------------------------------- */

import { MIND_ACTIONS, MIND_GOALS, planMind } from '../src/sim/settlement.js';
import { Villager } from '../src/sim/villager.js';
import { Position } from '../src/sim/position.js';

describe('planner: the night sleep goal walks home', () => {
  const rested = { rest: 0.95, hunger: 1, thirst: 1, warmth: 1, social: 1, purpose: 1, safety: 1, health: 1 };

  it('from away (at the job) the plan is go home, then sleep at home', () => {
    const result = planMind({ at: 'away', rested: false, ...rested }, MIND_GOALS.sleep, MIND_ACTIONS);
    expect(result?.steps.map((s) => s.actionId)).toEqual(['go home', 'sleep at home']);
  });

  it('at home the plan is just sleep at home', () => {
    const result = planMind({ at: 'home', rested: false, ...rested }, MIND_GOALS.sleep, MIND_ACTIONS);
    expect(result?.steps.map((s) => s.actionId)).toEqual(['sleep at home']);
  });

  it('a well-rested villager still sleeps: the goal is not met by the rest need alone', () => {
    // The daytime rest goal counts rest 0.95 as met; sleep is a routine.
    expect(MIND_GOALS.rest.isSatisfied({ at: 'away', rested: false, ...rested })).toBe(true);
    expect(MIND_GOALS.sleep.isSatisfied({ at: 'away', rested: false, ...rested })).toBe(false);
  });

  it('settlement: at 02:00 a worker stands on its home tile with the sleep goal', () => {
    initWorker(42);
    // Day 3, 02:00: the founding jobs are handed out and night has fallen.
    for (let t = 0; t < 3 * 1440 + 2 * 60; t++) tickWorker();
    const s = ww.settlement!;
    const world = s.agentView().world;
    const workers = s.getVillagers().filter((v) => !v.dead && s.jobTileOf(v.entity) !== null);
    expect(workers.length).toBeGreaterThan(0);
    for (const v of workers) {
      expect(v.currentGoalId, `villager ${v.entity}`).toBe('sleep');
      const pos = world.getComponent(v.entity, Position)!;
      const home = world.getComponent(v.entity, Villager)!.homeTile;
      expect([pos.x, pos.y], `villager ${v.entity}`).toEqual(home);
    }
  });
});
