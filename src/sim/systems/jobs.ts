/** The labour market: who works where, settled once a game hour. */
import simData from '../../../data/sim.json';
import { TICKS_PER_DAY } from '../config.js';
import { fieldSown } from '../economy.js';
import type { Entity } from '../ecs.js';
import { buildingFrozen } from '../construction.js';
import { assignHomeTiles, assignJobs, LONELY_BELOW, type CampChores } from '../jobs.js';
import { interrupt, MindComponent } from '../mind.js';
import { NeedsComponent, Villager } from '../villager.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext } from '../town-types.js';
import { standingKey, type Town } from '../town.js';
import { gatheringOf } from './gathering.js';
import { hutsShortOfLogs } from './logging.js';
import { stoneworkOf } from './stonework.js';

/**
 * The field plots in their farming year, which each take a farmer first
 * (jobs.ts assignJobs): a crop in the ground, or a crop chosen in spring
 * or summer (readied for the spring sowing). A field cut for the year or
 * resting fallow needs no hands. Field i lies on the i-th field plot
 * (getFields).
 */
export function tendedFieldPlots(town: Town): Set<Entity> {
  const plots = town.getBuildingSites().filter((b) => b.typeId === 'field');
  const farmingYear = town.clock.season <= 1;
  const tended = new Set<Entity>();
  town.economy.getFields().forEach((f, i) => {
    if (plots[i] && f.crop !== null && (fieldSown(f) || farmingYear)) tended.add(plots[i].entity);
  });
  return tended;
}

/**
 * Villagers too lonely to count on for work (jobs.ts LONELY_BELOW), judged
 * by their social need as it stood at the start of the hour. A town loaded
 * mid-hour assigns jobs then and there; the need moves every minute, so
 * reading it raw would pick other builders than the run it was saved from.
 */
export function lonelyVillagers(town: Town, ticks: number, beforeNeeds: boolean): Set<Entity> {
  // The hour's start is just after its first needs update. Assigning before
  // this minute's update (a loaded or thawed town, needs system), the need
  // has moved a minute less than the clock: on the hour, a minute short.
  const minutes = (ticks % 60) - (beforeNeeds ? 1 : 0);
  const drift = (simData.needs.decayPerDay.social / TICKS_PER_DAY) * minutes;
  const lonely = new Set<Entity>();
  for (const [entity, villager, needs] of town.world.query(Villager, NeedsComponent)) {
    if (villager.dead) continue;
    const atHourStart = needs.social + (hasCompany(town, villager) ? -drift : drift);
    if (atHourStart < LONELY_BELOW) lonely.add(entity);
  }
  return lonely;
}

/** Evening and night, when families are home together. */
export function isFamilyTime(town: Town): boolean {
  return town.clock.timeOfDay >= 1080 || town.clock.timeOfDay < 360;
}

/** Whether `villager` has company now: housemates, home for the evening and
 *  night. Constant within an hour, bar a move, a birth or a death. */
export function hasCompany(town: Town, villager: Villager): boolean {
  return isFamilyTime(town) && villager.home !== null && (town.homeOccupancy[villager.home] ?? 0) > 1;
}

/** Reassign every working-age villager's job once per game hour. */
export function refreshJobs(town: Town, ticks: number, beforeNeeds = false): void {
  const hour = Math.floor(ticks / 60);
  if (hour === town.jobsHour) return;
  town.jobsHour = hour;
  const lonely = lonelyVillagers(town, ticks, beforeNeeds);// before homes move: it reads who lived together this hour
  const grid = town.moveGrid;
  const before = town.jobs;
  const walkable = (x: number, y: number): boolean => grid === null || grid.cost(x, y).walkable;
  // Homes first: a villager whose house now stands sleeps there, and jobs
  // weigh the walk from home. A house just finished takes people out of
  // the tents (rebalanceHomes).
  if (standingKey(town.houseStanding()) !== town.homesStanding) town.rebalanceHomes();
  if (town.campPlan !== null) {
    assignHomeTiles(town.world, { tents: tuning.startingHouses, spots: town.campPlan.spots.map((s) => [s.x, s.y] as [number, number]) }, walkable);
  }
  town.jobsFrozen = buildingFrozen(town.lastConstructionWeather());
  const wild = gatheringOf(town)?.settleGrounds() ?? new Map<Entity, [number, number][]>();
  const stonework = stoneworkOf(town);
  const grounds = new Map([...wild, ...(stonework?.settleGrounds() ?? [])]);
  const staffFirst = [...hutsShortOfLogs(town), ...wild.keys(), ...tendedFieldPlots(town), ...(stonework?.shortOfStone() ?? [])];
  town.jobs = assignJobs(town.world, walkable, campChores(town), staffFirst, town.jobsFrozen, lonely, grounds);
  // Work is a motive only with a job: a villager who just gained or lost
  // one re-thinks now, instead of idling (or heading for a job it no longer
  // has) until its staggered think slot comes round. So does a fisher or
  // forager whose ground has moved on, or it stands where its work was.
  for (const [entity, , , mind] of town.world.query(Villager, NeedsComponent, MindComponent)) {
    const [was, is] = [before.get(entity), town.jobs.get(entity)];
    if (!was !== !is || (is && grounds.has(is.workplace) && String(was!.tile) !== String(is.tile))) interrupt(mind);
  }
}

/** Camp chores for villagers with no job, while the camp stands (a tent
 *  still lived in) and its stockpile exists to gather into; else none. */
export function campChores(town: Town): CampChores | undefined {
  if (town.townStockpile === null || town.choreSites.length === 0) return undefined;
  if ((town.getCampLayout()?.tents.length ?? 0) === 0) return undefined;
  return { workplace: town.townStockpile, sites: town.choreSites };
}

// The labour market: once per game hour every working-age villager takes
// a job (a site to build, a workshop, a field), so 'work at job' leads
// somewhere once the founding sites are finished.
registerTownSystem({
  name: 'jobs',
  order: TICK_ORDER.jobs,
  create: (town) => ({
    name: 'jobs',
    onTick: (ctx: SimContext): void => refreshJobs(town, ctx.clock.ticks),
  }),
});
