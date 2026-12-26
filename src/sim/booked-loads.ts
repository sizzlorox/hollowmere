/**
 * The loads on people's backs that will come into the town's books: goods on
 * their way from the yard into a store, and work loads won from the land
 * (SimSystem.booked). A load keeps its room in the stores until it is put
 * down, so whatever comes in meanwhile cannot crowd it out.
 */
import { World } from './ecs.js';
import type { Entity } from './ecs.js';
import { HaulJob } from './haul.js';
import { unitKg } from './storage.js';
import type { Town } from './town.js';
import { WorkLoadSystem } from './work-loads.js';

const haulJobs = World.standing(HaulJob);

/** How much of a work load of `quantity` `typeId` from `workplace` enters the
 *  books at the yard; undefined for one that only shows the work done. */
export const bookedUnits = (town: Town, typeId: string, quantity: number, workplace: Entity): number | undefined =>
  town.systems.ask('booked', typeId, quantity, workplace);

/** How much of what `job` carries the books will take in. */
function unitsComing(town: Town, { kind, destEntity, typeId, pickedUp, sourceEntity }: HaulJob): number {
  if (kind === 'store') return pickedUp;
  if (kind !== 'goods' || destEntity !== town.townStockpile) return 0;
  return bookedUnits(town, typeId, pickedUp, sourceEntity) ?? 0;
}

/** Kilograms on people's backs that the books will take in. */
export function bookedKgOnTheWay(town: Town): number {
  let kg = 0;
  for (const [, job] of haulJobs(town.world)) {
    if (job.state === 'carrying') kg += unitsComing(town, job) * unitKg(job.typeId);
  }
  return kg;
}

/** The work loads of `town`: nobody picks up more than the books have room for. */
export const townWorkLoads = (town: Town): WorkLoadSystem =>
  new WorkLoadSystem(undefined, (typeId, workplace) => {
    const kgEach = (bookedUnits(town, typeId, 1, workplace) ?? 0) * unitKg(typeId);
    return kgEach > 0 ? Math.floor(town.economy.freeKg() / kgEach) : Infinity;
  });
