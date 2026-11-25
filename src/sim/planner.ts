/**
 * Short-horizon GOAP planner for villager utility AI.
 *
 * A planner turns a chosen goal into an ordered sequence of actions by
 * searching the state graph from the current world state to any state that
 * satisfies the goal. Actions carry a cost, so the search returns the cheapest
 * valid plan (Dijkstra over the action graph).
 *
 * Determinism: actions are tried in the order supplied by the caller, ties are
 * broken by insertion order, and the visited set uses a canonical key sort, so
 * identical inputs always yield an identical plan. No Math.random, no
 * Date.now, no iteration-order dependence.
 */

export type WorldState = Record<string, unknown>;

export interface Action {
  /** Human-readable action name, unique within a plan's action set. */
  readonly id: string;
  /** Non-negative cost; cheaper plans are preferred. */
  readonly cost: number;
  /** True when this action can execute in the given state. */
  readonly isApplicable: (s: WorldState) => boolean;
  /** Returns the successor state. Must not mutate `s`. */
  readonly apply: (s: WorldState) => WorldState;
}

export interface Goal {
  readonly id: string;
  readonly facts: Record<string, unknown>;
  /** True when this goal has been achieved in the given state. */
  readonly isSatisfied: (s: WorldState) => boolean;
}

export interface PlanResult {
  readonly steps: { readonly actionId: string }[];
  readonly cost: number;
}

/** Canonical, order-independent serialisation of a state for the visited set. */
function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonical(v)).join(',') + ']';
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return (
      '{' +
      keys
        .map(
          (k) =>
            JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k]),
        )
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

/** Upper bound on state expansions to keep the search short-horizon and bounded. */
const MAX_EXPANSIONS = 10000;

/**
 * Plan the cheapest action sequence that takes `state` to a state satisfying
 * `goal`. Returns null when no valid plan exists within the expansion budget.
 *
 * The search is a Dijkstra over the action graph: the first time a
 * goal-satisfying node is popped from the frontier it is the cheapest plan.
 *
 * States are marked processed when popped, not when pushed, so a cheaper
 * re-discovery of a state can still replace a costlier frontier entry.
 */
export function plan(
  state: WorldState,
  goal: Goal,
  actions: readonly Action[],
): PlanResult | null {
  if (goal.isSatisfied(state)) {
    return { steps: [], cost: 0 };
  }

  type Node = {
    state: WorldState;
    steps: { readonly actionId: string }[];
    cost: number;
    insertion: number;
  };

  const frontier: Node[] = [
    { state, steps: [], cost: 0, insertion: 0 },
  ];
  // Processed (closed) set: states whose cheapest cost is final. A state is
  // marked processed when popped, not when pushed, so a cheaper re-discovery
  // can still replace a costlier frontier entry (lazy Dijkstra).
  const processed = new Set<string>();

  let insertion = 1;
  let expansions = 0;

  while (frontier.length > 0) {
    // Extract the minimum by (cost, insertion) — deterministic tie-break.
    let bestIdx = 0;
    for (let i = 1; i < frontier.length; i++) {
      const a = frontier[i];
      const b = frontier[bestIdx];
      if (a.cost < b.cost || (a.cost === b.cost && a.insertion < b.insertion)) {
        bestIdx = i;
      }
    }
    const node = frontier.splice(bestIdx, 1)[0];
    const nodeKey = canonical(node.state);
    // Skip stale frontier entries for an already-finalized state.
    if (processed.has(nodeKey)) {
      continue;
    }
    processed.add(nodeKey);

    expansions++;
    if (expansions > MAX_EXPANSIONS) {
      return null;
    }

    if (goal.isSatisfied(node.state)) {
      return { steps: node.steps, cost: node.cost };
    }

    // Try actions in the caller-supplied order (deterministic).
    for (const action of actions) {
      if (!action.isApplicable(node.state)) {
        continue;
      }
      const next = action.apply(node.state);
      // Skip successors already finalized; no cheaper path to them exists
      // (non-negative costs, processed in cost order).
      if (processed.has(canonical(next))) {
        continue;
      }
      frontier.push({
        state: next,
        steps: [...node.steps, { actionId: action.id }],
        cost: node.cost + action.cost,
        insertion: insertion++,
      });
    }
  }

  return null;
}
