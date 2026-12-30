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
 * pending jobs, has the `MovementSystem` walk them to their current target like
 * anyone else, and loads/unloads when they arrive. A haul with no way to its
 * target is given up; goods left lying wait for a carrier who can reach them.
 *
 * All tuning (item weights, spoilage, storage capacities) comes from
 * `data/tuning.ts`, never hard-coded.
 */

import { Entity, World } from './ecs.js';
import { Position } from './position.js';
import { fendsForItself } from './rounds.js';
import { Movement, Villager, type Item } from './villager.js';
import { Stockpile, storedGood, unitKg } from './storage.js';
import { isStorage } from './store-rooms.js';
import { itemType, ITEM_TYPES } from './items.js';
import { Building } from './building.js';
import { haulsUnderWay } from './haul-under-way.js';
import { interrupt, MindComponent } from './mind.js';
import { MovementSystem } from './movement.js';

/** Loose item stacks sitting on the ground at a tile (a haul source). */
export class ItemPile {
  /** typeId -> { quantity, spoilageTicks }. */
  stacks: Map<string, { quantity: number; spoilageTicks: number }> = new Map();

  constructor(...args: unknown[]) {
    const [source] = args as [{ stacks?: Record<string, { quantity: number }> } | undefined];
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

/** What a household keeps at home (home-stock.ts), counted in kg. */
export type HouseholdGood = 'food' | 'firewood';

/** What a household trip fetches: goods for the home, or one coat for the
 *  villager itself, who puts it on at the storage (coats.ts). */
export type TripGood = HouseholdGood | 'clothing';

/** The two ends of a household trip: the town's books, and the homes' stocks
 *  or the carrier's back. */
export interface TownStore {
  /** Take up to `quantity` of `good` (kg; a coat is 1) out of what lies in the
   *  storage `source` (the yard when not given); returns how much was taken. */
  withdraw(good: TripGood, quantity: number, source?: Entity): number;
  /** Put `quantity` of `good` into the home at entity `home`, or a coat on `carrier`. */
  deposit(home: Entity, good: TripGood, quantity: number, carrier: Entity): void;
  /** Take up to `quantity` units of `typeId` out of what lies in `source` (the
   *  yard or a storehouse) for a store trip; returns how much was taken. */
  load(typeId: string, quantity: number, source: Entity): number;
  /** Put `quantity` units of `typeId` in the storehouse or cellar `store`. */
  unload(store: Entity, typeId: string, quantity: number): void;
  /** Take back `quantity` of `typeId` that will not reach its destination. */
  giveBack(typeId: string, quantity: number): void;
  /** A load of `quantity` `typeId` from `source` (a worker's workplace) has
   *  reached the town stockpile, or was brought in for a carrier who died or
   *  found no way there. */
  received?(typeId: string, quantity: number, source: Entity): void;
}

/**
 * What a haul is for.
 * - `goods`: units lying on a pile go to a building site or the yard.
 * - `home`: kg of a `HouseholdGood`, out of the town's books at the source,
 *   go into the stock of the home at the destination (home-stock.ts).
 * - `coat`: one coat out of the books, put on at the storage: source and
 *   destination are the same (coats.ts).
 * - `store`: units of any good in the books go from the yard or a storehouse
 *   into the storehouse or cellar at the destination (systems/stores.ts).
 */
export const HAUL_KINDS = ['goods', 'home', 'coat', 'store'] as const;
export type HaulKind = (typeof HAUL_KINDS)[number];

/** The kind of a haul in a save: `kind`, or for one from before hauls had a
 *  kind, what its `household` flag, its ends and the building type at its
 *  destination say. Undefined for a kind nobody knows. */
export function savedHaulKind(
  { kind, household }: { readonly kind?: unknown; readonly household?: unknown },
  staysPut: boolean,
  destTypeId: string | undefined,
): HaulKind | undefined {
  if (kind !== undefined) return HAUL_KINDS.find((known) => known === kind);
  if (household !== true) return 'goods';
  if (staysPut) return 'coat';
  return destTypeId !== undefined && isStorage(destTypeId) ? 'store' : 'home';
}

/** What is wrong with a saved haul that is still under way; undefined for a
 *  sound one. `destTypeId`: the building type at its destination. */
export function savedHaulProblem(
  {
    kind,
    typeId,
    quantity,
    pickedUp,
    hauler,
  }: {
    readonly kind: HaulKind;
    readonly typeId: unknown;
    readonly quantity: unknown;
    readonly pickedUp: unknown;
    readonly hauler: unknown;
  },
  destTypeId: string | undefined,
): string | undefined {
  const good = String(typeId);
  if (typeof quantity !== 'number' || !(quantity >= 0 && quantity < Infinity))
    return `has quantity ${String(quantity)}`;
  if (typeof pickedUp !== 'number' || !(pickedUp >= 0 && pickedUp <= quantity))
    return `has picked up ${String(pickedUp)} of quantity ${quantity}`;
  if (kind === 'goods') return storedGood(good) ? undefined : `hauls "${good}", which is no good`;
  if (kind === 'store' && !(destTypeId !== undefined && isStorage(destTypeId)))
    return `takes "${good}" to a store, but its end is none`;
  if (kind === 'store' && !storedGood(good)) return `takes "${good}" to a store, which is no good`;
  if (kind === 'home' && good !== 'food' && good !== 'firewood') return `takes "${good}" home, not food or firewood`;
  if (kind === 'coat' && good !== 'clothing') return `fetches "${good}", not a coat`;
  return hauler === null ? 'is a trip with nobody on it' : undefined;
}

/** One haul job: move `quantity` of `typeId` from source to destination. */
export class HaulJob {
  kind: HaulKind;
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
          kind?: HaulKind;
        }
      | undefined,
    ];
    this.kind = source?.kind ?? 'goods';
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

/** Whether `entity` is the open stockpile, no building that stores goods. */
const isYard = (world: World, entity: Entity): boolean =>
  world.hasComponent(entity, Stockpile) && !world.hasComponent(entity, Building);

const haulJobs = World.standing(HaulJob);

/** Per-villager haul state: which job it is executing and its carry load. */
export class Hauling {
  jobEntity: Entity | null = null; // the HaulJob entity this villager serves
}

const placeOf = World.reader(Position);
const moveOf = World.reader(Movement);
const villagerOf = World.reader(Villager);
const haulingOf = World.reader(Hauling);

/** What a haul moves, from where to where and what for. */
export type Trip = Pick<HaulJob, 'kind' | 'sourceEntity' | 'destEntity' | 'typeId' | 'quantity'>;

/** Put up `trip` for whoever has free hands, the way every haul starts.
 *  `spent` is a delivered haul to use again instead of a new entity. */
export function postTrip(world: World, trip: Trip, spent?: Entity): Entity {
  if (spent !== undefined) {
    Object.assign(world.getComponent(spent, HaulJob)!, new HaulJob(trip));
    return spent;
  }
  const jobEntity = world.createEntity();
  world.addComponent(jobEntity, HaulJob, trip);
  return jobEntity;
}

/** `carrier`, whose hands are free, takes the haul `jobEntity` on. */
export function takeOn(world: World, carrier: Entity, jobEntity: Entity): void {
  world.getComponent(jobEntity, HaulJob)!.assignedVillager = carrier;
  const hauling = world.getComponent(carrier, Hauling);
  if (hauling) hauling.jobEntity = jobEntity;
}

/** Send `carrier`, whose hands are free, on `trip`. */
export function sendOnTrip(world: World, carrier: Entity, trip: Trip, spent?: Entity): Entity {
  const jobEntity = postTrip(world, trip, spent);
  takeOn(world, carrier, jobEntity);
  return jobEntity;
}

/** Send `carrier` on `trip` with the load, made on the spot, on its back. */
export function sendOffLoaded(world: World, carrier: Entity, trip: Trip, spent?: Entity): Entity {
  const jobEntity = sendOnTrip(world, carrier, trip, spent);
  pickUp(world.getComponent(carrier, Villager)!, world.getComponent(jobEntity, HaulJob)!, trip.quantity);
  return jobEntity;
}

/** `villager` has `quantity` of what `job` moves on its back now. */
function pickUp(villager: Villager, job: HaulJob, quantity: number): void {
  villager.inventory.push({ type: job.typeId, quantity, weightKg: unitKg(job.typeId) });
  job.pickedUp += quantity;
  job.state = 'carrying';
}

/** How many `typeId` `villager` can still take on its back. */
export const canCarry = (villager: Villager, typeId: string): number =>
  Math.floor((villager.weightLimitKg - villager.carriedWeightKg()) / unitKg(typeId));

/** Where whoever serves `job` goes now: for its goods, or off with them. */
const targetOf = (world: World, job: HaulJob): Position | undefined =>
  world.getComponent(job.state === 'assigned' ? job.sourceEntity : job.destEntity, Position);

/** True when a villager is not already serving an active haul job. A hauler's
 *  `Hauling.jobEntity` names its job while it serves one (and is cleared on
 *  delivery), so that answers without scanning every job; only a villager
 *  without the component needs the scan. */
function isIdle(world: World, villager: Entity): boolean {
  const hauling = world.getComponent(villager, Hauling);
  if (hauling) {
    if (hauling.jobEntity === null) return true;
    const job = world.getComponent(hauling.jobEntity, HaulJob);
    return job === undefined || job.state === 'delivered';
  }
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

  /** @param store the town's books and homes that trips move goods between;
   *  without one there are only hauls of `goods`.
   *  @param movement walks the carriers; without the town's, over open ground. */
  constructor(
    private readonly store: TownStore | null = null,
    private readonly movement: MovementSystem = new MovementSystem(null),
  ) {}

  /** `villager`'s haul is over: it thinks of what to do from where it is now. */
  private setFree(world: World, villager: Entity, hauling: Hauling): void {
    hauling.jobEntity = null;
    this.movement.stop(world, villager);
    const mind = world.getComponent(villager, MindComponent);
    if (mind) interrupt(mind);
  }

  /** Step one trip with goods in the town's books: walk to the storage, take
   *  them out, walk to the home or store, put them down there. */
  private stepTrip(world: World, job: HaulJob, villager: Villager, hauling: Hauling): void {
    const store = this.store;
    const good = job.typeId as TripGood;
    const toStore = job.kind === 'store';
    const finish = (): void => {
      job.state = 'delivered';
      this.completedThisTick += 1;
      this.setFree(world, job.assignedVillager!, hauling);
    };
    const target = targetOf(world, job);
    const walk =
      store === null || !target || villager.dead
        ? 'no way'
        : this.movement.walkTo(world, job.assignedVillager!, target);
    if (walk === 'walking') return;
    if (store === null || walk === 'no way') {
      if (job.state === 'carrying') {
        putDown(villager, good);
        store?.giveBack(good, job.pickedUp);
      }
      return finish();
    }
    if (job.state === 'assigned') {
      const taken = toStore
        ? store.load(good, job.quantity, job.sourceEntity)
        : store.withdraw(good, job.quantity, job.sourceEntity);
      if (taken <= 0) return finish(); // somebody else took the last of it
      job.quantity = taken;
      return pickUp(villager, job, taken);
    }
    putDown(villager, good);
    if (toStore) store.unload(job.destEntity, good, job.pickedUp);
    else store.deposit(job.destEntity, good, job.pickedUp, job.assignedVillager!);
    finish();
  }

  /** `carrier` died or found no way: its job is for the next one, its load
   *  back where it was fetched. A worker's own load was fetched nowhere: it is
   *  brought in to the yard's books. */
  private giveUp(world: World, job: HaulJob, carrier: Entity, villager: Villager, hauling: Hauling): void {
    if (job.state === 'carrying') putDown(villager, job.typeId);
    if (job.state === 'assigned' || returnToSource(world, job)) {
      job.state = 'assigned';
      job.assignedVillager = null;
      job.pickedUp = 0;
    } else {
      job.state = 'delivered';
      this.completedThisTick += 1;
      if (isYard(world, job.destEntity)) this.store?.received?.(job.typeId, job.pickedUp, job.sourceEntity);
    }
    this.setFree(world, carrier, hauling);
  }

  tick(world: World): void {
    this.completedThisTick = 0;
    const underWay = haulsUnderWay(haulJobs(world));
    if (underWay.length === 0) return;
    this.movement.begin(world);

    // 1. Assign unassigned jobs to idle villagers with capacity.
    for (const [jobEntity, job] of underWay) {
      if (job.state !== 'assigned') continue;
      if (job.assignedVillager !== null) continue;
      if (!ITEM_TYPES.has(job.typeId)) continue; // unknown item type: cannot haul
      if (job.quantity <= 0) {
        // nothing to haul: trivially complete, no villager needed
        job.state = 'delivered';
        this.completedThisTick += 1;
        continue;
      }

      const villager = findIdleCarrier(world, job, this.movement);
      if (villager) takeOn(world, villager, jobEntity);
    }

    // 2. Execute each active job.
    for (const [, job] of underWay) {
      if (job.state === 'delivered') continue;
      const villager = job.assignedVillager;
      if (villager === null) continue;

      const villagerComp = villagerOf(world, villager);
      const hauling = haulingOf(world, villager);
      if (!placeOf(world, villager) || !moveOf(world, villager) || !villagerComp || !hauling) continue;

      if (job.kind !== 'goods') {
        this.stepTrip(world, job, villagerComp, hauling);
        continue;
      }

      const target = targetOf(world, job);
      if (!villagerComp.dead && !target) continue;
      const walk = villagerComp.dead || !target ? 'no way' : this.movement.walkTo(world, villager, target);
      if (walk === 'walking') continue;
      if (walk === 'no way') {
        this.giveUp(world, job, villager, villagerComp, hauling);
        continue;
      }

      if (job.state === 'assigned') {
        if (!loadIntoVillager(world, villagerComp, job)) {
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
            this.setFree(world, villager, hauling);
          }
          // else: no holder: stay 'assigned', villager keeps retrying.
        }
      } else if (unloadIntoStockpile(world, villagerComp, job)) {
        // Everything the villager carried is now in storage. Either the
        // full quantity was hauled, or the source ran dry: nothing more
        // can be picked up, so the job is complete and the villager is
        // free to serve another job. A blocked unload keeps the job
        // `carrying`: the villager stays at the destination and retries once
        // the stockpile frees capacity.
        job.state = 'delivered';
        this.completedThisTick += 1;
        this.setFree(world, villager, hauling);
        if (isYard(world, job.destEntity)) this.store?.received?.(job.typeId, job.pickedUp, job.sourceEntity);
      }
    }
  }

