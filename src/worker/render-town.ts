/**
 * The town at a glance, for the always-visible HUD (BRIEF, "What the screen
 * tells you at a glance"): its people as adults and children, and its stocks
 * grouped as food, firewood, building materials, tools and clothing. Pure.
 */
import simData from '../../data/sim.json';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../sim/config.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import { EDIBLE_IDS } from '../sim/food-draw.js';
import { ITEM_TYPES } from '../sim/items.js';
import { FOOD_POOL } from '../sim/storage.js';

const ADULT_FROM_DAYS = simData.lifecycle.childMaxYears * DAYS_PER_MONTH * MONTHS_PER_YEAR;

/** The living, by age. */
export interface TownPeople {
  adults: number;
  children: number;
}

/** Counted from the genealogy, not the drawn villagers: a child born in the
 *  town has no needs or position yet, so the renderer's list leaves it out
 *  and read '27 people (20 adults, 0 children)'. */
export function townPeople(records: ReadonlyArray<Pick<VillagerRecord, 'dead' | 'ageDays'>>): TownPeople {
  const out = { adults: 0, children: 0 };
  for (const r of records) {
    if (r.dead) continue;
    if (r.ageDays < ADULT_FROM_DAYS) out.children++;
    else out.adults++;
  }
  return out;
}

/** Everything the town can eat, as FoodSystem draws it: the food pool, then
 *  every edible stock. */
const FOOD_IDS: readonly string[] = [FOOD_POOL, ...EDIBLE_IDS];

/** The goods a building order can ask for (data/sim.json `buildings`), in
 *  item order. */
export const BUILDING_MATERIAL_IDS: readonly string[] = [...ITEM_TYPES.keys()].filter((id) =>
  simData.buildings.some((b) => id in b.materials),
);

/** Firewood the hearths burn per person on a winter day. */
const FIREWOOD_PER_PERSON_DAY: number = simData.economy.consumptionPerPersonPerDay.firewoodKg;

/** Town store per group, unrounded (kg; tools and clothing in units). */
export interface TownStocks {
  food: number;
  firewood: number;
  /** Winter days the firewood heats the whole town; null with nobody to heat. */
  firewoodDays: number | null;
  /** Each building material, BUILDING_MATERIAL_IDS order, zeros included. */
  materials: Array<{ id: string; amount: number }>;
  tools: number;
  clothing: number;
}

export function townStocks(
  stocks: ReadonlyMap<string, number>,
  population: number,
  hearthKgPerDay: number = population * FIREWOOD_PER_PERSON_DAY,
): TownStocks {
  const stock = (id: string): number => stocks.get(id) ?? 0;
  const firewood = stock('firewood');
  return {
    food: FOOD_IDS.reduce((sum, id) => sum + stock(id), 0),
    firewood,
    firewoodDays: population > 0 ? firewood / hearthKgPerDay : null,
    materials: BUILDING_MATERIAL_IDS.map((id) => ({ id, amount: stock(id) })),
    tools: stock('tool'),
    clothing: stock('clothing'),
  };
}
