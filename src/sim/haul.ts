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
import { Building } from './building.js';
import simData from '../../data/sim.json';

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

/** What a household keeps at home (home-stock.ts), counted in kg. */
export type HouseholdGood = 'food' | 'firewood';

/** What a household trip fetches: goods for the home, or one coat for the
 *  villager itself, who puts it on at the storage (coats.ts). */
export type TripGood = HouseholdGood | 'clothing';

/** The two ends of a household trip: the town's books, and the homes' stocks
 *  or the carrier's back. */
export interface TownStore {
  /** Take up to `quantity` of `good` (kg; a coat is 1) out of the town store;
   *  returns how much was taken. */
  withdraw(good: TripGood, quantity: number): number;
  /** Put `quantity` of `good` into the home at entity `home`, or a coat on `carrier`. */
  deposit(home: Entity, good: TripGood, quantity: number, carrier: Entity): void;
  /** A worker's load of `quantity` `typeId` has reached the town stockpile. */
  received?(typeId: string, quantity: number): void;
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
  /** A household's trip (home-stock.ts): `quantity` kg of a `HouseholdGood`
   *  from the town store (kept in the town's books, `TownStore`) at the source
   *  building into the stock of the home at the destination. Or one coat
   *  (coats.ts), put on at the storage: source and destination are the same. */
  household: boolean;

