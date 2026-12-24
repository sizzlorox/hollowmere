/**
 * What villagers can plan and want: the GOAP actions and goals every villager
 * shares, and the memoised planner over them. A system adds its own with
 * `registerMindPieces`; no edit here is needed.
 */
import { plan, type Action, type Goal, type PlanResult, type WorldState as PlanWorldState } from './planner.js';

/** A need above this value is considered satisfied and is not a motive. */
export const NEED_SATISFIED = 0.6;
/** Warmth above which a chilled villager at its own fire goes out again. */
export const WARMED_THROUGH = 0.9;
/** Cheapest-first GOAP actions available to every villager. Fallback actions
 *  are always applicable so the planner always returns a plan for an
 *  unsatisfied goal. */
const mindActions: Action[] = [
  { id: 'go home', cost: 1, isApplicable: (s: PlanWorldState) => s.at !== 'home', apply: (s: PlanWorldState) => ({ ...s, at: 'home' }) },
  { id: 'eat stored food', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && ((s.foodStock ?? 0) as number) > 0 && !s.fed, apply: (s: PlanWorldState) => ({ ...s, fed: true, foodStock: ((s.foodStock ?? 0) as number) - 1 }) },
  // A last resort, dearer than walking home to a stocked larder.
  { id: 'forage for food', cost: 3, isApplicable: (s: PlanWorldState) => !s.fed, apply: (s: PlanWorldState) => ({ ...s, fed: true }) },
  { id: 'drink water', cost: 1, isApplicable: (s: PlanWorldState) => !s.drunk, apply: (s: PlanWorldState) => ({ ...s, drunk: true }) },
  { id: 'warm by hearth', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && ((s.firewoodStock ?? 0) as number) > 0 && !s.warm, apply: (s: PlanWorldState) => ({ ...s, warm: true, firewoodStock: ((s.firewoodStock ?? 0) as number) - 1 }) },
  // With no wood for the hearth, home is still out of the wind.
  { id: 'find shelter', cost: 3, isApplicable: (s: PlanWorldState) => s.at === 'home' && !s.warm, apply: (s: PlanWorldState) => ({ ...s, warm: true }) },
  { id: 'sleep at home', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && !s.rested, apply: (s: PlanWorldState) => ({ ...s, rested: true }) },
  { id: 'rest where you stand', cost: 1, isApplicable: (s: PlanWorldState) => !s.rested, apply: (s: PlanWorldState) => ({ ...s, rested: true }) },
  { id: 'work at job', cost: 1, isApplicable: (s: PlanWorldState) => !s.worked, apply: (s: PlanWorldState) => ({ ...s, worked: true }) },
  { id: 'visit friends', cost: 1, isApplicable: (s: PlanWorldState) => !s.socialized, apply: (s: PlanWorldState) => ({ ...s, socialized: true }) },
  // Purpose comes from a job and safety from a home: the labour market and the
  // homes rebalance hand those out, so the villager waits on them where it is.
  { id: 'look for work', cost: 1, isApplicable: (s: PlanWorldState) => !s.purposeful, apply: (s: PlanWorldState) => ({ ...s, purposeful: true }) },
  { id: 'seek a home', cost: 1, isApplicable: (s: PlanWorldState) => !s.safe, apply: (s: PlanWorldState) => ({ ...s, safe: true }) },
  { id: 'recover', cost: 1, isApplicable: (s: PlanWorldState) => !s.healthy, apply: (s: PlanWorldState) => ({ ...s, healthy: true }) },
  // Leisure: stand where you are. The renderer draws it (and an empty plan) idle.
  { id: 'idle', cost: 1, isApplicable: (s: PlanWorldState) => !s.idled, apply: (s: PlanWorldState) => ({ ...s, idled: true }) },
];
/** How many of `mindActions` are the ones above; systems' own follow. */
const SHARED_ACTIONS = mindActions.length;

/** Goal for each motive. A goal is satisfied when its done fact is true or
 *  the underlying need has recovered above the satisfaction threshold. */
const mindGoals: Record<string, Goal> = {
  eat: { id: 'eat', facts: { fed: true }, isSatisfied: (s: PlanWorldState) => s.fed === true || ((s.hunger ?? 1) as number) > NEED_SATISFIED },
  drink: { id: 'drink', facts: { drunk: true }, isSatisfied: (s: PlanWorldState) => s.drunk === true || ((s.thirst ?? 1) as number) > NEED_SATISFIED },
  warmth: { id: 'warmth', facts: { warm: true }, isSatisfied: (s: PlanWorldState) => s.warm === true || ((s.warmth ?? 1) as number) > WARMED_THROUGH },
  rest: { id: 'rest', facts: { rested: true }, isSatisfied: (s: PlanWorldState) => s.rested === true || ((s.rest ?? 1) as number) > NEED_SATISFIED },
  // Night sleep is a routine, not a need gone low: rest never falls far by
  // day, and a villager who slept on its job tile never walked anywhere. Met
  // only by sleeping at home, so the plan from away is [go home, sleep at home].
  sleep: { id: 'sleep', facts: { rested: true, at: 'home' }, isSatisfied: (s: PlanWorldState) => s.rested === true && s.at === 'home' },
  socialize: { id: 'socialize', facts: { socialized: true }, isSatisfied: (s: PlanWorldState) => s.socialized === true || ((s.social ?? 1) as number) > NEED_SATISFIED },
  work: { id: 'work', facts: { worked: true }, isSatisfied: (s: PlanWorldState) => s.worked === true },
  purpose: { id: 'purpose', facts: { purposeful: true }, isSatisfied: (s: PlanWorldState) => s.purposeful === true || ((s.purpose ?? 1) as number) > NEED_SATISFIED },
  safety: { id: 'safety', facts: { safe: true }, isSatisfied: (s: PlanWorldState) => s.safe === true || ((s.safety ?? 1) as number) > NEED_SATISFIED },
  health: { id: 'health', facts: { healthy: true }, isSatisfied: (s: PlanWorldState) => s.healthy === true || ((s.health ?? 1) as number) > NEED_SATISFIED },
  leisure: { id: 'leisure', facts: { idled: true }, isSatisfied: (s: PlanWorldState) => s.idled === true },
};
/** The villager GOAP actions and goals, for tests that check `planMind`. */
export const MIND_ACTIONS: readonly Action[] = mindActions;
export const MIND_GOALS: Readonly<Record<string, Goal>> = mindGoals;

