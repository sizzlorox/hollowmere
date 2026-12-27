/**
 * Who is making things now: the workshops' crews as the economy counts them.
 *
 * BRIEF: every good is made by people's labour. A workshop runs only while
 * someone who holds a job there is at it, so an empty mill grinds nothing, and
 * a miller asleep, on a break or carrying flour to the yard grinds none either.
 */
import { Building, isStanding } from './building.js';
import type { Entity, World } from './ecs.js';
import type { Job } from './jobs.js';
import { MindComponent } from './mind.js';
import { Position } from './position.js';
import { remember } from './remember.js';
import { dayPart } from './scorer.js';
import type { Town } from './town.js';
import { Villager } from './villager.js';
import simData from '../../data/sim.json';

/** The kinds of building a recipe is made in. */
const WORKSHOPS: ReadonlySet<string> = new Set(simData.economy.recipes.map((r) => r.building));

/** Someone with a job at a workshop, builders and menders aside. */
interface Holder {
  readonly entity: Entity;
  readonly villager: Villager;
  readonly workplace: Entity;
  readonly building: Building;
  /** Null for whoever was born in the town: it has no body to walk there
   *  (LifecycleSystem.births), and keeps the hours of daylight instead. */
  readonly mind: MindComponent | null;
}

/** Who holds a job at each kind of workshop, every kind listed. A job round
 *  deals a new map; between rounds a villager can only lose its job. */
const holders = remember((jobs: ReadonlyMap<Entity, Job>, world: World): ReadonlyArray<readonly [typeId: string, crew: readonly Holder[]]> => {
  const byType = new Map<string, Holder[]>([...WORKSHOPS].map((typeId) => [typeId, []]));
  for (const [entity, { workplace, skill }] of jobs) {
    const building = world.getComponent(workplace, Building);
    const villager = world.getComponent(entity, Villager);
    const crew = building && byType.get(building.typeId);
    // By the job's skill, not the building's state: a load works this list out
    // anew mid-hour, when the site may be finished.
    if (crew === undefined || villager === undefined || skill === 'building') continue;
    const mind = world.hasComponent(entity, Position) ? (world.getComponent(entity, MindComponent) ?? null) : null;
    crew.push({ entity, villager, workplace, building: building!, mind });
  }
  return [...byType];
});

/** Whether `holder` works its job this minute. */
function worksNow(town: Town, { entity, villager, building, mind }: Holder): boolean {
  const there =
    mind !== null ? town.isAtWork(entity, mind) : town.jobs.has(entity) && dayPart(town.clock.dayOfYear, town.clock.timeOfDay) === 'work';
  return there && !villager.dead && isStanding(building.state) && !building.wantsBuilder();
}

/** Bring `crews` up to date: how many people are at work now in each kind of
 *  workshop. Called every game minute, so it writes only what has changed. */
export function countCrews(town: Town, crews: Map<string, number>): void {
  for (const [typeId, crew] of holders(town.jobs, town.world)) {
    let there = 0;
    for (const holder of crew) if (worksNow(town, holder)) there++;
    if (crews.get(typeId) !== there) crews.set(typeId, there);
  }
}

/** How many people are at work now in workshop `workplace`. */
export function crewOf(town: Town, workplace: Entity): number {
  const everyone = holders(town.jobs, town.world).flatMap(([, crew]) => crew);
  return everyone.filter((holder) => holder.workplace === workplace && worksNow(town, holder)).length;
}
