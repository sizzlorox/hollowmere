/**
 * Logging (BRIEF Ecology: "logging thins the forest"; every log exists in the
 * world and is hauled). Whoever works for logs, at a woodcutter's or
 * forester's hut or on a camp chore, is given the mature tree nearest on foot
 * to that hut, or to the camp's yard. It walks to the tree, chops it down and
 * carries its logs to the yard, where they enter the town's books (town-store.ts
 * `received`). No tree in reach, no logs.
 *
 * The job stays the hut's (jobs.ts); only the tile the worker stands on moves
 * from the hut to the tree. The hourly job round deals fresh hut tiles, so
 * this runs right after it. New trees are sought on the hour or the minute one
 * is lost, by the clock alone: a loaded town seeks when the saved one would.
 */
import simData from '../../../data/tuning.js';
import type { SimLogging } from '../../../data/sim.d.js';
import { Building } from '../building.js';
import { builtTiles } from '../built-tiles.js';
import { MATURE_STAGE, nearestTree, type Forest } from '../ecology-trees.js';
import type { Entity } from '../ecs.js';
import { cropOn } from '../field-plots.js';
import type { WorkerAtWork } from '../work-loads.js';
import type { Job } from '../jobs.js';
import { interrupt, MindComponent } from '../mind.js';
import { Position, tileKey } from '../position.js';
import { fendsForItself } from '../rounds.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import type { SavedPart, SimContext, SimSystem, Staffing } from '../town-types.js';
import type { Town } from '../town.js';
import { Villager } from '../villager.js';
import type { World as GameWorld } from '../worldgen.js';
import { gatheringOf } from './gathering.js';

type Pt = [number, number];

const NAME = 'logging';
const { treeReach, ticksPerTree, logsPerTree, stockCap, staffBelow }: SimLogging = simData.logging;
const LOG = 'log';
const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
const TICKS_PER_HOUR = 60;

/** One tree being felled. */
interface Felling {
  /** Where the workplace (the hut, or the yard for a camp chore) stands: its
   *  name in a save, which may renumber entities. Trees are sought from here. */
  readonly site: Pt;
  /** The worker's own tile at the workplace, to go back to. */
  anchor: Pt;
  readonly tree: Pt;
  /** Where the logger stands to chop. */
  readonly stand: Pt;
  /** Minutes of chopping done. */
  chopped: number;
}

interface SavedLogging {
  readonly felled: number;
  /** One per tree being felled, its worker by genealogy id. */
  readonly crews: ReadonlyArray<Felling & { readonly worker: number }>;
}

const same = (a: Readonly<Pt>, b: Readonly<Pt>): boolean => a[0] === b[0] && a[1] === b[1];

export class Logging implements SimSystem {
  readonly name = NAME;
  /** Trees this town has felled. */
  felled = 0;
  private readonly fellings = new Map<Entity, Felling>();
  /** Everyone whose job makes logs, from the last job round. */
  private loggers: Entity[] = [];
  private seenJobs: ReadonlyMap<Entity, Job> | null = null;

  constructor(
    private readonly town: Town,
    private readonly map: GameWorld,
    private readonly forest: Forest,
  ) {}

  /** The tree `entity` is on its way to or chopping, or null. */
  treeOf(entity: Entity): Readonly<Pt> | null {
    return this.fellings.get(entity)?.tree ?? null;
  }

  /** How far through its tree `entity` is (0..1), or null when it has none. */
  progress(entity: Entity): number | null {
    const felling = this.fellings.get(entity);
    return felling ? Math.min(1, felling.chopped / ticksPerTree) : null;
  }

  onTick(ctx: SimContext): void {
    if (this.town.jobs !== this.seenJobs) this.takeUpJobs();
    const onTheHour = ctx.tick % TICKS_PER_HOUR === 0;
    for (const entity of this.loggers) {
      const felling = this.fellings.get(entity);
      const fallen = felling !== undefined && (!this.stands(felling.tree) || this.chop(entity, felling));
      if (fallen) this.leaveTree(entity, felling);
      if (fallen || (onTheHour && felling === undefined)) this.seekTree(entity);
    }
  }

  /** The huts that must have a logger now: all of them while the store runs low
   *  on logs. The fields would otherwise take every worker and leave the town
   *  without wood. */
  staffing(): Staffing {
    const { economy, world } = this.town;
    const huts =
      economy.getStock(LOG) >= staffBelow ? [] : world.query(Building).filter(([, b]) => PRODUCTS[b.typeId] === LOG);
    return { urgency: STAFF_FIRST.logs, first: huts.map(([entity]) => entity) };
  }

  /** Each load of logs is a tree felled. */
  booked(typeId: string, quantity: number): number | undefined {
    return typeId === LOG ? quantity : undefined;
  }

