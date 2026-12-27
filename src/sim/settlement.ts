/**
 * A running settlement: a town (town.ts) and the systems that move it.
 *
 * Nothing about town life is decided here. Every piece of it, built in or
 * new, is a system registered in town-registry.ts, which says how to add one;
 * this file only founds the town with them and runs them. One tick = one game
 * minute, never skipped.
 *
 * Pure TypeScript, no DOM: the same source runs headless in Node and in the
 * browser worker. Fully deterministic for a given seed.
 */
import './systems/index.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from './config.js';
import type { CouncilDecision, TownBoardKnowledge } from './council.js';
import type { DisasterEvent, DisasterOutcome, DisasterType } from './disasters.js';
import { townGround } from './land.js';
import type { LiveSave } from './live-save.js';
import { MIND_ACTIONS } from './mind-tables.js';
import { ObservedTown } from './observed-town.js';
import { getBoardKnowledge } from './town-board.js';
import { applyDisasterEffects, strikeDisaster } from './town-disasters.js';
import { applyProject } from './town-projects.js';
import type { TownOptions } from './town-types.js';
import { townSystems } from './town-registry.js';
import { getState, saveState, setState } from './town-save.js';
import type { SimSystem, WorldState } from './town-types.js';
import type { World as GameWorld } from './worldgen.js';

export type { SettlementRecord, SettlementSnapshot, SimContext, SimSystem, WorldState } from './town-types.js';
export { FoodSpoilageSystem, FoodSystem, HARVEST_DAY_OF_YEAR } from './systems/food.js';
export { MIND_ACTIONS, MIND_GOALS, planMind } from './mind-tables.js';

/** Every plan action id a villager can carry (getVillagers().currentPlan):
 *  the renderer must map each one to an animation (game-id ACTION_ANIMATION). */
export const MIND_ACTION_IDS: readonly string[] = Object.freeze(MIND_ACTIONS.map((a) => a.id));

export class Settlement extends ObservedTown {
  /**
   * @param options.settlers founding settlers; defaults to the tuned
   *   `startingPopulation`. 0 starts an empty world (BRIEF M1: "20 simulated
   *   years with no settlers"). Must be a finite non-negative integer.
   * @param options.forest the live forest on `world`; every log the town
   *   makes is then a tree felled in it.
   * @param options.waters the live fish in it; with the forest, what the
   *   town's fishers and foragers gather from.
   */
  constructor(seed: number, world?: GameWorld, options?: TownOptions) {
    super(seed, world, options);
    for (const entry of townSystems()) {
      const system = entry.create(this, options);
      if (system !== null) this.registerSystem(system);
    }
    this.clearGround();
  }

  /** Fell the trees on the town's building sites, fields and roads. */
  private clearGround(): void {
    this.forest?.clearGround(townGround(this));
  }

  /**
   * Add a system to this one town, after those it was founded with. `onInit`
   * runs now, once, with the current context. A system every town should have
   * registers itself instead (town-registry.ts).
   */
  registerSystem(system: SimSystem): void {
    this.systems.add(system);
    system.onInit?.(this.buildContext());
  }

  /** Advance the simulation by exactly one game minute. Never skips a tick. */
  tick(): void {
    this.clock.step();
    const day = Math.floor(this.clock.ticks / TICKS_PER_DAY);
    const dayChanged = day !== this.previousDay;
    const elapsedYear = Math.floor(this.clock.ticks / TICKS_PER_YEAR); // 0-indexed
    const yearChanged = elapsedYear > this.state.completedYears;

    const ctx = this.buildContext(dayChanged, yearChanged);

    if (dayChanged) {
      this.previousDay = day;
      for (const sys of this.systems.with('onDay')) sys.onDay(ctx);
    }
    if (yearChanged) {
      for (const sys of this.systems.with('onYear')) sys.onYear(ctx);
    }
    for (const sys of this.systems.with('onTick')) sys.onTick(ctx);
  }

  /** Hand over what the systems logged since the last call (trader visits,
   *  admissions, refusals with reasons), in tick order of the systems. */
  drainTradeEvents(): string[] {
    return this.systems.with('drainEvents').flatMap((sys) => sys.drainEvents());
  }

  /** Full serialisable state: everything that affects future ticks from this point. */
  getState(): WorldState {
    return getState(this);
  }

  /** getState() plus the running town itself: what a save file holds. */
  saveState(): WorldState & { live: LiveSave } {
    return saveState(this);
  }

  /** Restore state from getState() or saveState(). Rejects invalid state. */
  setState(state: WorldState): void {
    setState(this, state);
  }

  /** Everything the town board knows: the council's only information source. */
  getBoardKnowledge(): TownBoardKnowledge {
    return getBoardKnowledge(this);
  }

  /** Apply one council decision; false for a project no one knows. */
  applyProject(decision: CouncilDecision): boolean {
    const applied = applyProject(this, decision);
    if (applied) this.clearGround();
    return applied;
  }

  /** Force a disaster on the town now (observer debug menu). */
  strikeDisaster(type: DisasterType, at: { x: number; y: number }): DisasterEvent {
    return strikeDisaster(this, type, at);
  }

  /** Apply one day's disaster effects to population, food, livestock and buildings. */
  applyDisasterEffects(outcome: DisasterOutcome, malnutrition = 0): void {
    applyDisasterEffects(this, outcome, malnutrition);
  }
}
