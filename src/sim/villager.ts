/**
 * Villager state component and the needs system that drives it.
 *
 * A villager is a full autonomous agent: name, sex, age, family links, traits,
 * skills, inventory with a weight limit, home and workplace, current plan and
 * action. Its needs (hunger, thirst, warmth, rest, health, social, safety,
 * purpose, mood) decay each tick and are restored by inputs; unmet needs deal
 * health damage and can kill. Death causes: starvation, cold, thirst, health
 * collapse, old age.
 *
 * Deterministic: no Math.random, no Date.now, no iteration-order dependence.
 *
 * Note: component constructors use `...args: unknown[]` so the class type is
 * directly assignable to `ComponentClass` (see ecs.ts). Construction args are
 * destructured inside the constructor.
 */

import { type DeathCause, type LifeEnd, NeedsEngine } from './needs.js';
import { World, type Entity } from './ecs.js';
import { savedPositionProblem } from './position.js';

export type Sex = 'male' | 'female';

export interface TraitSet {
  diligence: number;
  sociability: number;
  bravery: number;
  frugality: number;
}

export interface SkillSet {
  farming: number;
  woodcutting: number;
  building: number;
  hunting: number;
  crafting: number;
  healing: number;
  teaching: number;
}

export interface Item {
  type: string;
  quantity: number;
  /** Of one unit. */
  weightKg: number;
}

export interface VillagerProps {
  name: string;
  sex: Sex;
  ageYears: number;
  mother: Entity | null;
  father: Entity | null;
  spouse: Entity | null;
  children: Entity[];
  traits: TraitSet;
  skills: SkillSet;
  weightLimitKg: number;
  home: Entity | null;
  workplace: Entity | null;
  homeTile: [number, number];
}

/** Worn clothing: condition 0..1, drives warmth protection. */
export class Clothing {
  condition = 1;
  constructor(...args: unknown[]) {
    const [source] = args as [{ condition?: number } | undefined];
    if (source?.condition !== undefined) {
      this.condition = Math.min(1, Math.max(0, source.condition));
    }
  }
}

export class Villager {
  name: string;
  sex: Sex;
  ageYears: number;
  mother: Entity | null;
  father: Entity | null;
  spouse: Entity | null;
  children: Entity[];
  traits: TraitSet;
  skills: SkillSet;
  weightLimitKg: number;
  home: Entity | null;
  workplace: Entity | null;
  homeTile: [number, number];
  dead = false;
  causeOfDeath: LifeEnd | null = null;
  currentPlan: string | null = null;
  currentAction: string | null = null;
  inventory: Item[] = [];

  constructor(...args: unknown[]) {
    const [props] = args as [VillagerProps];
    this.name = props.name;
    this.sex = props.sex;
    this.ageYears = props.ageYears;
    this.mother = props.mother;
    this.father = props.father;
    this.spouse = props.spouse;
    this.children = [...props.children];
    this.traits = { ...props.traits };
    this.skills = { ...props.skills };
    this.weightLimitKg = props.weightLimitKg;
    this.home = props.home;
    this.workplace = props.workplace;
    this.homeTile = props.homeTile;
  }

  carriedWeightKg(): number {
    let total = 0;
    for (const item of this.inventory) {
      total += item.weightKg * item.quantity;
    }
    return total;
  }

  canCarry(weightKg: number): boolean {
    return this.carriedWeightKg() + weightKg <= this.weightLimitKg;
  }
}

/** Needs as an ECS component (constructible from an optional source). */
export class NeedsComponent {
  hunger = 1;
  thirst = 1;
  warmth = 1;
  rest: number;
  health: number;
  social: number;
  safety: number;
  purpose: number;
  mood: number;
  constructor(...args: unknown[]) {
    const [source] = args as [Partial<NeedsComponent> | undefined];
    this.hunger = source?.hunger ?? 1;
    this.thirst = source?.thirst ?? 1;
    this.warmth = source?.warmth ?? 1;
    this.rest = source?.rest ?? 1;
    this.health = source?.health ?? 1;
    this.social = source?.social ?? 1;
    this.safety = source?.safety ?? 1;
    this.purpose = source?.purpose ?? 1;
    this.mood = source?.mood ?? 1;
  }
}

