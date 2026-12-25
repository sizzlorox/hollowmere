/**
 * The loads on people's backs that belong in the town's books: goods taken out
 * of them for a home or a store, and work loads won from the land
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

/** Kilograms on people's backs that the books will take in, or take back. */
export function bookedKgOnTheWay(town: Town): number {
  let kg = 0;
  for (const [, job] of haulJobs(town.world)) {
    if (job.state !== 'carrying') continue;
    const units = job.household ? job.pickedUp : job.destEntity === town.townStockpile ? bookedUnits(town, job.typeId, job.pickedUp, job.sourceEntity) : 0;
    if (units) kg += units * unitKg(job.typeId);
  }
  return kg;
}

/** The work loads of `town`: nobody picks up one the books have no room for. */
export const townWorkLoads = (town: Town): WorkLoadSystem =>
  new WorkLoadSystem(undefined, (typeId, quantity, workplace) => town.economy.hasRoomFor((bookedUnits(town, typeId, quantity, workplace) ?? 0) * unitKg(typeId)));
