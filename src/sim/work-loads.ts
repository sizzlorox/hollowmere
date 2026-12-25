/**
 * Work loads: what a villager at work makes and carries to the town's yard.
 * The walk there is a haul like any other (haul.ts).
 */
import { Building } from './building.js';
import type { Entity, World } from './ecs.js';
import { Hauling, HaulJob } from './haul.js';
import { ITEM_TYPES, itemType } from './items.js';
import { Stockpile } from './storage.js';
import { Villager } from './villager.js';
import simData from '../../data/sim.json';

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
  /** The ground its goods come out of (systems/gathering.ts): the most units
   *  it gives for a load now, and `take`, which a load leaving calls. Without
   *  one a load is all the worker can carry. */
  readonly source?: { readonly units: number; take(units: number): void };
}

/** True on the ticks the worker whose turn is `turn` (Town.turnOf) finishes a
 *  load: every `ticksPerLoad` minutes, staggered so a crew does not leave its
 *  job in lockstep. Pure in the tick, so a loaded town loads exactly when a
 *  continuous run does. */
export function isLoadDue(tick: number, turn: number, config: WorkLoadConfig = WORK_LOADS): boolean {
  return loadClock(tick, config) === loadMinute(turn, config);
}

/** The minute `tick` falls on in the round of loads, 0..`ticksPerLoad`-1. */
export function loadClock(tick: number, config: WorkLoadConfig = WORK_LOADS): number {
  return tick % config.ticksPerLoad;
}

/** The `loadClock` minute at which the worker of this turn finishes its loads. */
export function loadMinute(turn: number, config: WorkLoadConfig = WORK_LOADS): number {
  return (config.ticksPerLoad - ((turn * 37) % config.ticksPerLoad)) % config.ticksPerLoad;
}

/** How far the current load of the worker of this turn is, 0..1: 0 on the tick
 *  a load is due, rising by 1/`ticksPerLoad` each tick until the next one. */
export function loadProgress(tick: number, turn: number, config: WorkLoadConfig = WORK_LOADS): number {
  return ((tick + turn * 37) % config.ticksPerLoad) / config.ticksPerLoad;
}

/** The whole load `worker` makes at its job: its workplace's good, as much as
 *  the worker can carry and its `source` gives. Null when it makes none: a
 *  builder (its site makes no goods before it stands), a building with no
 *  product, an exhausted source, or full hands. */
export function workLoadOf(
  world: World,
  { entity, workplace, good: choreGood, meanwhile = false, source }: WorkerAtWork,
  config: WorkLoadConfig = WORK_LOADS,
): { readonly type: string; readonly quantity: number } | null {
  const building = world.getComponent(workplace, Building);
  if (building?.wantsBuilder()) return null;
  const products = meanwhile ? config.meanwhile : config.products;
  const type = building ? products?.[building.typeId] : choreGood;
  if (type === undefined || !ITEM_TYPES.has(type)) return null;
  const villager = world.getComponent(entity, Villager);
  if (!villager || villager.dead) return null;
  const canCarry = Math.floor((villager.weightLimitKg - villager.carriedWeightKg()) / itemType(type).weightKg);
  const quantity = Math.min(canCarry, source?.units ?? Infinity);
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
 * nothing to the economy's stocks. The exceptions come out of the land and
 * enter the books when they reach the yard: logs, each load a tree felled
 * (systems/logging.ts), and a hut's fish and wild food (systems/gathering.ts).
 */
/** The load jobs kept for reuse, in a save: [worker, job] and every kept job. */
export interface SavedLoadJobs {
  jobs: Array<[Entity, Entity]>;
  owned: Entity[];
}

export class WorkLoadSystem {
  /** @param hasRoom whether the town's books have room for `quantity` of
   *  `typeId` from `workplace` (booked-loads.ts). */
  constructor(
    private readonly config: WorkLoadConfig = WORK_LOADS,
    private readonly hasRoom: (typeId: string, quantity: number, workplace: Entity) => boolean = () => true,
  ) {
    for (const [building, good] of Object.entries(config.products)) {
      if (!ITEM_TYPES.has(good)) throw new Error(`workLoads: ${building} makes unknown good "${good}"`);
    }
  }

  /** Start a load for each due worker in `workers`. Returns the workers that
   *  set off with one. */
  tick(world: World, tick: number, workers: Iterable<WorkerAtWork>, stockpile: Entity, turnOf: (worker: Entity) => number): Entity[] {
    const started: Entity[] = [];
    for (const worker of workers) {
      if (!isLoadDue(tick, turnOf(worker.entity), this.config)) continue;
      const load = workLoadOf(world, worker, this.config);
      if (!load || !this.setOff(world, worker, stockpile, load)) continue;
      worker.source?.take(load.quantity);
      started.push(worker.entity);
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
    // No room: keep working.
    if (yard.freeCapacityKg() - incomingKg(world, stockpile) < weightKg || !this.hasRoom(type, quantity, workplace)) return false;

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
