/**
 * Villager mind: staggered think ticks, goal selection, planning and re-plan.
 *
 * Each agent "thinks" on a staggered schedule (every `thinkInterval` game
 * minutes, offset by entity id so all agents don't think on the same tick).
 * On a think tick:
 *   1. Score motives with the utility AI scorer (needs, duties, time, weather,
 *      family, personality; personal survival overrides work).
 
 *   3. Ask the GOAP planner for a cheapest action sequence to that goal.
 *
 * Re-plan on interruption: when `interrupt()` is called (night falls, a storm,
 * a tool breaks, danger), the current plan is discarded and the next think
 * tick produces a fresh plan from the current state.
 *
 * No telepathy: the scoring context's `knownFacts` comes only from the
 * agent's own KnowledgeComponent (what they've seen, been told, or read at the
 * town board).
 *
 * Deterministic: same world state + same motives + same actions → same plan.
 * No Math.random, no Date.now, no iteration-order dependence.
 */

import type { Action, Goal, PlanResult, WorldState } from './planner.js';
import {
  pickMotive,
  type Motive,
  type ScoreContext,
} from './scorer.js';
import { plan } from './planner.js';
import type { KnowledgeComponent } from './knowledge.js';

export class MindComponent {
  /** The currently active goal id, or null when idle. */
  currentGoalId: string | null = null;
  /** The ordered action sequence for the current goal. */
  currentPlan: { readonly actionId: string }[] = [];
  /** Index into currentPlan of the next action to execute. */
  planStepIndex = 0;
  /** Last game tick at which this agent thought. */
  lastThinkTick = 0;
  /** When true, the current plan is invalid and must be re-planned. */
  interrupted = false;
  /** Game minutes between this agent's think ticks. */
  thinkInterval: number;
  constructor(...args: unknown[]) {
    const [thinkInterval] = args as [number | undefined];
    this.thinkInterval = Math.max(1, Number(thinkInterval ?? 60));
  }
}

export function createMind(thinkInterval: number): MindComponent {
  return new MindComponent(thinkInterval);
}

/** True when `entity` is due to think on this tick (staggered by entity id). */
export function shouldThink(tick: number, entity: number, interval: number): boolean {
  return (tick + entity) % interval === 0;
}

/** Mark the agent's plan as invalid; the next think tick re-plans. */
export function interrupt(mind: MindComponent): void {
  mind.interrupted = true;
  mind.currentPlan = [];
  mind.planStepIndex = 0;
}

/** The next action to execute, or null when the plan is exhausted. */
export function nextAction(mind: MindComponent): { readonly actionId: string } | null {
  if (mind.planStepIndex < mind.currentPlan.length) {
    return mind.currentPlan[mind.planStepIndex];
  }
  return null;
}

/** Advance the plan cursor by one completed step. */
export function advance(mind: MindComponent): void {
  if (mind.planStepIndex < mind.currentPlan.length) {
    mind.planStepIndex++;
  }
}

/** Context builder: supplies everything the mind needs for one agent, keeping
 * the mind decoupled from the not-yet-existing villager ECS. */
export interface MindContextBuilder {
  /** The scoring motives available to `entity` (needs, duties, social, ...). */
  motives(entity: number): readonly Motive[];
  /** Build the scoring context for `entity` at `tick` from their own knowledge
   * only (no telepathy). */
  build(
    entity: number,
    tick: number,
    knowledge: KnowledgeComponent,
  ): ScoreContext;
  /** The current world state used as the planning start state. */
  worldState(entity: number): WorldState;
  /** Resolve a chosen motive id into a Goal the planner can use. */
  goalFor(motiveId: string): Goal | null;
  /** The actions available to this agent. */
  actions(entity: number): readonly Action[];
  /** Optional replacement for `plan()` that must return exactly what `plan()`
   *  would (e.g. a memo over the facts the actions and goal read). */
  plan?(state: WorldState, goal: Goal, actions: readonly Action[]): PlanResult | null;
}

/**
 * Run one think tick for `entity`. Returns the newly chosen goal id, or null
 * when the agent is not due to think and not interrupted (keeps its plan).
 *
 * When the goal is already satisfied, the agent idles (goal cleared, no plan).
 */
export function think(
  entity: number,
  tick: number,
  mind: MindComponent,
  knowledge: KnowledgeComponent,
  builder: MindContextBuilder,
): string | null {
  const due = shouldThink(tick, entity, mind.thinkInterval);
  if (!due && !mind.interrupted) {
    return null;
  }

  const ctx = builder.build(entity, tick, knowledge);
  const motives = builder.motives(entity);
  const chosen = pickMotive(ctx, motives);
  if (chosen === null) {
    mind.currentGoalId = null;
    mind.currentPlan = [];
    mind.planStepIndex = 0;
    mind.interrupted = false;
    mind.lastThinkTick = tick;
    return null;
  }

  const goal = builder.goalFor(chosen.id);
  if (goal === null) {
    // No concrete goal for this motive; fall back to idling.
    mind.currentGoalId = null;
    mind.currentPlan = [];
    mind.planStepIndex = 0;
    mind.interrupted = false;
    mind.lastThinkTick = tick;
    return null;
  }

  // Skip re-planning when the goal is already satisfied.
  const state = builder.worldState(entity);
  if (goal.isSatisfied(state)) {
    mind.currentGoalId = null;
    mind.currentPlan = [];
    mind.planStepIndex = 0;
    mind.interrupted = false;
    mind.lastThinkTick = tick;
    return null;
  }

  const planner = builder.plan ?? plan;
  const planResult = planner(state, goal, builder.actions(entity));
  mind.currentGoalId = chosen.id;
  mind.currentPlan = planResult ? planResult.steps : [];
  mind.planStepIndex = 0;
  mind.interrupted = false;
  mind.lastThinkTick = tick;
  return chosen.id;
}

/** Re-plan immediately from the current state (used after an interruption).
 * Returns the newly chosen goal id or null. */
export function replan(
  entity: number,
  tick: number,
  mind: MindComponent,
  knowledge: KnowledgeComponent,
  builder: MindContextBuilder,
): string | null {
  mind.interrupted = true;
  return think(entity, tick, mind, knowledge, builder);
}
