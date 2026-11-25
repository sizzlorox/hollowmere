/**
 * Hauling: stockpiles, item piles and haul jobs.
 *
 * Physical goods (logs, firewood, grain, bread, ...) exist as item stacks in
 * the world. They live in one of three places:
 *  - an `ItemPile` on the ground (a source, e.g. a just-cut log pile),
 *  - a villager's `inventory` while being carried (in transit, unavailable),
 *  - a `Stockpile` storage building (stored, subject to spoilage).
 *
 * Nothing teleports. A `HaulJob` moves a quantity of one item type from a
 * source pile to a destination stockpile: a villager walks to the source in
 * world space, loads the items (removing them from the source), walks to the
 * destination, and unloads them into the stockpile (if capacity allows). The
 * item is unavailable while in transit.
 *
 * The `HaulSystem` is stepped once per tick. It assigns idle villagers to
 * pending jobs, moves them one tile per tick toward their current target, and
 * loads/unloads when they arrive. Movement is deterministic Manhattan
 * stepping, so the same job sequence always yields the same history.
 *
 * All tuning (item weights, spoilage, storage capacities) comes from
 * `data/sim.json`, never hard-coded.
 */

import { Entity, World } from './ecs.js';
import { Position } from './position.js';
import { Villager, type Item } from './villager.js';
import { Stockpile } from './storage.js';
import { itemType, ITEM_TYPES } from './items.js';

/** Loose item stacks sitting on the ground at a tile (a haul source). */
export class ItemPile {
  /** typeId -> { quantity, spoilageTicks }. */
  stacks: Map<string, { quantity: number; spoilageTicks: number }> = new Map();

  constructor(...args: unknown[]) {
    const [source] = args as [
      | { stacks?: Record<string, { quantity: number }> }
      | undefined,
    ];
    if (source?.stacks) {
      for (const [typeId, stack] of Object.entries(source.stacks)) {
        this.stacks.set(typeId, { quantity: stack.quantity, spoilageTicks: 0 });
      }
    }
  }

  /** Total kilograms sitting in this pile. */
  weightKg(): number {
    let total = 0;
    for (const [typeId, stack] of this.stacks) {
      total += itemType(typeId).weightKg * stack.quantity;
    }
    return total;
  }

  /** Quantity of `typeId` available to haul. */
  quantityOf(typeId: string): number {
    return this.stacks.get(typeId)?.quantity ?? 0;
  }

  /** ItemPiles have no capacity limit. */
  freeCapacityKg(): number {
    return Infinity;
  }
  take(typeId: string, quantity: number): number {
    const stack = this.stacks.get(typeId);
    if (!stack || quantity <= 0) return 0;
    const taken = Math.min(quantity, stack.quantity);
    stack.quantity -= taken;
    if (stack.quantity <= 0) this.stacks.delete(typeId);
    return taken;
  }

}

/** One haul job: move `quantity` of `typeId` from source to destination. */
export class HaulJob {
  sourceEntity: Entity;
  destEntity: Entity;
  typeId: string;
  quantity: number;
  /** assigned -> carrying -> delivered. */
  state: 'assigned' | 'carrying' | 'delivered' = 'assigned';
  /** The villager carrying this job, or null while unassigned. */
  assignedVillager: Entity | null = null;
  /** Quantity already picked up (for partial loads). */
  pickedUp: number = 0;

  constructor(...args: unknown[]) {
    const [source] = args as [
      | {
          sourceEntity?: Entity;
          destEntity?: Entity;
          typeId?: string;
          quantity?: number;
        }
      | undefined,
    ];
    this.sourceEntity = source?.sourceEntity ?? 0;
    this.destEntity = source?.destEntity ?? 0;
    this.typeId = source?.typeId ?? '';
    this.quantity = source?.quantity ?? 0;
  }

  /** Remaining quantity still to be picked up. */
  remaining(): number {
    return this.quantity - this.pickedUp;
  }
}

/** Per-villager haul state: which job it is executing and its carry load. */
export class Hauling {
  jobEntity: Entity | null = null; // the HaulJob entity this villager serves
}