  /** A new job round: everyone still at the same workplace goes on with its
   *  tree, and a tree whose logger was given other work passes to whoever
   *  took the place. */
  private takeUpJobs(): void {
    const { jobs, world } = this.town;
    this.seenJobs = jobs;
    // Whoever was born in the town keeps a round, which goes to no tree.
    this.loggers = [...jobs]
      .filter(([entity, job]) => makesLogs(this.town, job) && fendsForItself(world, entity))
      .map(([entity]) => entity);
    const before = new Map(this.fellings);
    this.fellings.clear();
    const without: Entity[] = [];
    for (const entity of this.loggers) {
      const felling = before.get(entity);
      if (felling && same(felling.site, this.siteOf(entity))) {
        before.delete(entity);
        this.goTo(entity, felling);
      } else without.push(entity);
    }
    for (const entity of without) {
      const site = this.siteOf(entity);
      for (const [previous, felling] of before) {
        if (!same(felling.site, site)) continue;
        before.delete(previous);
        this.goTo(entity, felling);
        break;
      }
    }
  }

  private siteOf(entity: Entity): Pt {
    const pos = this.town.world.getComponent(this.town.jobs.get(entity)!.workplace, Position)!;
    return [pos.x, pos.y];
  }

  private stands([x, y]: Readonly<Pt>): boolean {
    return this.forest.treeStages()[y * this.map.width + x] >= MATURE_STAGE;
  }

  /** Move `entity`'s work to the stand of `felling`. */
  private goTo(entity: Entity, felling: Felling): void {
    const job = this.town.jobs.get(entity)!;
    // Dealt afresh by the job round, the tile is the worker's place at the hut.
    if (!same(job.tile, felling.stand)) felling.anchor = [job.tile[0], job.tile[1]];
    this.fellings.set(entity, felling);
    this.moveWork(entity, felling.stand);
  }

  private moveWork(entity: Entity, tile: Pt): void {
    const job = this.town.jobs.get(entity)!;
    if (!same(job.tile, tile)) this.town.jobs.set(entity, { ...job, tile: [tile[0], tile[1]] });
  }

  private leaveTree(entity: Entity, felling: Felling): void {
    this.fellings.delete(entity);
    this.moveWork(entity, felling.anchor);
    this.replan(entity);
  }

  /** The 'work at job' step ended when it got there: plan again, or it stands
   *  where its work was. */
  private replan(entity: Entity): void {
    const mind = this.town.world.getComponent(entity, MindComponent);
    if (mind?.currentGoalId === 'work') interrupt(mind);
  }

  /** One minute's work on the tree. True once it is down and its logs are on
   *  the logger's back; while the yard has no room for them the tree stays. */
  private chop(entity: Entity, felling: Felling): boolean {
    const { town, forest } = this;
    const mind = town.world.getComponent(entity, MindComponent);
    if (!mind || !town.isAtWork(entity, mind) || town.world.getComponent(entity, Villager)?.dead) return false;
    felling.chopped = Math.min(ticksPerTree, felling.chopped + 1);
    if (felling.chopped < ticksPerTree || town.townStockpile === null) return false;
    const { workplace } = town.jobs.get(entity)!;
    if (
      town.workLoads.setOff(
        town.world,
        { entity, workplace },
        town.townStockpile,
        { type: LOG, quantity: logsPerTree },
        logsPerTree,
      ) === 0
    )
      return false;
    forest.fellTree(felling.tree[0], felling.tree[1]);
    this.felled += 1;
    return true;
  }

  /** Give `entity` the nearest tree nobody else is at, while the town wants
   *  logs. Without one a woodcutter stays at its hut, where there is wood to
   *  split; a camp chopper has nothing to do. */
  private seekTree(entity: Entity): void {
    const { town, map } = this;
    const { tile, workplace } = town.jobs.get(entity)!;
    const site = this.siteOf(entity);
    const found =
      town.economy.getStock(LOG) >= stockCap ||
      town.workLoads.roomFor(town.world, town.townStockpile, LOG, workplace) < logsPerTree
        ? null
        : nearestTree({ stages: this.forest.treeStages(), width: map.width, height: map.height }, site, treeReach, {
            walkable: (x, y) => town.moveGrid!.cost(x, y).walkable,
            free: this.freeGround(),
          });
    if (found) {
      this.goTo(entity, { site, anchor: [tile[0], tile[1]], ...found, chopped: 0 });
      this.replan(entity);
    } else if (!town.world.hasComponent(workplace, Building)) this.standDown(entity);
  }

  private standDown(entity: Entity): void {
    this.town.jobs.delete(entity);
    this.loggers = this.loggers.filter((e) => e !== entity);
    this.town.world.getComponent(entity, Villager)!.workplace = null;
    this.replan(entity);
  }