  completedThisTickCount(): number {
    return this.completedThisTick;
  }
}

/** Find an idle villager with enough spare weight capacity for the job, who can
 *  walk to its goods. Null while there is no way from those to where they go. */
function findIdleCarrier(world: World, job: HaulJob, movement: MovementSystem): Entity | null {
  let best: Entity | null = null;
  let bestFree = -1;
  const type = itemType(job.typeId);
  const weight = type.weightKg * job.quantity;
  const sourcePos = world.getComponent(job.sourceEntity, Position);
  const destPos = world.getComponent(job.destEntity, Position);
  if (sourcePos && destPos && !movement.canReach(sourcePos, destPos)) return null;

  for (const [entity, villager] of world.query(Villager)) {
    if (villager.dead) continue;
    if (!isIdle(world, entity) || !fendsForItself(world, entity)) continue;
    if (villager.weightLimitKg - villager.carriedWeightKg() < weight) continue;

    const pos = world.getComponent(entity, Position)!;
    if (sourcePos && !movement.canReach(pos, sourcePos)) continue;
    // Deterministic tie-break: lowest entity id, then closest.
    const dist = sourcePos ? pos.distanceTo(sourcePos) : Infinity;
    if (best === null || dist < bestFree) {
      best = entity;
      bestFree = dist;
    }
  }
  return best;
}