/** Step `pos` one tile closer to `target` (Manhattan, deterministic). */
function stepTowards(pos: Position, target: Position): void {
  const dx = target.x - pos.x;
  const dy = target.y - pos.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    pos.x += Math.sign(dx);
  } else {
    pos.y += Math.sign(dy);
  }
}

/** True when a villager is not already serving an active haul job. */
function isIdle(world: World, villager: Entity): boolean {
  for (const [, job] of world.query(HaulJob)) {
    if (job.state !== 'delivered' && job.assignedVillager === villager) {
      return false;
    }
  }
  return true;
}

/**
 * Processes all haul jobs for one tick.
 *
 * - `assigned`: assign an idle villager with spare weight capacity, then walk
 *   it to the source.
 * - `carrying`: walk the villager to the destination and unload into the
 *   stockpile.
 * - `delivered`: job complete.
 *
 * Returns the number of jobs completed this tick.
 */
export class HaulSystem {
  private completedThisTick = 0;

  tick(world: World): void {
    this.completedThisTick = 0;

    // 1. Assign unassigned jobs to idle villagers with capacity.
    for (const [jobEntity, job] of world.query(HaulJob)) {
      if (job.state !== 'assigned') continue;
      if (job.assignedVillager !== null) continue;
      if (!ITEM_TYPES.has(job.typeId)) continue; // unknown item type: cannot haul
      if (job.quantity <= 0) { // nothing to haul: trivially complete, no villager needed
        job.state = 'delivered';
        this.completedThisTick += 1;
        continue;
      }

      const villager = findIdleCarrier(world, job);
      if (!villager) continue;

      job.assignedVillager = villager;
      const hauling = world.getComponent(villager, Hauling);
      if (hauling) hauling.jobEntity = jobEntity;
    }

    // 2. Execute each active job.
    for (const [, job] of world.query(HaulJob)) {
      if (job.state === 'delivered') continue;
      const villager = job.assignedVillager;
      if (villager === null) continue;

      const villagerPos = world.getComponent(villager, Position);
      const villagerComp = world.getComponent(villager, Villager);
      const hauling = world.getComponent(villager, Hauling);
      if (!villagerPos || !villagerComp || !hauling) continue;

      if (job.state === 'assigned') {
        const sourcePos = world.getComponent(job.sourceEntity, Position);
        if (!sourcePos) continue;
        if (villagerPos.equals(sourcePos)) {
          const pickedUp = loadIntoVillager(world, villagerComp, job);
          if (pickedUp) {
            job.state = 'carrying';
          } else {
            // Nothing could be picked up. If the source is a known pile that is
            // empty (or lacks this type), the job can never progress: complete
            // it and free the villager instead of stranding them at the source
            // forever. An invalid source (no pile at all) stays 'assigned'.
            const stockpile = world.getComponent(job.sourceEntity, Stockpile);
            const pile = stockpile ? undefined : world.getComponent(job.sourceEntity, ItemPile);
            const holder = stockpile ?? pile;
            const available = holder?.stacks.get(job.typeId)?.quantity ?? 0;
            if (holder && available <= 0) {
              job.state = 'delivered';
              this.completedThisTick += 1;
              hauling.jobEntity = null;
            }
            // else: no holder: stay 'assigned', villager keeps retrying.
          }
        } else {
          stepTowards(villagerPos, sourcePos);
        }
      } else {
        // carrying
        const destPos = world.getComponent(job.destEntity, Position);
        if (!destPos) continue;
        if (villagerPos.equals(destPos)) {
          if (unloadIntoStockpile(world, villagerComp, job)) {
            // Everything the villager carried is now in storage. Either the
            // full quantity was hauled, or the source ran dry: nothing more
            // can be picked up, so the job is complete and the villager is
            // free to serve another job.
            job.state = 'delivered';
            this.completedThisTick += 1;
            hauling.jobEntity = null;
          }
          // A blocked unload keeps the job `carrying`: the villager stays at
          // the destination and retries once the stockpile frees capacity.
        } else {
          stepTowards(villagerPos, destPos);
        }
      }
    }
  }

  completedThisTickCount(): number {
    return this.completedThisTick;
  }
}

