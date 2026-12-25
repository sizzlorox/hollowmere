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
import { typeSpoilagePerTick, ITEM_TYPES, type ItemType } from './items.js';
import simData from '../../data/sim.json';
import type { SimStorageType } from '../../data/sim.d.js';

export type StorageType = keyof typeof simData.storage;

/** The yard and the buildings that store goods (data/sim.json `storage`). */
export const STORAGE: Readonly<Record<string, SimStorageType>> = simData.storage;
const YARD: StorageType = 'stockpileYard';

/** Whether a building of `typeId` keeps what lies in it cold. */
export const isColdStore = (typeId: string): boolean => STORAGE[typeId]?.coldStorage ?? false;

/** The building to order for more room: one that keeps goods `cold`, or one
 *  that does not. Undefined when the data has none. */
export const storeToBuild = (cold: boolean): string | undefined => Object.keys(STORAGE).find((typeId) => typeId !== YARD && isColdStore(typeId) === cold);

export interface ItemStack {
  quantity: number;
  spoilageTicks: number;
}

/** The town's food pool (SimState.food): meals set by, no item of their own. */
export const FOOD_POOL = 'food';

/** What storing a good depends on. */
type StoredGood = Pick<ItemType, 'weightKg' | 'spoilagePerDay' | 'coldStorageMultiplier'>;

/** Everything a store can hold: every item type, and the food pool by the kg. */
const STORED_GOODS: ReadonlyMap<string, StoredGood> = new Map<string, StoredGood>([
  ...ITEM_TYPES,
  [FOOD_POOL, { weightKg: 1, spoilagePerDay: simData.economy.foodPoolSpoilagePerDay, coldStorageMultiplier: simData.economy.foodPoolCellarMultiplier }],
]);

/** The stored good `id`; undefined for one no store knows. */
export const storedGood = (id: string): StoredGood | undefined => STORED_GOODS.get(id);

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
  /** Put `quantity` of `id` away, enter it in the books, and return how much. */
  putAway(id: string, quantity: number, whenFull: WhenFull): number;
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
    const [source] = args as [
      | { type?: StorageType; capacityKg?: number; coldStorage?: boolean }
      | undefined,
    ];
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

/** Share of a stack lost per game minute, by item id, in a plain and in a cold store. */
type SpoilageRates = ReadonlyMap<string, { readonly plain: number; readonly cold: number }>;

/** The rates of `season`, made on first use. */
const spoilageRates = (() => {
  const bySeason = new Map<number, SpoilageRates>();
  return (season: number): SpoilageRates => {
    let rates = bySeason.get(season);
    if (!rates) {
      rates = new Map(
        [...STORED_GOODS].map(([id, type]) => {
          const plain = typeSpoilagePerTick(type, season);
          return [id, { plain, cold: plain * type.coldStorageMultiplier }];
        }),
      );
      bySeason.set(season, rates);
    }
    return rates;
  };
})();

/**
 * Applies spoilage to every stored stack, and removes stacks whose quantity has
 * decayed away. Cold storage multiplies the rate by the item's
 * coldStorageMultiplier (e.g. 0.4 for bread in a cellar).
 */
export class StorageSystem {
  private lostThisTick = 0;

  /** `minutes` of rot at once. `onRot` hears of each stack's loss: the books
   *  must lose it too. */
  tick(world: World, season: number, minutes = 1, onRot?: (store: Entity, typeId: string, lost: number) => void): void {
    this.lostThisTick = 0;
    const rates = spoilageRates(season);
    for (const [entity, stockpile] of stockpiles(world)) {
      const { coldStorage } = stockpile;
      for (const [typeId, stack] of stockpile.stacks) {
        const kept = rates.get(typeId);
        if (!kept) continue; // unknown type: no spoilage data for it
        const rate = coldStorage ? kept.cold : kept.plain;
        const before = stack.quantity;
        stack.quantity *= Math.max(0, 1 - rate * minutes);
        stack.spoilageTicks += minutes;
        this.lostThisTick += before - stack.quantity;
        if (rate > 0) onRot?.(entity, typeId, before - stack.quantity);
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