/** Take the load of `typeId` off `villager`'s back. */
function putDown(villager: Villager, typeId: string): void {
  villager.inventory = villager.inventory.filter((item) => item.type !== typeId);
}

/** Put the load of `job` back on the pile it was fetched from. False for a
 *  worker's load, made on the spot and bound for the yard. */
function returnToSource(world: World, job: HaulJob): boolean {
  if (isYard(world, job.destEntity)) return false;
  const holder = world.getComponent(job.sourceEntity, Stockpile) ?? world.getComponent(job.sourceEntity, ItemPile);
  if (!holder) return false;
  const stack = holder.stacks.get(job.typeId);
  if (stack) stack.quantity += job.pickedUp;
  else holder.stacks.set(job.typeId, { quantity: job.pickedUp, spoilageTicks: 0 });
  return true;
}

/** Load items from the source (a Stockpile or an ItemPile) into the villager's
 *  inventory. Returns true when something was picked up. */
function loadIntoVillager(world: World, villagerComp: Villager, job: HaulJob): boolean {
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
  pickUp(villagerComp, job, toTake);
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
function unloadIntoHolder(world: World, villagerComp: Villager, job: HaulJob): boolean {
  // A storehouse under repair has both: its materials go on the site's pile,
  // not in among the goods it stores.
  const holder: UnloadHolder | undefined =
    world.getComponent(job.destEntity, ItemPile) ?? world.getComponent(job.destEntity, Stockpile);
  if (!holder) return false;

  // Consolidate everything the villager is carrying of this job's type.
  let carriedQty = 0;
  const remaining: Item[] = [];
  for (const item of villagerComp.inventory) {
    if (item.type === job.typeId) {
      carriedQty += item.quantity;
    } else {
      remaining.push(item);
    }
  }
  if (carriedQty <= 0) return false;

  if (holder.freeCapacityKg() < carriedQty * unitKg(job.typeId)) return false; // no room: keep carrying

  const stack = holder.stacks.get(job.typeId);
  if (stack) {
    stack.quantity += carriedQty;
  } else {
    holder.stacks.set(job.typeId, { quantity: carriedQty, spoilageTicks: 0 });
  }
  villagerComp.inventory = remaining;
  return true;
}

function unloadIntoStockpile(world: World, villagerComp: Villager, job: HaulJob): boolean {
  return unloadIntoHolder(world, villagerComp, job);
}

/** The good a villager carries on its way to unload, or null while it carries
 *  nothing (what the renderer draws on its back and the inspector lists). */
export function carriedItem(world: World, villager: Entity): string | null {
  const jobEntity = world.getComponent(villager, Hauling)?.jobEntity;
  if (jobEntity === null || jobEntity === undefined) return null;
  const job = world.getComponent(jobEntity, HaulJob);
  return job?.state === 'carrying' ? job.typeId : null;
}

/** The haul `villager` is on, or null while it is on none of `kinds`. */
function haulOf(world: World, villager: Entity, ...kinds: HaulKind[]): HaulJob | null {
  const jobEntity = world.getComponent(villager, Hauling)?.jobEntity;
  const job = jobEntity == null ? undefined : world.getComponent(jobEntity, HaulJob);
  return job && kinds.includes(job.kind) && job.state !== 'delivered' ? job : null;
}

/** The household trip `villager` is on (what it fetches, and whether it has it
 *  on its back yet), or null while it is on none. */
export function householdTrip(world: World, villager: Entity): { good: TripGood; carrying: boolean } | null {
  const job = haulOf(world, villager, 'home', 'coat');
  return job && { good: job.typeId as TripGood, carrying: job.state === 'carrying' };
}

/** The trip to a storehouse or cellar `villager` is on: what it carries there,
 *  from where ('yard' or a building type) and into which building type. Null
 *  while it is on none. */
export function storeTrip(
  world: World,
  villager: Entity,
): { good: string; from: string; store: string; carrying: boolean } | null {
  const job = haulOf(world, villager, 'store');
  return (
    job && {
      good: job.typeId,
      from: world.getComponent(job.sourceEntity, Building)?.typeId ?? 'yard',
      store: world.getComponent(job.destEntity, Building)!.typeId,
      carrying: job.state === 'carrying',
    }
  );
}

/** Where a villager carrying a load takes it: 'stockpile', 'home' on a
 *  household trip, the building type of a site (e.g. 'woodenHouse'), or null
 *  while it carries nothing. */
export function haulDestination(world: World, villager: Entity): string | null {
  if (carriedItem(world, villager) === null) return null;
  const job = world.getComponent(world.getComponent(villager, Hauling)!.jobEntity!, HaulJob)!;
  if (job.kind === 'coat') return null; // it goes on its back
  if (job.kind === 'home') return 'home';
  if (isYard(world, job.destEntity)) return 'stockpile';
  return world.getComponent(job.destEntity, Building)?.typeId ?? null;
}
