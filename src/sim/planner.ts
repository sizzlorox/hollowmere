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

/**
 * Sorted-key layout of the last object shape seen by `canonical`. Every state
 * in one search comes from spreading the start state, so they share a key
 * list. Re-sorting and re-quoting the same keys on every call was most of the
 * settlement's tick time; the layout is reused while the key list matches.
 */
interface ShapeLayout {
  readonly keys: readonly string[];
  /** Indices into `keys`, in sorted key order. */
  readonly order: readonly number[];
  /** `"key":` for each sorted position, comma-led after the first. */
  readonly prefix: readonly string[];
}

let lastShape: ShapeLayout = { keys: [], order: [], prefix: [] };

function shapeOf(keys: string[]): ShapeLayout {
  const cached = lastShape.keys;
  if (cached.length === keys.length) {
    let same = true;
    for (let i = 0; i < keys.length; i++) {
      if (cached[i] !== keys[i]) {
        same = false;
        break;
      }
    }
    if (same) return lastShape;
  }
  // Same order as Array.prototype.sort() on the keys: UTF-16 code units.
  const order = keys.map((_k, i) => i).sort((a, b) => (keys[a] < keys[b] ? -1 : 1));
  const prefix = order.map((i, j) => (j === 0 ? '' : ',') + JSON.stringify(keys[i]) + ':');
  lastShape = { keys, order, prefix };
  return lastShape;
}

/** Canonical, order-independent serialisation of a state for the visited set. */
function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonical(v)).join(',') + ']';
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    // Hold the layout locally: nested objects may replace `lastShape`.
    const { order, prefix } = shapeOf(keys);
    let out = '{';
    for (let j = 0; j < order.length; j++) {
      out += prefix[j] + canonical(obj[keys[order[j]]]);
    }
    return out + '}';
  }
  return JSON.stringify(value);
}

/**
 * Visited-set keys relative to one search's start state.
 *
 * Every state in a search is a spread of the start state with one or two
 * fields changed, so serialising all of it for every successor was most of
 * the planner's time. A state with the start's key set is keyed by only the
 * fields whose canonical form differs from the start's (`D|`); any other
 * shape falls back to the full canonical form (`F|`). Field canonical forms
 * are unambiguous JSON, so two states get equal keys exactly when their full
 * canonical forms are equal: the search, and so the plan, is unchanged.
 */
class StateKeys {
  private readonly keys: readonly string[];
  private readonly keySet: ReadonlySet<string>;
  private readonly start: WorldState;
  private readonly startCanon: readonly string[];

  constructor(start: WorldState) {
    // Sorted, so the diff lists fields in the same order whatever the shape.
    this.keys = Object.keys(start).sort();
    this.keySet = new Set(this.keys);
    this.start = start;
    this.startCanon = this.keys.map((k) => canonical(start[k]));
  }

  key(state: WorldState): string {
    const own = Object.keys(state);
    if (own.length !== this.keys.length || !own.every((k) => this.keySet.has(k))) {
      return 'F|' + canonical(state);
    }
    let out = 'D|';
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i];
      const v = state[k];
      if (v === this.start[k] && v === v) continue;
      const c = canonical(v);
      if (c !== this.startCanon[i]) out += i + '=' + c + ';';
    }
    return out;
  }
}

/** Upper bound on state expansions to keep the search short-horizon and bounded. */
const MAX_EXPANSIONS = 10000;

type Node = {
  state: WorldState;
  key: string;
  steps: { readonly actionId: string }[];
  cost: number;
  insertion: number;
};

/** Strict (cost, insertion) order: the deterministic Dijkstra pop order. */
function before(a: Node, b: Node): boolean {
  return a.cost < b.cost || (a.cost === b.cost && a.insertion < b.insertion);
}

/**
 * Binary min-heap on (cost, insertion). Insertion numbers are unique, so the
 * order is total and the pop sequence equals a linear min-scan's.
 */
class Frontier {
  private readonly heap: Node[] = [];

  get size(): number {
    return this.heap.length;
  }

  push(node: Node): void {
    const h = this.heap;
    h.push(node);
    let i = h.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(h[i], h[parent])) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
  }

  pop(): Node {
    const h = this.heap;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && before(h[l], h[m])) m = l;
        if (r < h.length && before(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
}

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

  const stateKeys = new StateKeys(state);
  const startKey = stateKeys.key(state);
  const frontier = new Frontier();
  frontier.push({ state, key: startKey, steps: [], cost: 0, insertion: 0 });
  // Processed (closed) set: states whose cheapest cost is final. A state is
  // marked processed when popped, not when pushed, so a cheaper re-discovery
  // can still replace a costlier frontier entry (lazy Dijkstra).
  const processed = new Set<string>();
  // Cheapest cost pushed so far per state. A re-discovery at equal or higher
  // cost is dropped: the earlier entry has a lower insertion number, so it
  // would pop first anyway and the new one would only be stale. This keeps
  // the frontier near one live entry per state instead of one per path.
  const bestPushed = new Map<string, number>([[startKey, 0]]);

  let insertion = 1;
  let expansions = 0;

  while (frontier.size > 0) {
    // Extract the minimum by (cost, insertion) — deterministic tie-break.
    const node = frontier.pop();
    // Skip stale frontier entries for an already-finalized state.
    if (processed.has(node.key)) {
      continue;
    }
    processed.add(node.key);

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
      const key = stateKeys.key(next);
      // Skip successors already finalized; no cheaper path to them exists
      // (non-negative costs, processed in cost order).
      if (processed.has(key)) {
        continue;
      }
      const cost = node.cost + action.cost;
      const best = bestPushed.get(key);
      if (best !== undefined && best <= cost) {
        continue;
      }
      bestPushed.set(key, cost);
      frontier.push({
        state: next,
        key,
        steps: [...node.steps, { actionId: action.id }],
        cost,
        insertion: insertion++,
      });
    }
  }

  return null;
}
