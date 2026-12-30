/** The labour market: who works where, settled once a game hour. */
import simData from '../../../data/tuning.js';
import { buildingsOf } from '../buildings-by-type.js';
import { TICKS_PER_DAY } from '../config.js';
import { fieldNeedsHands, fieldRipe } from '../economy.js';
import type { Entity } from '../ecs.js';
import { buildingFrozen } from '../construction.js';
import { assignHomeTiles, assignJobs, LONELY_BELOW, type CampChores } from '../jobs.js';
import { interrupt, MindComponent } from '../mind.js';
import { dayPart } from '../scorer.js';
import { NeedsComponent, Villager } from '../villager.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext, type Staffing } from '../town-types.js';
import { standingKey, type Town } from '../town.js';

/**
 * The field plots' part in the job round: each with work to do (economy.ts
 * fieldNeedsHands) takes a farmer first, any other has no tile to work on.
 * The ripe ones come before the rest: frost takes what is not cut in time.
 * Field i lies on the i-th field plot (getFields).
 */
export function staffFields(town: Town): Staffing {
  const plots = buildingsOf(town.world, 'field').map(([entity]) => entity);
  const fields = town.economy.getFields();
  const { season } = town.clock;
  const hasWork = (i: number): boolean => i < fields.length && fieldNeedsHands(fields[i], season);
  const isRipe = (i: number): boolean => hasWork(i) && fieldRipe(fields[i]);
  return {
    urgency: STAFF_FIRST.fields,
    first: [...plots.filter((_, i) => isRipe(i)), ...plots.filter((_, i) => hasWork(i) && !isRipe(i))],
    grounds: new Map(plots.filter((_, i) => !hasWork(i)).map((plot) => [plot, []])),
  };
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
  const { decayPerDay, socialRestorePerDay } = simData.needs;
  const family = familyMinutes(town, ticks % 60, minutes);
  const lonely = new Set<Entity>();
  for (const [entity, villager, needs] of town.world.query(Villager, NeedsComponent)) {
    if (villager.dead) continue;
    const together = hasHousemates(town, villager) ? family : 0;
    const drift = (decayPerDay.social * (minutes - together) - socialRestorePerDay * together) / TICKS_PER_DAY;
    const atHourStart = needs.social + drift;
    if (atHourStart < LONELY_BELOW) lonely.add(entity);
  }
  return lonely;
}

/** How many of the `minutes` up to now, `minuteOfHour`, were family time: dusk
 *  and dawn fall in the middle of an hour. -1 `minutes` is the hour's first
 *  one still to come, so that one counts back (lonelyVillagers). */
function familyMinutes({ clock }: Town, minuteOfHour: number, minutes: number): number {
  const hourStart = clock.timeOfDay - minuteOfHour;
  const isFamily = (minute: number): boolean => dayPart(clock.dayOfYear, minute) !== 'work';
  if (minutes < 0) return isFamily(hourStart) ? -1 : 0;
  let family = 0;
  for (let i = 1; i <= minutes; i++) if (isFamily(hourStart + i)) family++;
  return family;
}

/** Evening and night by the day's own daylight, when families are home together. */
export function isFamilyTime({ clock }: Town): boolean {
  return dayPart(clock.dayOfYear, clock.timeOfDay) !== 'work';
}

/** Whether `villager` shares its home with anyone: its company in family time. */
export function hasHousemates(town: Town, villager: Villager): boolean {
  return villager.home !== null && (town.homeOccupancy[villager.home] ?? 0) > 1;
}

/** Reassign every working-age villager's job once per game hour. */
export function refreshJobs(town: Town, ticks: number, beforeNeeds = false): void {
  const hour = Math.floor(ticks / 60);
  if (hour === town.jobsHour) return;
  town.jobsHour = hour;
  const lonely = lonelyVillagers(town, ticks, beforeNeeds); // before homes move: it reads who lived together this hour
  const grid = town.moveGrid;
  const before = town.jobs;
  const walkable = (x: number, y: number): boolean => grid === null || grid.cost(x, y).walkable;
  // Homes first: a villager whose house now stands sleeps there, and jobs
  // weigh the walk from home. A house just finished takes people out of
  // the tents (rebalanceHomes).
  if (standingKey(town.houseStanding()) !== town.homesStanding) town.rebalanceHomes();
  if (town.campPlan !== null) {
    assignHomeTiles(
      town.world,
      { tents: tuning.startingHouses, spots: town.campPlan.spots.map((s) => [s.x, s.y] as [number, number]) },
      walkable,
    );
  }
  town.jobsFrozen = buildingFrozen(town.lastConstructionWeather());
  const claims = town.systems
    .with('staffing')
    .map((system) => system.staffing())
    .sort((a, b) => a.urgency - b.urgency);
  const grounds = new Map(claims.flatMap((claim) => [...(claim.grounds ?? [])]));
  const staffFirst = claims.flatMap(({ first }) => first);
  town.jobs = assignJobs(town.world, walkable, campChores(town), staffFirst, town.jobsFrozen, lonely, grounds);
  town.jobsBefore = before;
}

/**
 * Work is a motive only with a job: a villager whose job began, ended or moved
 * re-thinks now, instead of idling (or heading for a job it no longer has)
 * until its staggered think slot comes round. Moved is to another workplace or
 * to another tile of the same one: a second baker takes the first one's bench,
 * the fish leave a stretch of bank. Asked once every system has had its say on
 * this round's tiles (logging.ts sends its loggers back to their trees).
 */
function rouseReassigned(town: Town): void {
  const before = town.jobsBefore;
  if (before === null) return;
  town.jobsBefore = null;
  for (const [entity, , , mind] of town.world.query(Villager, NeedsComponent, MindComponent)) {
    const [was, is] = [before.get(entity), town.jobs.get(entity)];
    if (was === is) continue;
    if (was?.workplace !== is?.workplace || was!.tile[0] !== is!.tile[0] || was!.tile[1] !== is!.tile[1])
      interrupt(mind);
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
    staffing: () => staffFields(town),
    onTick: (ctx: SimContext): void => refreshJobs(town, ctx.clock.ticks),
    rouse: (): void => rouseReassigned(town),
  }),
});