export type Needs = NeedsComponent;

const needy = World.standing(Villager, NeedsComponent);

/**
 * NeedsSystem runs the NeedsEngine over every villager with a Needs component,
 * applying per-villager inputs from a caller-supplied factory and marking deaths
 * on the Villager component.
 */
export class NeedsSystem {
  private readonly engine: NeedsEngine;

  constructor(...args: unknown[]) {
    const [engine] = args as [NeedsEngine | undefined];
    this.engine = engine ?? new NeedsEngine();
  }

  /**
   * Advance all living villagers by `dtTicks` game minutes.
   * `inputFactory(entity, villager, needs, clothing)` builds the NeedsInputs for
   * one villager. Returns the villagers that died this tick.
   */
  tick(
    world: World,
    dtTicks: number,
    inputFactory: (
      entity: Entity,
      villager: Villager,
      needs: Needs,
      clothing: Clothing | null | undefined,
    ) => {
      temperature: number;
      sheltered: boolean;
      homeFirewood: boolean;
      clothingCondition: number;
      ate: boolean;
      drank: boolean;
      slept: boolean;
      socialized: boolean;
      feltSafe: boolean;
      feltPurposeful: boolean;
      ageYears: number;
    },
  ): { entity: Entity; cause: DeathCause }[] {
    const deaths: { entity: Entity; cause: DeathCause }[] = [];
    const clothing = world.column(Clothing);
    const rows = needy(world);
    for (let i = 0; i < rows.length; i++) {
      const entity = rows[i][0];
      const villager = rows[i][1];
      const needs = rows[i][2];
      if (villager.dead) continue;
      const inputs = inputFactory(entity, villager, needs, clothing[entity]);
      const result = this.engine.update(needs, inputs, dtTicks);
      if (result.dead && result.cause) {
        villager.dead = true;
        villager.causeOfDeath = result.cause;
        deaths.push({ entity, cause: result.cause });
      }
    }
    return deaths;
  }
}

/**
 * A villager's current travel target and their progress along the path to it.
 * The `MovementSystem` owns this component: it resolves a path to `destination`
 * and advances `pathIndex` one tile per tick until the villager arrives.
 */
export class Movement {
  /** The tile the villager is walking toward, or null when not traveling. */
  destination: [number, number] | null = null;
  /** The HPA*-computed path from the villager's position to `destination`. */
  path: [number, number][] = [];
  /** Index into `path` of the next tile to step onto (path[0] is the start). */
  pathIndex = 0;
  /** Ticks its steps so far still take beyond the one each was made in: a
   *  heavy load makes a step last longer than a tick. */
  owed = 0;

  constructor(...args: unknown[]) {
    const [source] = args as [{ destination?: [number, number] } | undefined];
    if (source?.destination) {
      this.destination = [source.destination[0], source.destination[1]];
    }
  }
}

export type Move = Movement;

const isTile = (at: unknown): boolean =>
  Array.isArray(at) && at.length === 2 && savedPositionProblem({ x: at[0], y: at[1] }) === undefined;

/** Why a saved walk (a `Movement`'s, a child's round) cannot be walked;
 *  undefined when it can. */
export function savedWalkProblem({
  destination,
  path,
  pathIndex,
}: Readonly<Record<string, unknown>>): string | undefined {
  if (destination !== null && !isTile(destination)) return 'destination must be a tile or null';
  if (!Array.isArray(path) || !path.every(isTile)) return 'path must be a list of tiles';
  if (!Number.isInteger(pathIndex) || (pathIndex as number) < 0) return 'pathIndex must be a step along the path';
  return undefined;
}