/** A fact of a system's own that its actions or goals read. */
export interface MindFact {
  /** Its value as a villager starts to plan, unless SimSystem.mindFacts says otherwise. */
  readonly start: unknown;
  /** The same string for any two values the actions and goals treat alike: the
   *  plan memo tells starts apart by it. `flagKey` for a done-flag. */
  key(value: unknown): string;
}

const mindFacts = new Map<string, MindFact>();

/**
 * Give every villager more to plan with: actions, goals (each reached through
 * a motive of the same id, SimSystem.motives) and every fact they read beyond
 * the shared ones. Called at module scope. Actions are tried in id order, so
 * the order modules load in cannot change a plan.
 */
export function registerMindPieces(pieces: {
  readonly actions?: readonly Action[];
  readonly goals?: readonly Goal[];
  readonly facts?: Readonly<Record<string, MindFact>>;
}): void {
  const { actions = [], goals = [], facts = {} } = pieces;
  for (const { id } of actions) if (mindActions.some((a) => a.id === id)) throw new Error(`mind action '${id}' is already registered`);
  for (const { id } of goals) if (Object.hasOwn(mindGoals, id)) throw new Error(`mind goal '${id}' is already registered`);
  for (const id of Object.keys(facts)) if (mindFacts.has(id)) throw new Error(`mind fact '${id}' is already registered`);
  const own = [...mindActions.splice(SHARED_ACTIONS), ...actions];
  mindActions.push(...own.sort((a, b) => (a.id < b.id ? -1 : 1)));
  for (const goal of goals) mindGoals[goal.id] = goal;
  for (const [id, fact] of Object.entries(facts)) mindFacts.set(id, fact);
  mindPlanCache.clear();
}

/** The systems' own facts as a villager starts to plan. */
export function startFacts(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [id, fact] of mindFacts) out[id] = fact.start;
  return out;
}

/** How a done-flag reads to the actions (`!s.fed`) and the goals (`=== true`). */
export function flagKey(v: unknown): string {
  return v === true ? 't' : v ? 'y' : 'n';
}
const needKey = (v: unknown, enough = NEED_SATISFIED): string => (((v ?? 1) as number) > enough ? '1' : '0');
const stockKey = (v: unknown): string => (((v ?? 0) as number) > 0 ? '1' : '0');

/** Memo key for a mindGoals plan from `s`: every fact mindActions and
 *  mindGoals read. Each action only sets done-flags, `at`, or takes one off a
 *  positive stock (always a new state), so two starts that agree on these give
 *  the same search graph and the same plan. Keep in step with the tables;
 *  systems' own facts bring their keys (registerMindPieces). */
function mindPlanKey(s: PlanWorldState, goal: Goal): string {
  // Added up, not joined from a list: villagers plan all day long.
  let key = '';
  for (const [id, fact] of mindFacts) key += `|${fact.key(s[id])}`;
  key += goal.id + (s.at === 'home' ? 'h' : 'a');
  key += flagKey(s.fed) + flagKey(s.drunk) + flagKey(s.warm) + flagKey(s.rested) + flagKey(s.worked) + flagKey(s.socialized);
  key += flagKey(s.purposeful) + flagKey(s.safe) + flagKey(s.healthy) + flagKey(s.idled);
  key += stockKey(s.foodStock) + stockKey(s.firewoodStock);
  key += needKey(s.hunger) + needKey(s.thirst) + needKey(s.warmth, WARMED_THROUGH) + needKey(s.rest) + needKey(s.social);
  return key + needKey(s.purpose) + needKey(s.safety) + needKey(s.health);
}
const mindPlanCache = new Map<string, PlanResult | null>();

/**
 * `plan()` for villagers, memoised. Every villager plans from the same small
 * fact space many times a day; searching it afresh was most of a headless
 * year. Returns exactly what `plan()` returns (tests/sim/mind-plan-memo.test.ts);
 * any goal or action set other than the villager tables takes the full search.
 */
export function planMind(state: PlanWorldState, goal: Goal, actions: readonly Action[]): PlanResult | null {
  if (actions !== mindActions || mindGoals[goal.id] !== goal) return plan(state, goal, actions);
  const key = mindPlanKey(state, goal);
  let result = mindPlanCache.get(key);
  if (result === undefined) {
    result = plan(state, goal, actions);
    mindPlanCache.set(key, result);
  }
  return result === null ? null : { steps: [...result.steps], cost: result.cost };
}
