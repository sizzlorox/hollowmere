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
import { itemType, typeSpoilagePerTick, ITEM_TYPES } from './items.js';

export type StorageType = 'stockpileYard' | 'storehouse' | 'cellar';

export interface ItemStack {
  quantity: number;
  spoilageTicks: number;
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
    for (const [typeId, stack] of this.stacks) {
      if (!ITEM_TYPES.has(typeId)) continue; // unknown type: no weight data
      total += itemType(typeId).weightKg * stack.quantity;
    }
    return total;
  }

  /** Free kilograms of capacity remaining. */
  freeCapacityKg(): number {
    return Math.max(0, this.capacityKg - this.storedWeightKg());
  }
}

/**
 * Applies spoilage to every stored stack each tick, and removes stacks whose
 * quantity has decayed away. Cold storage multiplies the per-tick rate by the
 * item's coldStorageMultiplier (e.g. 0.4 for bread in a cellar).
 *
 * Returns the total quantity lost this tick, for the chronicle / council.
 */
export class StorageSystem {
  private lostThisTick = 0;

  tick(world: World, season: number): void {
    this.lostThisTick = 0;
    for (const [_entity, stockpile] of world.query(Stockpile)) {
      const cold = stockpile.coldStorage;
      for (const [typeId, stack] of stockpile.stacks) {
        // Looked up once: this runs for every stack every game minute.
        const type = ITEM_TYPES.get(typeId);
        if (!type) continue; // unknown type: no spoilage data for it
        let rate = typeSpoilagePerTick(type, season);
        if (cold) {
          rate *= type.coldStorageMultiplier;
        }
        const before = stack.quantity;
        stack.quantity *= 1 - rate;
        stack.spoilageTicks += 1;
        this.lostThisTick += before - stack.quantity;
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