  /** Tiles with no building on them and no other logger's tree or stand. */
  private freeGround(): (x: number, y: number) => boolean {
    const taken = new Set(builtTiles(this.town.world));
    for (const { tree, stand } of this.fellings.values()) taken.add(tileKey(...tree)).add(tileKey(...stand));
    return (x, y) => !taken.has(tileKey(x, y));
  }

  readonly saved: SavedPart = {
    key: NAME,
    take: (): SavedLogging => ({
      felled: this.felled,
      crews: [...this.fellings].flatMap(([entity, f]) => {
        const worker = this.town.entityToGenealogy.get(entity);
        return worker === undefined
          ? []
          : [
              {
                worker,
                site: [...f.site],
                anchor: [...f.anchor],
                tree: [...f.tree],
                stand: [...f.stand],
                chopped: f.chopped,
              },
            ];
      }),
    }),
    read: (saved) => {
      const { felled, crews } = saved === undefined ? { felled: 0, crews: [] } : this.check(saved);
      return () => {
        this.felled = felled;
        this.seenJobs = null;
        this.loggers = [];
        this.fellings.clear();
        for (const { worker, ...felling } of crews) {
          const entity = this.town.genealogyToEntity.get(worker);
          if (entity !== undefined) this.fellings.set(entity, felling);
        }
      };
    },
  };

  /** A checked copy of a save's part. */
  private check(saved: unknown): SavedLogging {
    const fail = (what: string): never => {
      throw new RangeError(`settlement.setState: logging ${what}`);
    };
    const count = (v: unknown, what: string): number =>
      Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(`${what} must be a whole number of 0 or more`);
    const tile = (v: unknown, what: string): Pt => {
      const [x, y] = Array.isArray(v) && v.length === 2 ? (v as unknown[]) : fail(`${what} must be a tile`);
      if (count(x, what) >= this.map.width || count(y, what) >= this.map.height) fail(`${what} is off the map`);
      return [x as number, y as number];
    };
    const { felled, crews } = (saved ?? fail('must be an object')) as Record<string, unknown>;
    if (!Array.isArray(crews)) return fail('crews must be a list');
    return {
      felled: count(felled, 'felled'),
      crews: Array.from(crews as unknown[], (raw) => {
        const crew = (raw ?? fail('crew must be an object')) as Record<string, unknown>;
        return {
          worker: count(crew.worker, 'worker'),
          site: tile(crew.site, 'site'),
          anchor: tile(crew.anchor, 'anchor'),
          tree: tile(crew.tree, 'tree'),
          stand: tile(crew.stand, 'stand'),
          chopped: count(crew.chopped, 'chopped'),
        };
      }),
    };
  }
}

registerTownSystem({
  name: NAME,
  order: TICK_ORDER.jobs + 10,
  create: (town) => (town.forest === null || town.map === null ? null : new Logging(town, town.map, town.forest)),
});

/** The logging of a running town; undefined in one without a forest. */
export function loggingOf(town: Town): Logging | undefined {
  return town.systems.find(Logging);
}

/** The work `entity` does at its job by the load (work-loads.ts WorkLoadSystem), or
 *  null when its loads come some other way: a logger's logs are the tree it
 *  fells. While a woodcutter has no tree it splits the logs in store, if any.
 *  Whoever built or mended a log hut has no loads there either: the hut may be
 *  done before the next job round gives it other work. */
export function loadWork(town: Town, entity: Entity): WorkerAtWork | null {
  const job = town.jobs.get(entity)!;
  const { workplace, good } = job;
  const gathering = gatheringOf(town)?.workOf(entity);
  if (gathering !== undefined) return gathering;
  if (town.world.getComponent(workplace, Building)?.typeId === 'field')
    return { entity, workplace, good: cropOn(town, workplace) ?? undefined };
  if (town.forest === null || !worksForLogs(town, job)) return { entity, workplace, good };
  if (!makesLogs(town, job)) return null;
  const splits = loggingOf(town)!.treeOf(entity) === null && town.economy.getStock(LOG) > 0;
  return splits && good === undefined ? { entity, workplace, meanwhile: true } : null;
}

/** Whether a job is felling trees: a hut whose product is logs, unless it
 *  still wants a builder, or a camp chore for logs. Told by the job as dealt,
 *  not by the hut as it now stands, so it holds until the next job round. */
function makesLogs(town: Town, job: Job): boolean {
  return worksForLogs(town, job) && (job.good !== undefined || job.skill !== 'building');
}

/** Whether a job is at a hut whose product is logs, its builders included, or
 *  a camp chore for logs. */
function worksForLogs(town: Town, job: Job): boolean {
  if (job.good !== undefined) return job.good === LOG;
  const building = town.world.getComponent(job.workplace, Building);
  return building !== undefined && PRODUCTS[building.typeId] === LOG;
}
