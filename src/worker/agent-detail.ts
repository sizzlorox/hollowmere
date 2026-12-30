/**
 * On-demand inspector detail read straight from the live ECS world: one
 * villager's full agent state (needs, goal and plan, memories, relationships,
 * skills, traits, inventory, home/workplace) and one building's state, stock,
 * workers and residents. Pure reads: nothing here mutates the sim.
 */
import type { Entity, World } from '../sim/ecs.js';
import { Clothing, Villager, NeedsComponent } from '../sim/villager.js';
import { COAT } from '../sim/coats.js';
import { MindComponent } from '../sim/mind.js';
import {
  RelationshipsComponent,
  EducationComponent,
  relationshipKind,
  relationshipStrength,
  type RelationshipKind,
} from '../sim/skills-social.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import { kinOf, memoriesOf, type Memory } from './memories.js';
import { KnowledgeComponent } from '../sim/knowledge.js';
import { Position } from '../sim/position.js';
import { Building, buildingType } from '../sim/building.js';
import { ItemPile, haulDestination, householdTrip, storeTrip } from '../sim/haul.js';
import { housesIn } from '../sim/home-stock.js';
import { Stockpile } from '../sim/storage.js';
import { goodsName, ITEM_TYPES } from '../sim/items.js';
import simData from '../../data/tuning.js';
import { gatheringOf } from '../sim/systems/gathering.js';
import { roundOf } from '../sim/systems/rounds.js';
import { buildingActivity } from './building-activity.js';
import { ww } from './state.js';

/** One needs bar, 0 (critical) .. 1 (satisfied). */
export interface NeedBar {
  readonly id: 'hunger' | 'thirst' | 'warmth' | 'rest' | 'health' | 'social' | 'safety' | 'purpose' | 'mood';
  readonly value: number;
}

/** Calories and variety behind the hunger bar: the town store each home fetches
 *  its food from. What the villager's own home holds is `homeStock`. */
export interface DietDetail {
  /** Calories one person eats per day (data/tuning.ts economy). */
  readonly caloriesPerDay: number;
  /** Edible calories in the town's item stocks, per living villager. */
  readonly caloriesInStorePerHead: number;
  /** Days the town's food store feeds everyone (settlement food kg /
   *  (population x food per person per day)). */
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
  /** Key memories (wedding, births, deaths, disasters, finished buildings),
   *  newest first. */
  readonly memories: ReadonlyArray<Memory>;
  /** Living kin first, then friends, acquaintances and rivals. */
  readonly relationships: ReadonlyArray<Relationship>;
  readonly skills: Readonly<Record<string, number>>;
  readonly traits: Readonly<Record<string, number>>;
  readonly inventory: ReadonlyArray<{ readonly type: string; readonly quantity: number }>;
  /** Where it carries its load ('stockpile' or a site's building type), null
   *  while it carries nothing. Optional: test fakes predate it. */
  readonly haulingTo?: string | null;
  readonly home: string | null;
  /** Its home's own food and firewood; null for a camper. Optional: test
   *  fakes predate it. */
  readonly homeStock?: HomeStockDetail | null;
  /** Condition of its coat, 0 (none left of it) .. 1 (new), and whether it is
   *  worn out, so due for a new one (sim/coats.ts). Optional too. */
  readonly coat?: { readonly condition: number; readonly wornOut: boolean } | null;
  readonly workplace: string | null;
  /** While at work, how far the work is, 0..1: its `siteWork` when it builds,
   *  else its next load; null away from work. Optional: test fakes predate it. */
  readonly workProgress?: number | null;
  /** What a builder does at its workplace now ('under construction', …,
   *  'repair'); null at a workplace that needs no builder. Optional too. */
  readonly siteWork?: string | null;
  /** True while it chops at a tree: `workProgress` is how far through. Optional too. */
  readonly fellingTree?: boolean;
  /** 'fishing' or 'foraging' for who works at those huts, else null. Optional too. */
  readonly gathering?: string | null;
  /** The load it is making at work: `made` units so far of the `of` it will
   *  carry off; null away from work and for a builder. Optional too. */
  readonly loadInHand?: { readonly type: string; readonly made: number; readonly of: number } | null;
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
  /** The household's own food and firewood; null for a workshop or a house
   *  still being built. Optional: test fakes predate it. */
  readonly homeStock?: HomeStockDetail | null;
  /** How full a storehouse or cellar in use is, in kg; null for any other
   *  building. Optional: test fakes predate it. */
  readonly storage?: { readonly storedKg: number; readonly capacityKg: number } | null;
  /** What it is doing now, in words (building-activity.ts). Optional: test
   *  fakes predate it. */
  readonly activity?: string;
}

/** What a household has at home, and how long it lasts (home-stock.ts). */
export interface HomeStockDetail {
  readonly foodKg: number;
  readonly firewoodKg: number;
  /** Whole days each lasts its residents (firewood: of heating); null with
   *  nobody living there. */
  readonly foodDays: number | null;
  readonly firewoodDays: number | null;
}

