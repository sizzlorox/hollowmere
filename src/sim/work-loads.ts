/**
 * Work loads: what a villager at work makes and carries to the town's yard.
 * The walk there is a haul like any other (haul.ts).
 */
import { Building } from './building.js';
import { CROPS } from './crops.js';
import type { Entity, World } from './ecs.js';
import { canCarry, Hauling, HaulJob, sendOffLoaded } from './haul.js';
import { ITEM_TYPES, itemType } from './items.js';
import { Stockpile } from './storage.js';
import { Villager } from './villager.js';
import simData from '../../data/tuning.js';

/** Tuning for work loads (data/tuning.ts `workLoads`). */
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
  /** The good it carries when that is not its building's product: a camp chore
   *  (jobs.ts CampChores) has no building, and a field gives its crop. */
  readonly good?: string;
  /** True while it cannot make its building's product and makes the
   *  `meanwhile` good of the config: a woodcutter with no tree to fell. */
  readonly meanwhile?: boolean;
  /** The ground its goods come out of (systems/gathering.ts): the most units
   *  it gives for a load now, and `take`, which a load leaving calls. Without
   *  one a load is all the worker can carry. */
  readonly source?: { readonly units: number; take(units: number): void };
}

/** The minute `tick` falls on in the round of loads, 0..`ticksPerLoad`-1. */
export function loadClock(tick: number, config: WorkLoadConfig = WORK_LOADS): number {
  return tick % config.ticksPerLoad;
}

/** The `loadClock` minute at which the worker of this turn (Town.turnOf)
 *  finishes its loads: every `ticksPerLoad` minutes, staggered so a crew does
 *  not leave its job in lockstep. Pure in the tick, so a loaded town loads
 *  exactly when a continuous run does. */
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
  { entity, workplace, good: ownGood, meanwhile = false, source }: WorkerAtWork,
  config: WorkLoadConfig = WORK_LOADS,
): { readonly type: string; readonly quantity: number } | null {
  const building = world.getComponent(workplace, Building);
  if (building?.wantsBuilder()) return null;
  const products = meanwhile ? config.meanwhile : config.products;
  const type = ownGood ?? (building && products?.[building.typeId]);
  if (type === undefined || !ITEM_TYPES.has(type)) return null;
  const villager = world.getComponent(entity, Villager);
  if (!villager || villager.dead) return null;
  const quantity = Math.min(canCarry(villager, type), source?.units ?? Infinity);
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

/** The load jobs kept for reuse, in a save: [worker, job] and every kept job. */
export interface SavedLoadJobs {
  jobs: Array<[Entity, Entity]>;
  owned: Entity[];
}

/**
 * Work output made physical (BRIEF: chop/dig/build/carry, goods hauled to
 * stockpiles). Every `ticksPerLoad` minutes at work a worker picks up a load
 * of its workplace's good (as much as it can carry and there is room for) and
 * carries it to the town stockpile itself through a `HaulJob` that
 * `HaulSystem` walks. It goes back to work when the load is in.
 *
 * The economy keeps its own books (economy.ts produces by the crews at work);
 * these loads are what that production looks like on the ground, so they add
 * nothing to the economy's stocks. The exceptions come out of the land and
 * enter the books when they reach the yard: logs, each load a tree felled
 * (systems/logging.ts), and a hut's fish and wild food (systems/gathering.ts).
 */
export class WorkLoadSystem {
  /** @param bookRoom how many units of `typeId` from `workplace` the town's
   *  books have room for (booked-loads.ts). */
  constructor(
    private readonly config: WorkLoadConfig = WORK_LOADS,
    private readonly bookRoom: (typeId: string, workplace: Entity) => number = () => Infinity,
  ) {
    for (const [building, good] of Object.entries(config.products)) {
      if (!ITEM_TYPES.has(good)) throw new Error(`workLoads: ${building} makes unknown good "${good}"`);
    }
  }

  /** How many units of `typeId` from `workplace` there is room for: on the
   *  ground of `stockpile` (null before the town has one), beside what is on
   *  its way there, and in the town's books. */
  roomFor(world: World, stockpile: Entity | null, typeId: string, workplace: Entity): number {
    const yard = stockpile === null ? undefined : world.getComponent(stockpile, Stockpile);
    const onGround = yard
      ? Math.floor((yard.freeCapacityKg() - incomingKg(world, stockpile!)) / itemType(typeId).weightKg)
      : Infinity;
    return Math.min(onGround, this.bookRoom(typeId, workplace));
  }

  /** Start a load for each of `workers`, those due one now. Returns the
   *  workers that set off with one. */
  tick(world: World, workers: Iterable<WorkerAtWork>, stockpile: Entity): Entity[] {
    const started: Entity[] = [];
    for (const worker of workers) {
      const load = workLoadOf(world, worker, this.config);
      const taken = load && this.setOff(world, worker, stockpile, load);
      if (!taken) continue;
      worker.source?.take(taken);
      started.push(worker.entity);
    }
    return started;
  }

  /** Put `load`, or as much of it as `worker` can carry and there is room for,
   *  but no less than `atLeast`, on its back and send it to `stockpile`.
   *  Returns how much it took: 0, with nothing changed and the worker still at
   *  work, while it is hauling already or can take too little. */
  setOff(
    world: World,
    { entity, workplace }: WorkerAtWork,
    stockpile: Entity,
    { type, quantity: made }: { readonly type: string; readonly quantity: number },
    atLeast = 1,
  ): number {
    const villager = world.getComponent(entity, Villager);
    const hauling = world.getComponent(entity, Hauling);
    if (
      !world.hasComponent(stockpile, Stockpile) ||
      !villager ||
      villager.dead ||
      !hauling ||
      hauling.jobEntity !== null
    )
      return 0;
    const quantity = Math.min(made, canCarry(villager, type), this.roomFor(world, stockpile, type, workplace));
    if (quantity < atLeast) return 0;
    const trip = { kind: 'goods', sourceEntity: workplace, destEntity: stockpile, typeId: type, quantity } as const;
    const jobEntity = sendOffLoaded(world, entity, trip, this.spentJobOf(world, entity));
    this.jobs.set(entity, jobEntity);
    this.owned.add(jobEntity);
    return quantity;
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

  /** `worker`'s delivered load job, if it has one. */
  private spentJobOf(world: World, worker: Entity): Entity | undefined {
    const kept = this.jobs.get(worker);
    return kept !== undefined && world.getComponent(kept, HaulJob)?.state === 'delivered' ? kept : undefined;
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
    const { products, meanwhile = {} } = this.config;
    const goods = new Set([...Object.values(products), ...Object.values(meanwhile), ...CROPS]);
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
