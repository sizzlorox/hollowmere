/**
 * Storage buildings: stockpile yards, storehouses and cellars/barns.
 *
 * Each stockpile is an ECS component on a building entity that also carries a
 * `Position`. It holds a capacity limit (kg) and the physical item stacks
 * currently stored. Spoilage is applied to stored stacks by the
 * `StorageSystem` each tick, keyed to the current season; cold storage
 * (cellars) slows spoilage.
 *
 * Nothing teleports: items enter a stockpile only when a villager physically
 * hauls them there (see haul.ts), and they are unavailable while in transit.
 *
 * Deterministic: pure lookups over loaded item data; no Math.random.
 */
import { World } from './ecs.js';
import type { Entity } from './ecs.js';
import { TICKS_PER_DAY } from './config.js';
import { ITEM_TYPES, type ItemType } from './items.js';
import simData from '../../data/tuning.js';
import type { SimStorageType } from '../../data/sim.d.js';

export type StorageType = keyof typeof simData.storage;

/** The yard and the buildings that store goods (data/tuning.ts `storage`). */
export const STORAGE: Readonly<Record<string, SimStorageType>> = simData.storage;
const YARD: StorageType = 'stockpileYard';

/** Whether a building of `typeId` keeps what lies in it cold. */
export const isColdStore = (typeId: string): boolean => STORAGE[typeId]?.coldStorage ?? false;

/** The building to order for more room: one that keeps goods `cold`, or one
 *  that does not. Undefined when the data has none. */
export const storeToBuild = (cold: boolean): string | undefined =>
  Object.keys(STORAGE).find((typeId) => typeId !== YARD && isColdStore(typeId) === cold);

export interface ItemStack {
  quantity: number;
  spoilageTicks: number;
}

/** The town's food pool (SimState.food): meals set by, no item of their own. */
export const FOOD_POOL = 'food';

/** What storing a good, or giving it away, depends on. */
interface StoredGood extends Pick<ItemType, 'weightKg' | 'spoilagePerDay' | 'coldStorageMultiplier' | 'neverBartered'> {
  /** Meals set by for the town: they rot with the larders, before the day's
   *  meals (systems/food.ts), and the town hears of it when there are none
   *  (town-board.ts). */
  readonly mealsSetBy?: true;
}

/** Everything a store can hold: every item type, and the food pool by the kg. */
const STORED_GOODS: ReadonlyMap<string, StoredGood> = new Map<string, StoredGood>([
  ...ITEM_TYPES,
  [
    FOOD_POOL,
    {
      weightKg: 1,
      spoilagePerDay: simData.economy.foodPoolSpoilagePerDay,
      coldStorageMultiplier: simData.economy.foodPoolCellarMultiplier,
      mealsSetBy: true,
      neverBartered: true,
    },
  ],
]);

/** The id of everything a store can hold. */
export const GOODS: readonly string[] = [...STORED_GOODS.keys()];

/** The stored good `id`; undefined for one no store knows. */
export const storedGood = (id: string): StoredGood | undefined => STORED_GOODS.get(id);

const isAmount = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** What is wrong with a saved stack of goods; undefined for a sound one. */
export function savedStackProblem(typeId: unknown, stack: unknown): string | undefined {
  if (typeof typeId !== 'string' || !storedGood(typeId)) return `typeId "${String(typeId)}" is unknown`;
  const { quantity, spoilageTicks } = (stack ?? {}) as Partial<ItemStack>;
  if (!isAmount(quantity)) return `quantity must be a number of at least 0, got ${String(quantity)}`;
  return isAmount(spoilageTicks)
    ? undefined
    : `spoilageTicks must be a number of at least 0, got ${String(spoilageTicks)}`;
}

/** What is wrong with a saved load of goods that someone carries; undefined for a sound one. */
export function savedLoadProblem(load: unknown): string | undefined {
  const { type, quantity, weightKg } = (load ?? {}) as Partial<Record<string, unknown>>;
  if (typeof type !== 'string' || !storedGood(type)) return `type "${String(type)}" is unknown`;
  if (!isAmount(quantity)) return `quantity must be a number of at least 0, got ${String(quantity)}`;
  return isAmount(weightKg) ? undefined : `weightKg must be a number of at least 0, got ${String(weightKg)}`;
}