const NEED_IDS: readonly NeedBar['id'][] = [
  'hunger',
  'thirst',
  'warmth',
  'rest',
  'health',
  'social',
  'safety',
  'purpose',
  'mood',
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

function nameOf(
  world: World,
  entity: Entity,
  genealogyOf: (e: Entity) => number | null,
): { id: number | null; name: string } {
  return { id: genealogyOf(entity), name: world.getComponent(entity, Villager)?.name ?? `#${entity}` };
}

/** What lies at `entity`, its site pile and its store together, most first. */
function stacksOf(world: World, entity: Entity): Array<{ type: string; quantity: number }> {
  const total = new Map<string, number>();
  for (const holder of [world.getComponent(entity, ItemPile), world.getComponent(entity, Stockpile)]) {
    for (const [type, { quantity }] of holder?.stacks ?? []) total.set(type, (total.get(type) ?? 0) + quantity);
  }
  return [...total]
    .filter(([, quantity]) => quantity > 0)
    .map(([type, quantity]) => ({ type, quantity }))
    .sort((a, b) => b.quantity - a.quantity);
}

/** The camp's tents: homes 0..TENTS-1 (Settlement.rebalanceHomes spreads the
 *  living over the starting tents, then the housing buildings). */
const TENTS: number = simData.settlement.startingHouses;

/** A villager's `home` index as a name: `tent #n` for the camp, else the
 *  (home - TENTS)-th house (home-stock.ts housesIn). Numbered from 1. */
function homeLabel(home: number | null): string | null {
  if (home === null) return null;
  if (home < TENTS) return `tent #${home + 1}`;
  const k = home - TENTS;
  const house = housesIn(ww.settlement!.world)[k];
  return `${house?.[1].typeId ?? 'house'} #${k + 1}`;
}

/** The food and firewood in home `home`, or null when it has no stock of its own. */
function homeStockOf(home: number | null): HomeStockDetail | null {
  const h = home === null ? undefined : ww.settlement!.getHomeStocks().find((s) => s.home === home);
  if (!h) return null;
  const days = (kg: number, perDay: number): number | null =>
    h.residents === 0 ? null : Math.floor(kg / perDay + 1e-9);
  return {
    foodKg: h.foodKg,
    firewoodKg: h.firewoodKg,
    foodDays: days(h.foodKg, h.residents * FOOD_KG_PER_PERSON_DAY),
    firewoodDays: days(h.firewoodKg, h.firewoodPerDay),
  };
}

/** A villager's workplace as a name: the building type, or 'camp chores'
 *  for a founder chopping or gathering for the camp stockpile (sim/jobs.ts
 *  CampChores). */
function workplaceLabel(world: World, workplace: Entity | null): string | null {
  if (workplace === null) return null;
  const typeId = world.getComponent(workplace, Building)?.typeId;
  if (typeId !== undefined) return typeId;
  return world.hasComponent(workplace, Stockpile) ? 'camp chores' : `#${workplace}`;
}

/** What a builder does at `workplace` now, or null when it needs none. */
function siteWork(world: World, workplace: Entity | null): string | null {
  const building = workplace === null ? undefined : world.getComponent(workplace, Building);
  if (!building?.wantsBuilder()) return null;
  if (building.state === 'planned') return 'clearing the site';
  return building.state === 'damaged' ? 'repair' : 'under construction';
}

/** The trip for goods `entity` is on, as the inspector words it, or null:
 *  food or firewood for the home, a new coat, or the yard's goods into a store. */
function errandOf(world: World, entity: Entity): { goal: string; plan: string[]; carrying: boolean } | null {
  const store = storeTrip(world, entity);
  if (store) {
    const good = goodsName(store.good);
    return {
      goal: `store ${good}`,
      plan: [`walk to the ${store.from}`, `carry ${good} to the ${store.store}`],
      carrying: store.carrying,
    };
  }
  const trip = householdTrip(world, entity);
  if (!trip) return null;
  const { good, carrying } = trip;
  return good === 'clothing'
    ? { goal: 'fetch a new coat', plan: ['walk to storage', 'put on a new coat'], carrying }
    : { goal: `fetch ${good} for the home`, plan: ['walk to storage', `carry ${good} home`], carrying };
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
  const knowledge = world.getComponent(entity, KnowledgeComponent);
  const pos = world.getComponent(entity, Position);
  const records = ww.settlement!.getGenealogyRecords();
  const me = records[id];
  // A trip for goods comes before the mind's own plan (haul.ts walks it); the
  // town-born have a round instead of either.
  const errand = errandOf(world, entity);
  const round = roundOf(ww.settlement!, entity);
  const coat = world.getComponent(entity, Clothing);

  return {
    id,
    entity,
    x: pos ? pos.x : null,
    y: pos ? pos.y : null,
    needs: needs ? NEED_IDS.map((n) => ({ id: n, value: needs[n] })) : null,
    diet: diet(),
    currentGoal: v.dead ? null : (errand?.goal ?? round?.goal ?? mind?.currentGoalId ?? null),
    plan: v.dead ? [] : (errand?.plan ?? round?.plan ?? mind?.currentPlan.map((s) => s.actionId) ?? []),
    planStep: errand ? (errand.carrying ? 1 : 0) : (round?.step ?? mind?.planStepIndex ?? 0),
    memories: me ? memoriesOf(world, entity, me, records, genealogyOf) : [],
    relationships: relationshipsOf(world, entity, me ?? null, records, entityOf, genealogyOf),
    skills: { ...v.skills },
    traits: { ...v.traits },
    inventory: v.inventory.map((i) => ({ type: i.type, quantity: i.quantity })),
    haulingTo: haulDestination(world, entity),
    home: homeLabel(v.home),
    homeStock: homeStockOf(v.home),
    coat: coat ? { condition: coat.condition, wornOut: coat.condition < COAT.replaceBelow } : null,
    workplace: workplaceLabel(world, v.workplace),
    workProgress: ww.settlement!.workProgress(entity),
    siteWork: siteWork(world, v.workplace),
    fellingTree: ww.settlement!.treeBeingFelled(entity) !== null,
    gathering: gatheringOf(ww.settlement!)?.poseOf(entity)?.work ?? null,
    loadInHand: ww.settlement!.loadInHand(entity),
    educated: world.getComponent(entity, EducationComponent)?.educated ?? false,
    knownFacts: knowledge ? Object.keys(knowledge.knownFacts).length : 0,
  };
}

/** Living kin first (spouse, children, parents, siblings), then everyone met,
 *  strongest bond first: friends above acquaintances, rivals last. The dead
 *  are memories, not relationships. */
function relationshipsOf(
  world: World,
  entity: Entity,
  me: VillagerRecord | null,
  records: ReadonlyArray<VillagerRecord>,
  entityOf: (id: number) => Entity | null,
  genealogyOf: (e: Entity) => number | null,
): Relationship[] {
  const rel = world.getComponent(entity, RelationshipsComponent);
  const affinityTo = (e: Entity | null): number => (e === null ? 0 : (rel?.affinity[e] ?? 0));
  const lastMet = (e: Entity | null): number | null => (e === null ? null : (rel?.metAt[e] ?? null));
  const out: Relationship[] = [];
  const kin = new Set<number>();
  for (const k of me ? kinOf(records, me) : []) {
    if (k.record.dead || kin.has(k.record.id)) continue;
    kin.add(k.record.id);
    const e = entityOf(k.record.id);
    out.push({
      id: k.record.id,
      name: k.record.name,
      kind: k.tie,
      affinity: relationshipStrength(affinityTo(e), k.tie),
      lastMet: lastMet(e),
    });
  }
  const others: Relationship[] = [];
  for (const [other, affinity] of Object.entries(rel?.affinity ?? {})) {
    const e = Number(other);
    const who = nameOf(world, e, genealogyOf);
    if (who.id !== null && kin.has(who.id)) continue;
    if (world.getComponent(e, Villager)?.dead ?? true) continue;
    others.push({
      ...who,
      kind: relationshipKind(affinity, null),
      affinity: relationshipStrength(affinity, null),
      lastMet: lastMet(e),
    });
  }
  others.sort((a, b) => b.affinity - a.affinity || (a.id ?? 0) - (b.id ?? 0));
  return [...out, ...others];
}

/** One relationship as the inspector shows it: who, what they are to the
 *  villager, and how strong the bond is (-1..1). */
export interface Relationship {
  readonly id: number | null;
  readonly name: string;
  readonly kind: RelationshipKind;
  readonly affinity: number;
  readonly lastMet: number | null;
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
  // Home indices start with the camp's tents (homeLabel).
  const home =
    category === 'housing'
      ? TENTS + sites.slice(0, id).filter((s) => buildingType(s.typeId).category === 'housing').length
      : null;
  const workers: Array<{ id: number | null; name: string }> = [];
  const residents: Array<{ id: number | null; name: string }> = [];
  for (const [e, v] of world.query(Villager)) {
    if (v.dead) continue;
    if (v.workplace === site.entity) workers.push(nameOf(world, e, genealogyOf));
    if (home !== null && v.home === home) residents.push(nameOf(world, e, genealogyOf));
  }
  const store = world.getComponent(site.entity, Stockpile);
  const atWork = ww
    .settlement!.getVillagers()
    .some((v) => !v.dead && v.atWork && world.getComponent(v.entity, Villager)?.workplace === site.entity);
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
    homeStock: homeStockOf(home),
    storage: store ? { storedKg: store.storedWeightKg(), capacityKg: store.capacityKg } : null,
    activity: buildingActivity(ww.settlement!, site.entity, { workers: workers.length, atWork }, residents.length),
  };
}