/** Find an idle villager with enough spare weight capacity for the job. */
function findIdleCarrier(world: World, job: HaulJob): Entity | null {
  let best: Entity | null = null;
  let bestFree = -1;
  const type = itemType(job.typeId);
  const weight = type.weightKg * job.quantity;

  for (const [entity, villager] of world.query(Villager)) {
    if (villager.dead) continue;
    if (!isIdle(world, entity)) continue;
    if (villager.weightLimitKg - villager.carriedWeightKg() < weight) continue;

    const pos = world.getComponent(entity, Position);
    if (!pos) continue;
    // Deterministic tie-break: lowest entity id, then closest.
    const sourcePos = world.getComponent(job.sourceEntity, Position);
    const dist = sourcePos ? pos.distanceTo(sourcePos) : Infinity;
    if (best === null || dist < bestFree) {
      best = entity;
      bestFree = dist;
    }
  }
  return best;
}

/** Load items from the source (a Stockpile or an ItemPile) into the villager's
 *  inventory. Returns true when something was picked up. */
function loadIntoVillager(
  world: World,
  villagerComp: Villager,
  job: HaulJob,
): boolean {
  const stockpile = world.getComponent(job.sourceEntity, Stockpile);
  const pile = stockpile ? undefined : world.getComponent(job.sourceEntity, ItemPile);
  const holder = stockpile ?? pile;
  if (!holder) return false;

  const available = holder.stacks.get(job.typeId)?.quantity ?? 0;
  const toTake = Math.min(job.remaining(), available);
  if (toTake <= 0) return false;

  const type = itemType(job.typeId);
  const weight = type.weightKg * toTake;
  if (villagerComp.weightLimitKg - villagerComp.carriedWeightKg() < weight) return false;

  const stack = holder.stacks.get(job.typeId)!;
  stack.quantity -= toTake; // removed from source: unavailable in transit
  if (stack.quantity <= 0) holder.stacks.delete(job.typeId);
  villagerComp.inventory.push({ type: job.typeId, quantity: toTake, weightKg: weight });
  job.pickedUp += toTake;
  return true;
}

/** A storage destination a villager can unload into: a Stockpile (capacity
 * limited) or an ItemPile (unlimited, e.g. a construction site pile). Both
 * expose `.stacks` keyed by item type. */
export interface UnloadHolder {
  /** typeId -> { quantity, spoilageTicks }. */
  readonly stacks: Map<string, { quantity: number; spoilageTicks: number }>;
  /** Free kilograms of capacity, or Infinity when unlimited. */
  readonly freeCapacityKg: () => number;
}

/** Unload carried items into the destination holder if it has capacity.
 *
 * Returns true when the unload actually happened. The caller only promotes a
 * job to `delivered` on success; a blocked unload keeps the job `carrying`
 * so the villager retries once space frees up.
 */
function unloadIntoHolder(
  world: World,
  villagerComp: Villager,
  job: HaulJob,
): boolean {
  const stockpile = world.getComponent(job.destEntity, Stockpile);
  const pile = stockpile ? undefined : world.getComponent(job.destEntity, ItemPile);
  const holder: UnloadHolder | undefined = stockpile ?? pile;
  if (!holder) return false;

  // Consolidate everything the villager is carrying of this job's type.
  let carriedQty = 0;
  let carriedWeight = 0;
  const remaining: Item[] = [];
  for (const item of villagerComp.inventory) {
    if (item.type === job.typeId) {
      carriedQty += item.quantity;
      carriedWeight += item.weightKg;
    } else {
      remaining.push(item);
    }
  }
  if (carriedQty <= 0) return false;

  if (holder.freeCapacityKg() < carriedWeight) return false; // no room: keep carrying

  const stack = holder.stacks.get(job.typeId);
  if (stack) {
    stack.quantity += carriedQty;
  } else {
    holder.stacks.set(job.typeId, { quantity: carriedQty, spoilageTicks: 0 });
  }
  villagerComp.inventory = remaining;
  return true;
}

function unloadIntoStockpile(
  world: World,
  villagerComp: Villager,
  job: HaulJob,
): boolean {
  return unloadIntoHolder(world, villagerComp, job);
}
