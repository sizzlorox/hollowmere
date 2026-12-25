/**
 * Item type registry: the physical goods that exist in the world (logs,
 * firewood, grain, bread, ...). Every tuning number is loaded from
 * `data/sim.json` (`items`), never hard-coded, so balancing needs no code
 * change (BRIEF constraint #4).
 *
 * Deterministic: pure lookups over the loaded data table.
 */

import simData from '../../data/sim.json';
import type { SimItemType } from '../../data/sim.d.js';
import { TICKS_PER_DAY } from './config.js';

export interface ItemType {
  readonly id: string;
  readonly weightKg: number; // mass of one unit
  readonly category: 'food' | 'fuel' | 'material' | 'tool' | 'clothing';
  /** Whether the item degrades with use (tools, clothing) rather than spoiling. */
  readonly wearsOut: boolean;
  /** Ticks of use before one wearable unit is consumed (0 = not wearable). */
  readonly durabilityTicks: number;
  /** Fraction of stored quantity lost per day, indexed by season (0..3). */
  readonly spoilagePerDay: ReadonlyArray<number>;
  /** Multiplier applied to spoilage in cold storage (1 = no slowing). */
  readonly coldStorageMultiplier: number;
  readonly calories: number; // 0 for non-food
  readonly edible: boolean;
}

type SimData = typeof simData;

/** All known item types, keyed by id. Built once at module load. */
export const ITEM_TYPES: ReadonlyMap<string, ItemType> = ((): Map<string, ItemType> => {
  const map = new Map<string, ItemType>();
  const items = (simData as SimData).items as unknown as SimItemType[];
  for (const raw of items) {
    map.set(raw.id, {
      id: raw.id,
      weightKg: raw.weightKg,
      category: raw.category,
      wearsOut: raw.wearsOut,
      durabilityTicks: raw.durabilityTicks,
      spoilagePerDay: [...raw.spoilagePerDay],
      coldStorageMultiplier: raw.coldStorageMultiplier,
      calories: raw.calories,
      edible: raw.edible,
    });
  }
  return map;
})();

/** The item type with the given id, or throws when unknown. */
export function itemType(id: string): ItemType {
  const type = ITEM_TYPES.get(id);
  if (!type) {
    throw new Error(`items: unknown item type "${id}"`);
  }
  return type;
}

/** Items whose id does not read as the name of the goods. */
const GOODS_NAMES: Readonly<Record<string, string>> = {
  log: 'logs',
  plank: 'planks',
  tool: 'tools',
  hide: 'hides',
  ironOre: 'iron ore',
  driedFood: 'dried food',
  wildFood: 'wild food',
};

/** What an observer reads for item `id` ("logs", "iron ore"). */
export function goodsName(id: string): string {
  return GOODS_NAMES[id] ?? id;
}

/** Base spoilage rate per game minute for one unit of `id` in `season`. */
export function spoilageRatePerTick(id: string, season: number): number {
  return typeSpoilagePerTick(itemType(id), season);
}

/** spoilageRatePerTick for an item type already looked up. */
export function typeSpoilagePerTick(type: Pick<ItemType, 'spoilagePerDay'>, season: number): number {
  return (type.spoilagePerDay[season] ?? 0) / TICKS_PER_DAY;
}
