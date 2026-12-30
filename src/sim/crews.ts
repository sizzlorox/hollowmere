/**
 * Who is making things now: the workshops' crews as the economy counts them.
 *
 * BRIEF: every good is made by people's labour. A workshop runs only while
 * someone who holds a job there is at it, so an empty mill grinds nothing, and
 * a miller asleep, on a break or carrying flour to the yard grinds none either.
 * A ripe field is cut the same way.
 */
import { Building, isStanding } from './building.js';
import type { Entity, World } from './ecs.js';
import type { Job } from './jobs.js';
import { MindComponent } from './mind.js';
import { remember } from './remember.js';
import { fendsForItself } from './rounds.js';
import { dayPart } from './scorer.js';
import type { Town } from './town.js';
import { Villager } from './villager.js';
import simData from '../../data/tuning.js';

/** The kinds of building whose goods come by the hour worked there: those a
 *  recipe is made in, and the fields, whose crop is cut. */
const WORKSHOPS: ReadonlySet<string> = new Set([...simData.economy.recipes.map((r) => r.building), 'field']);

/** Someone with a job at a workshop, builders and menders aside. */
interface Holder {
  readonly entity: Entity;
  readonly villager: Villager;
  readonly workplace: Entity;
  readonly building: Building;
  /** Null for whoever was born in the town: it has none (rounds.ts), and
   *  keeps the hours of daylight instead. */
  readonly mind: MindComponent | null;
}

/** Who holds a job at each kind of workshop, every kind listed. A job round
 *  deals a new map; between rounds a villager can only lose its job. */
const holders = remember((jobs: ReadonlyMap<Entity, Job>, world: World): ReadonlyMap<string, readonly Holder[]> => {
  const byType = new Map<string, Holder[]>([...WORKSHOPS].map((typeId) => [typeId, []]));
  for (const [entity, { workplace, skill }] of jobs) {
    const building = world.getComponent(workplace, Building);
    const villager = world.getComponent(entity, Villager);
    const crew = building && byType.get(building.typeId);
    // By the job's skill, not the building's state: a load works this list out
    // anew mid-hour, when the site may be finished.
    if (crew === undefined || villager === undefined || skill === 'building') continue;
    const mind = fendsForItself(world, entity) ? (world.getComponent(entity, MindComponent) ?? null) : null;
    crew.push({ entity, villager, workplace, building: building!, mind });
  }
  return byType;
});

/** Whether `holder` works its job this minute. */
function worksNow(town: Town, { entity, villager, building, mind }: Holder): boolean {
  const there =
    mind !== null
      ? town.isAtWork(entity, mind)
      : town.jobs.has(entity) && dayPart(town.clock.dayOfYear, town.clock.timeOfDay) === 'work';
  return there && !villager.dead && isStanding(building.state) && !building.wantsBuilder();
}

/** Whether `entity` is at work now in a workshop. */
export function isInCrew(town: Town, entity: Entity): boolean {
  const job = town.jobs.get(entity);
  const typeId = job && town.world.getComponent(job.workplace, Building)?.typeId;
  const crew = typeId === undefined ? undefined : holders(town.jobs, town.world).get(typeId);
  return crew?.some((holder) => holder.entity === entity && worksNow(town, holder)) ?? false;
}

/** How many people are at work now in the town's workshops of kind `typeId`. */
export function crewIn(town: Town, typeId: string): number {
  const crew = holders(town.jobs, town.world).get(typeId);
  if (crew === undefined) return 0;
  let there = 0;
  for (let i = 0; i < crew.length; i++) if (worksNow(town, crew[i])) there++;
  return there;
}

/** How many people are at work now in workshop `workplace`. */
export function crewOf(town: Town, workplace: Entity): number {
  const typeId = town.world.getComponent(workplace, Building)?.typeId;
  const crew = typeId === undefined ? undefined : holders(town.jobs, town.world).get(typeId);
  if (crew === undefined) return 0;
  let there = 0;
  for (let i = 0; i < crew.length; i++) if (crew[i].workplace === workplace && worksNow(town, crew[i])) there++;
  return there;
}
