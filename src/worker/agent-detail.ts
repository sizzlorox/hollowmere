/**
 * On-demand inspector detail read straight from the live ECS world: one
 * villager's full agent state (needs, goal and plan, memories, relationships,
 * skills, traits, inventory, home/workplace) and one building's state, stock,
 * workers and residents. Pure reads: nothing here mutates the sim.
 */
import type { Entity, World } from '../sim/ecs.js';
import { Villager, NeedsComponent } from '../sim/villager.js';
import { MindComponent } from '../sim/mind.js';
import { RelationshipsComponent, MoodComponent, EducationComponent } from '../sim/skills-social.js';
import { GriefMemoryComponent } from '../sim/lifecycle.js';
import { KnowledgeComponent } from '../sim/knowledge.js';
import { Position } from '../sim/position.js';
import { Building, buildingType } from '../sim/building.js';
import { ItemPile, haulDestination } from '../sim/haul.js';
import { Stockpile } from '../sim/storage.js';
import { ITEM_TYPES } from '../sim/items.js';
import simData from '../../data/sim.json';
import { ww } from './state.js';

/** One needs bar, 0 (critical) .. 1 (satisfied). */
export interface NeedBar {
  readonly id: 'hunger' | 'thirst' | 'warmth' | 'rest' | 'health' | 'social' | 'safety' | 'purpose' | 'mood';
  readonly value: number;
}

/** Calories and variety behind the hunger bar. The sim feeds the town from
 *  one shared larder, so both are the larder as seen by this villager. */
export interface DietDetail {
  /** Calories one person eats per day (data/sim.json economy). */
  readonly caloriesPerDay: number;
  /** Edible calories in the town's item stocks, per living villager. */
  readonly caloriesInStorePerHead: number;
  /** Days the town's food store feeds everyone (the store the hunger need
   *  draws on: settlement food kg / (population x food per person per day)). */
  readonly foodDaysInStore: number;
  /** Distinct edible foods in stock. */
  readonly variety: number;
  readonly foods: readonly string[];
}

export interface VillagerAgentDetail {
  readonly id: number;
  readonly entity: number;
  readonly x: number | null;
  readonly y: number | null;
  /** Null for villagers the needs system does not tick (born mid-run). */
  readonly needs: readonly NeedBar[] | null;
  readonly diet: DietDetail;
  readonly currentGoal: string | null;
  readonly plan: readonly string[];
  readonly planStep: number;
  readonly memories: ReadonlyArray<{ readonly tick: number; readonly text: string }>;
  readonly relationships: ReadonlyArray<{ readonly id: number | null; readonly name: string; readonly affinity: number; readonly lastMet: number | null }>;
  readonly skills: Readonly<Record<string, number>>;
  readonly traits: Readonly<Record<string, number>>;
  readonly inventory: ReadonlyArray<{ readonly type: string; readonly quantity: number }>;
  /** Where it carries its load ('stockpile' or a site's building type), null
   *  while it carries nothing. Optional: test fakes predate it. */
  readonly haulingTo?: string | null;
  readonly home: string | null;
  readonly workplace: string | null;
  readonly educated: boolean;
  readonly knownFacts: number;
}

export interface BuildingAgentDetail {
  readonly id: number;
  readonly typeId: string;
  readonly category: string;
  readonly x: number;
  readonly y: number;
  readonly state: string;
  readonly condition: number;
  readonly progress: number;
  readonly stock: ReadonlyArray<{ readonly type: string; readonly quantity: number }>;
  readonly workers: ReadonlyArray<{ readonly id: number | null; readonly name: string }>;
  readonly residents: ReadonlyArray<{ readonly id: number | null; readonly name: string }>;
}

const NEED_IDS: readonly NeedBar['id'][] = [
  'hunger', 'thirst', 'warmth', 'rest', 'health', 'social', 'safety', 'purpose', 'mood',
];

const CALORIES_PER_DAY: number = simData.economy.consumptionPerPersonPerDay.foodCalories;
const FOOD_KG_PER_PERSON_DAY: number = simData.settlement.foodPerPersonPerDay;

function view(): ReturnType<NonNullable<typeof ww.settlement>['agentView']> {
  if (!ww.settlement) {
    throw new Error('agent detail: settlement not initialized; call init() first');
  }
  return ww.settlement.agentView();
}

function diet(): DietDetail {
  const settlement = ww.settlement!;
  const stocks = settlement.getBoardKnowledge().stocks;
  let calories = 0;
  const foods: string[] = [];
  for (const [id, qty] of stocks) {
    const type = ITEM_TYPES.get(id);
    if (!type || !type.edible || type.calories <= 0 || qty <= 0) continue;
    calories += type.calories * qty;
    foods.push(id);
  }
  const population = Math.max(1, settlement.getPopulation());
  return {
    caloriesPerDay: CALORIES_PER_DAY,
    caloriesInStorePerHead: Math.round(calories / population),
    foodDaysInStore: Math.floor(settlement.getFood() / (population * FOOD_KG_PER_PERSON_DAY)),
    variety: foods.length,
    foods,
  };
}