/** Kilograms one unit of `id` weighs in store; 0 for an unknown good. */
export const unitKg = (id: string): number => STORED_GOODS.get(id)?.weightKg ?? 0;

/** What becomes of goods the stores have no room for. New goods are left where
 *  they are (in the field, unmade); goods the town has already, or paid for,
 *  are piled up in the yard over its capacity. */
export type WhenFull = 'leave' | 'pile';

/** Who keeps the town's goods in its yard and buildings (store-rooms.ts).
 *  Quantities are in units of the good. */
export interface GoodsKeeper {
  /** Free kilograms in the yard and every store, less what is on its way there. */
  freeKg(): number;
  /** Find `quantity` of `id` a place, in the store `into` as far as it fits when
   *  one is given, and return how much there is room for. The books, which are
   *  the economy's to write, do not have it yet. */
  putAway(id: string, quantity: number, whenFull: WhenFull, into?: Entity): number;
  /** How much of `id` lies in the storage buildings, not out in the yard. */
  held(id: string): number;
  /** The books lost some of `id`: take it off the shelves if the yard had less. */
  settle(id: string): void;
}

/** A storage building with a capacity limit and stored item stacks. */
export class Stockpile {
  type: StorageType;
  capacityKg: number;
  coldStorage: boolean;
  /** typeId -> { quantity, spoilageTicks }. Built by hauling, drained by spoilage. */
  stacks: Map<string, ItemStack> = new Map();

  constructor(...args: unknown[]) {
    const [source] = args as [{ type?: StorageType; capacityKg?: number; coldStorage?: boolean } | undefined];
    this.type = source?.type ?? 'stockpileYard';
    this.capacityKg = source?.capacityKg ?? 0;
    this.coldStorage = source?.coldStorage ?? false;
  }

  /** Total kilograms currently stored (all stacks). */
  storedWeightKg(): number {
    let total = 0;
    for (const [typeId, stack] of this.stacks) total += unitKg(typeId) * stack.quantity;
    return total;
  }

  /** Free kilograms of capacity remaining. */
  freeCapacityKg(): number {
    return Math.max(0, this.capacityKg - this.storedWeightKg());
  }
}

const stockpiles = World.standing(Stockpile);

/** Share of a stack left after `minutes` of `season` in a store, cold or not.
 *  A good loses the same share of what is left every minute, so that a whole
 *  day costs it `spoilagePerDay` however the day is cut up. */
function shareLeft(good: StoredGood, season: number, minutes: number, cold: boolean): number {
  const perDay = (good.spoilagePerDay[season] ?? 0) * (cold ? good.coldStorageMultiplier : 1);
  return perDay > 0 ? Math.max(0, 1 - perDay) ** (minutes / TICKS_PER_DAY) : 1;
}

/**
 * Applies spoilage to every stored stack, and removes stacks whose quantity has
 * decayed away. Cold storage multiplies the daily share by the item's
 * coldStorageMultiplier (e.g. 0.4 for bread in a cellar).
 */
export class StorageSystem {
  private lostThisTick = 0;

  /** `minutes` of rot at once. `onRot` hears of each stack's loss: the books
   *  must lose it too. */
  tick(world: World, season: number, minutes = 1, onRot?: (store: Entity, typeId: string, lost: number) => void): void {
    this.lostThisTick = 0;
    for (const [entity, stockpile] of stockpiles(world)) {
      for (const [typeId, stack] of stockpile.stacks) {
        const good = storedGood(typeId);
        if (!good) continue; // unknown type: no spoilage data for it
        const before = stack.quantity;
        stack.quantity *= shareLeft(good, season, minutes, stockpile.coldStorage);
        stack.spoilageTicks += minutes;
        const lost = before - stack.quantity;
        this.lostThisTick += lost;
        if (lost > 0) onRot?.(entity, typeId, lost);
        if (stack.quantity <= 1e-6) {
          stockpile.stacks.delete(typeId);
        }
      }
    }
  }

  lostQuantityThisTick(): number {
    return this.lostThisTick;
  }
}
