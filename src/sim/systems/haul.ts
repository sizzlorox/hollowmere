/** Loads on their way: workers' output, building materials, and what rots in store. */
import { TICKS_PER_DAY } from '../config.js';
import type { Entity } from '../ecs.js';
import { HaulJob } from '../haul.js';
import type { Job } from '../jobs.js';
import { loadClock, loadMinute, type WorkerAtWork } from '../work-loads.js';
import { interrupt, MindComponent } from '../mind.js';
import { remember } from '../remember.js';
import { loadWork } from './logging.js';
import { storeRoomsOf } from './stores.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext } from '../town-types.js';
import type { Town } from '../town.js';

/** Who finishes a load at each minute of `loadMinute`, in job order. A job
 *  round deals a new map; between rounds a villager can only lose its job. */
const byLoadMinute = remember((jobs: ReadonlyMap<Entity, Job>, turnOf: Town['turnOf']): ReadonlyMap<number, readonly Entity[]> => {
  const due = new Map<number, Entity[]>();
  for (const entity of jobs.keys()) {
    const minute = loadMinute(turnOf(entity));
    const others = due.get(minute);
    if (others) others.push(entity);
    else due.set(minute, [entity]);
  }
  return due;
});

/** Villagers standing at their job whose next work load is due this tick. */
function* workersDueLoad(town: Town, tick: number): Generator<WorkerAtWork> {
  for (const entity of byLoadMinute(town.jobs, town.turnOf).get(loadClock(tick)) ?? []) {
    const mind = town.world.getComponent(entity, MindComponent);
    if (!mind || !town.isAtWork(entity, mind)) continue;
    const work = loadWork(town, entity);
    if (work) yield work;
  }
}

registerTownSystem({
  name: 'storage',
  order: TICK_ORDER.storage,
  create: (town) => ({
    name: 'storage',
    onDay: (ctx: SimContext): void => {
      // The yard's pile is what is seen lying there; its goods rot in the books
      // (economy.ts), once a day too. A store's stacks are the goods themselves.
      const rooms = storeRoomsOf(town);
      town.storageSystem.tick(town.world, ctx.clock.season, TICKS_PER_DAY, (store, id, lost) => {
        if (store !== town.townStockpile) rooms.rotted(id, lost);
      });
    },
  }),
});

registerTownSystem({
  name: 'haul',
  order: TICK_ORDER.haul,
  create: (town) => ({
    name: 'haul',
    onTick: (ctx: SimContext): void => {
      // Workers due a load pick it up at their job and carry it to the
      // town stockpile (once construction has made one).
      if (town.townStockpile) {
        const loaded = town.workLoads.tick(town.world, ctx.clock.ticks, workersDueLoad(town, ctx.clock.ticks), town.townStockpile, town.turnOf);
        // Its 'work at job' step ended on arrival; re-plan so it walks
        // straight back to work once the load is in.
        for (const entity of loaded) {
          const mind = town.world.getComponent(entity, MindComponent);
          if (mind) interrupt(mind);
        }
        if (ctx.dayChanged) {
          town.workLoads.useYardGoods(town.world, town.townStockpile);
          town.workLoads.pruneJobs(town.world);
        }
      }
      town.haulSystem.tick(town.world);
      // Finished jobs are done: drop them once a day so every haul and
      // construction scan stays proportional to live work, not to the
      // whole history of the settlement. Workers' load jobs are kept for
      // their next load (WorkLoadSystem).
      if (ctx.dayChanged) {
        const delivered: Entity[] = [];
        for (const [job, comp] of town.world.query(HaulJob)) {
          if (comp.state === 'delivered' && !town.workLoads.ownsJob(job)) delivered.push(job);
        }
        for (const job of delivered) town.world.destroyEntity(job);
      }
    },
  }),
});