  constructor(...args: unknown[]) {
    const [source] = args as [
      | {
          sourceEntity?: Entity;
          destEntity?: Entity;
          typeId?: string;
          quantity?: number;
          household?: boolean;
        }
      | undefined,
    ];
    this.household = source?.household ?? false;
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

  /** @param store the town store and homes that household trips move goods
   *  between; without one there are no household trips. */
  constructor(private readonly store: TownStore | null = null) {}

  /** Step one household trip: walk to the storage, take the goods out of the
   *  town store, walk home, put them in the home's stock. */
  private stepHousehold(world: World, job: HaulJob, pos: Position, villager: Villager, hauling: Hauling): void {
    const store = this.store;
    const good = job.typeId as TripGood;
    const finish = (): void => {
      job.state = 'delivered';
      this.completedThisTick += 1;
      hauling.jobEntity = null;
    };
    const target = world.getComponent(job.state === 'assigned' ? job.sourceEntity : job.destEntity, Position);
    if (store === null || !target || villager.dead) return finish(); // a dead carrier's load stays with the body
    if (!pos.equals(target)) return stepTowards(pos, target);
    if (job.state === 'assigned') {
      const kg = store.withdraw(good, job.quantity);
      if (kg <= 0) return finish(); // somebody else took the last of it
      job.quantity = kg;
      job.pickedUp = kg;
      job.state = 'carrying';
      villager.inventory.push({ type: good, quantity: kg, weightKg: 1 });
      return;
    }
    villager.inventory = villager.inventory.filter((item) => item.type !== good);
    store.deposit(job.destEntity, good, job.pickedUp, job.assignedVillager!);
    finish();
  }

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

      if (job.household) {
        this.stepHousehold(world, job, villagerPos, villagerComp, hauling);
        continue;
      }

      if (villagerComp.dead) {
        // The dead do not walk: a carrier who died leaves its job. Before
        // pickup the job goes back to the queue; a load already on its back
        // stays with the body (the job is closed so it stops reserving yard
        // room).
        hauling.jobEntity = null;
        if (job.state === 'assigned') job.assignedVillager = null;
        else {
          job.state = 'delivered';
          this.completedThisTick += 1;
        }
        continue;
      }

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
            if (world.hasComponent(job.destEntity, Stockpile)) this.store?.received?.(job.typeId, job.pickedUp);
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

/** The good a villager carries on its way to unload, or null while it carries
 *  nothing (what the renderer draws on its back and the inspector lists). */
export function carriedItem(world: World, villager: Entity): string | null {
  const jobEntity = world.getComponent(villager, Hauling)?.jobEntity;
  if (jobEntity === null || jobEntity === undefined) return null;
  const job = world.getComponent(jobEntity, HaulJob);
  return job?.state === 'carrying' ? job.typeId : null;
}

/** The household trip `villager` is on (what it fetches, and whether it has it
 *  on its back yet), or null while it is on none. */
export function householdTrip(world: World, villager: Entity): { good: TripGood; carrying: boolean } | null {
  const jobEntity = world.getComponent(villager, Hauling)?.jobEntity;
  const job = jobEntity == null ? undefined : world.getComponent(jobEntity, HaulJob);
  if (!job?.household || job.state === 'delivered') return null;
  return { good: job.typeId as TripGood, carrying: job.state === 'carrying' };
}

/** Where a villager carrying a load takes it: 'stockpile', 'home' on a
 *  household trip, the building type of a site (e.g. 'woodenHouse'), or null
 *  while it carries nothing. */
export function haulDestination(world: World, villager: Entity): string | null {
  if (carriedItem(world, villager) === null) return null;
  const job = world.getComponent(world.getComponent(villager, Hauling)!.jobEntity!, HaulJob)!;
  if (job.household) return job.typeId === 'clothing' ? null : 'home'; // a coat goes on its back
  if (world.hasComponent(job.destEntity, Stockpile)) return 'stockpile';
  return world.getComponent(job.destEntity, Building)?.typeId ?? null;
}

/** Tuning for work loads (data/sim.json `workLoads`). */
export interface WorkLoadConfig {
  /** Game minutes of work per load a worker carries to the stockpile. */
  readonly ticksPerLoad: number;
  /** Workplace building type -> the good its workers carry out. */
  readonly products: Readonly<Record<string, string>>;
  /** What they carry out instead while they cannot make it (WorkerAtWork). */
  readonly meanwhile?: Readonly<Record<string, string>>;
  /** Share of the yard's unreserved work goods the town takes into houses and
   *  workshops each day. */
  readonly yardDailyUse: number;
}

const WORK_LOADS: WorkLoadConfig = simData.workLoads;

/** A worker standing at its job this tick, and the workplace it works. */
export interface WorkerAtWork {
  readonly entity: Entity;
  readonly workplace: Entity;
  /** The good a worker with no workplace building carries (a camp chore,
   *  jobs.ts CampChores); a building's own product comes first. */
  readonly good?: string;
  /** True while it cannot make its building's product and makes the
   *  `meanwhile` good of the config: a woodcutter with no tree to fell. */
  readonly meanwhile?: boolean;
}

/** True on the ticks `worker` finishes a load: every `ticksPerLoad` minutes,
 *  staggered by entity so a crew does not leave its job in lockstep. Pure in
 *  the tick, so a loaded town loads exactly when a continuous run does. */
export function isLoadDue(tick: number, worker: Entity, config: WorkLoadConfig = WORK_LOADS): boolean {
  return loadProgress(tick, worker, config) === 0;
}

/** How far `worker`'s current load is, 0..1: 0 on the tick a load is due,
 *  rising by 1/`ticksPerLoad` each tick until the next one. */
export function loadProgress(tick: number, worker: Entity, config: WorkLoadConfig = WORK_LOADS): number {
  return ((tick + worker * 37) % config.ticksPerLoad) / config.ticksPerLoad;
}

/** The whole load `worker` makes at its job: its workplace's good, as much as
 *  the worker can carry. Null when it makes none: a builder (its site makes no
 *  goods before it stands), a building with no product, or full hands. */
export function workLoadOf(
  world: World,
  { entity, workplace, good: choreGood, meanwhile = false }: WorkerAtWork,
  config: WorkLoadConfig = WORK_LOADS,
): { readonly type: string; readonly quantity: number } | null {
  const building = world.getComponent(workplace, Building);
  if (building?.wantsBuilder()) return null;
  const products = meanwhile ? config.meanwhile : config.products;
  const type = building ? products?.[building.typeId] : choreGood;
  if (type === undefined || !ITEM_TYPES.has(type)) return null;
  const villager = world.getComponent(entity, Villager);
  if (!villager || villager.dead) return null;
  const quantity = Math.floor((villager.weightLimitKg - villager.carriedWeightKg()) / itemType(type).weightKg);
  return quantity < 1 ? null : { type, quantity };
}

/** Kilograms already on their way into `stockpile` (undelivered haul jobs). */
function incomingKg(world: World, stockpile: Entity): number {
  let kg = 0;
  for (const [, job] of world.query(HaulJob)) {
    if (job.state === 'delivered' || job.destEntity !== stockpile) continue;
    kg += itemType(job.typeId).weightKg * job.quantity;
  }
  return kg;
}

/**
 * Work output made physical (BRIEF: chop/dig/build/carry, goods hauled to
 * stockpiles). Every `ticksPerLoad` minutes at work a worker picks up a load
 * of its workplace's good (as much as it can carry) and carries it to the town
 * stockpile itself through a `HaulJob` that `HaulSystem` walks. It goes back
 * to work when the load is in.
 *
 * The economy keeps its own books (economy.ts produces by workshop count);
 * these loads are what that production looks like on the ground, so they add
 * nothing to the economy's stocks. Logs are the exception: a load is a tree
 * felled (systems/logging.ts) and enters the books when it reaches the yard.
 */
/** The load jobs kept for reuse, in a save: [worker, job] and every kept job. */
export interface SavedLoadJobs {
  jobs: Array<[Entity, Entity]>;
  owned: Entity[];
}

export class WorkLoadSystem {
  constructor(private readonly config: WorkLoadConfig = WORK_LOADS) {
    for (const [building, good] of Object.entries(config.products)) {
      if (!ITEM_TYPES.has(good)) throw new Error(`workLoads: ${building} makes unknown good "${good}"`);
    }
  }

  /** Start a load for each due worker in `workers`. Returns the workers that
   *  set off with one. */
  tick(world: World, tick: number, workers: Iterable<WorkerAtWork>, stockpile: Entity): Entity[] {
    const started: Entity[] = [];
    for (const worker of workers) {
      if (!isLoadDue(tick, worker.entity, this.config)) continue;
      const load = workLoadOf(world, worker, this.config);
      if (load && this.setOff(world, worker, stockpile, load)) started.push(worker.entity);
    }
    return started;
  }

  /** Put `load` on `worker`'s back and send it to `stockpile`. False, with
   *  nothing changed, while it is hauling already, cannot carry the whole load
   *  or the yard has no room for it. */
  setOff(world: World, { entity, workplace }: WorkerAtWork, stockpile: Entity, { type, quantity }: { readonly type: string; readonly quantity: number }): boolean {
    const yard = world.getComponent(stockpile, Stockpile);
    const villager = world.getComponent(entity, Villager);
    const hauling = world.getComponent(entity, Hauling);
    if (!yard || !villager || villager.dead || !hauling || hauling.jobEntity !== null) return false;
    const weightKg = itemType(type).weightKg * quantity;
    if (villager.weightLimitKg - villager.carriedWeightKg() < weightKg) return false;
    if (yard.freeCapacityKg() - incomingKg(world, stockpile) < weightKg) return false; // no room: keep working

    const jobEntity = this.jobFor(world, entity);
    const job = world.getComponent(jobEntity, HaulJob)!;
    job.sourceEntity = workplace;
    job.destEntity = stockpile;
    job.typeId = type;
    job.quantity = quantity;
    job.state = 'carrying';
    job.pickedUp = quantity;
    job.assignedVillager = entity;
    hauling.jobEntity = jobEntity;
    villager.inventory.push({ type, quantity, weightKg });
    return true;
  }

  /** Each worker's one reusable load job: delivered jobs are reset for the
   *  next load instead of destroyed and created anew. Creating or destroying
   *  an entity invalidates every cached ECS query (and grows the id space for
   *  good), and workers finish loads all day long. */
  private readonly jobs = new Map<Entity, Entity>();
  private readonly owned = new Set<Entity>();

  getState(): SavedLoadJobs {
    return { jobs: [...this.jobs], owned: [...this.owned] };
  }

  setState(saved: SavedLoadJobs): void {
    this.jobs.clear();
    this.owned.clear();
    for (const [worker, job] of saved.jobs) this.jobs.set(worker, job);
    for (const job of saved.owned) this.owned.add(job);
  }

  /** `worker`'s delivered load job, or a new one when it has none. */
  private jobFor(world: World, worker: Entity): Entity {
    const cached = this.jobs.get(worker);
    if (cached !== undefined && world.getComponent(cached, HaulJob)?.state === 'delivered') return cached;
    const jobEntity = world.createEntity();
    world.addComponent(jobEntity, HaulJob);
    this.jobs.set(worker, jobEntity);
    this.owned.add(jobEntity);
    return jobEntity;
  }

  /** True for a load job this system keeps for reuse: a sweep of delivered
   *  jobs must leave it be. */
  ownsJob(jobEntity: Entity): boolean {
    return this.owned.has(jobEntity);
  }

  /** Drop the kept jobs of workers who died or are gone. Daily. */
  pruneJobs(world: World): void {
    for (const [worker, job] of this.jobs) {
      const v = world.getComponent(worker, Villager);
      if (v && !v.dead && world.isAlive(worker)) continue;
      if (world.getComponent(job, HaulJob)?.state !== 'delivered') continue; // still on its way
      world.destroyEntity(job);
      this.jobs.delete(worker);
      this.owned.delete(job);
    }
  }

  /**
   * Once a day the town takes `yardDailyUse` of the work goods lying in the
   * yard into its houses and workshops, so the yard shows a working stock that
   * rises with each delivery instead of filling for good. Goods reserved by
   * open haul jobs out of the yard (construction materials) are untouched.
   */
  useYardGoods(world: World, stockpile: Entity): void {
    const yard = world.getComponent(stockpile, Stockpile);
    if (!yard) return;
    const goods = new Set([...Object.values(this.config.products), ...Object.values(this.config.meanwhile ?? {})]);
    const reserved = new Map<string, number>();
    for (const [, job] of world.query(HaulJob)) {
      if (job.state === 'delivered' || job.sourceEntity !== stockpile) continue;
      reserved.set(job.typeId, (reserved.get(job.typeId) ?? 0) + job.remaining());
    }
    for (const [typeId, stack] of yard.stacks) {
      if (!goods.has(typeId)) continue;
      const free = stack.quantity - (reserved.get(typeId) ?? 0);
      if (free <= 0) continue;
      stack.quantity -= Math.ceil(free * this.config.yardDailyUse);
      if (stack.quantity <= 0) yard.stacks.delete(typeId);
    }
  }
}