function nameOf(world: World, entity: Entity, genealogyOf: (e: Entity) => number | null): { id: number | null; name: string } {
  return { id: genealogyOf(entity), name: world.getComponent(entity, Villager)?.name ?? `#${entity}` };
}

function stacksOf(world: World, entity: Entity): Array<{ type: string; quantity: number }> {
  const out: Array<{ type: string; quantity: number }> = [];
  const piles = [world.getComponent(entity, ItemPile)?.stacks, world.getComponent(entity, Stockpile)?.stacks];
  for (const stacks of piles) {
    if (!stacks) continue;
    for (const [type, s] of stacks) {
      if (s.quantity > 0) out.push({ type, quantity: s.quantity });
    }
  }
  return out;
}

/** Building entities in render order (the order SimBindings.building ids index). */
function buildingEntities(): Array<{ entity: Entity; typeId: string }> {
  return ww.settlement!.getBuildingSites().map((b) => ({ entity: b.entity, typeId: b.typeId }));
}

/** Housing buildings in render order; a villager's `home` is an index into this. */
function homeLabel(home: number | null): string | null {
  if (home === null) return null;
  const houses = buildingEntities().filter((b) => buildingType(b.typeId).category === 'housing');
  const house = houses[home];
  return house ? `${house.typeId} #${home}` : `house #${home}`;
}

/** One villager's full agent state, by genealogy id. Null when the villager
 *  has no live entity (unknown id). */
export function villagerAgent(id: number): VillagerAgentDetail | null {
  const { world, entityOf, genealogyOf } = view();
  const entity = entityOf(id);
  if (entity === null) return null;
  const v = world.getComponent(entity, Villager);
  if (!v) return null;
  const needs = world.getComponent(entity, NeedsComponent);
  const mind = world.getComponent(entity, MindComponent);
  const rel = world.getComponent(entity, RelationshipsComponent);
  const mood = world.getComponent(entity, MoodComponent);
  const grief = world.getComponent(entity, GriefMemoryComponent);
  const knowledge = world.getComponent(entity, KnowledgeComponent);
  const pos = world.getComponent(entity, Position);

  const memories = [
    ...(grief?.memories ?? []).map((m) => ({ tick: m.acquiredAt, text: `Grieves ${m.relationship} ${m.deceasedName}` })),
    ...(mood?.events ?? []).map((e) => ({ tick: e.tick, text: `${e.kind} (${e.intensity >= 0 ? '+' : ''}${e.intensity.toFixed(2)})` })),
  ].sort((a, b) => b.tick - a.tick);

  const relationships = Object.entries(rel?.affinity ?? {})
    .map(([other, affinity]) => {
      const e = Number(other);
      return { ...nameOf(world, e, genealogyOf), affinity, lastMet: rel?.metAt[e] ?? null };
    })
    .sort((a, b) => b.affinity - a.affinity);

  return {
    id,
    entity,
    x: pos ? pos.x : null,
    y: pos ? pos.y : null,
    needs: needs ? NEED_IDS.map((n) => ({ id: n, value: needs[n] })) : null,
    diet: diet(),
    currentGoal: mind?.currentGoalId ?? null,
    plan: mind?.currentPlan.map((s) => s.actionId) ?? [],
    planStep: mind?.planStepIndex ?? 0,
    memories,
    relationships,
    skills: { ...v.skills },
    traits: { ...v.traits },
    inventory: v.inventory.map((i) => ({ type: i.type, quantity: i.quantity })),
    haulingTo: haulDestination(world, entity),
    home: homeLabel(v.home),
    workplace: v.workplace === null ? null : (world.getComponent(v.workplace, Building)?.typeId ?? `#${v.workplace}`),
    educated: world.getComponent(entity, EducationComponent)?.educated ?? false,
    knownFacts: knowledge ? Object.keys(knowledge.knownFacts).length : 0,
  };
}

/** One building's live state, by render index (SimBindings.building id). */
export function buildingAgent(id: number): BuildingAgentDetail | null {
  const { world, genealogyOf } = view();
  const sites = ww.settlement!.getBuildingSites();
  const site = sites[id];
  if (!site) return null;
  const b = world.getComponent(site.entity, Building);
  if (!b) return null;
  const category = buildingType(b.typeId).category;
  const houseIndex =
    category === 'housing' ? sites.slice(0, id).filter((s) => buildingType(s.typeId).category === 'housing').length : -1;
  const workers: Array<{ id: number | null; name: string }> = [];
  const residents: Array<{ id: number | null; name: string }> = [];
  for (const [e, v] of world.query(Villager)) {
    if (v.dead) continue;
    if (v.workplace === site.entity) workers.push(nameOf(world, e, genealogyOf));
    if (houseIndex >= 0 && v.home === houseIndex) residents.push(nameOf(world, e, genealogyOf));
  }
  return {
    id,
    typeId: b.typeId,
    category,
    x: site.x,
    y: site.y,
    state: b.state,
    condition: b.condition,
    progress: b.progress,
    stock: stacksOf(world, site.entity),
    workers,
    residents,
  };
}
