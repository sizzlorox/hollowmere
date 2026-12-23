/**
 * Saving a town and taking one over from a save. The state a system keeps to
 * itself goes in through its `saved` part (town-types.ts SavedPart).
 */
import { TICKS_PER_DAY } from './config.js';
import type { Disasters } from './disasters.js';
import type { EconomyState } from './economy.js';
import { PregnancyComponent } from './lifecycle.js';
import { Clothing, NeedsComponent, Villager } from './villager.js';
import { snapshotSkills } from './skills-save.js';
import { loadKey, saveKey } from './homes-save.js';
import { startingCoat } from './coats.js';
import { snapshotWorld } from './world-save.js';
import type { LiveSave, LiveTown } from './live-save.js';
import { restoreConstruction, snapshotConstruction } from './construction-save.js';
import { rebuildWorldFromGenealogy } from './town-people.js';
import { readStateField, readTownSave } from './town-save-read.js';
import type { WorldState } from './town-types.js';
import type { Town } from './town.js';

/** Full serialisable state: everything that affects future ticks from this point. */
export function getState(town: Town): WorldState {
  const own: Omit<WorldState, 'tradeMigration'> = {
    tickCount: town.clock.ticks,
    year: town.clock.year,
    month: town.clock.month,
    dayOfMonth: town.clock.dayOfMonth,
    timeOfDay: town.clock.timeOfDay,
    season: town.clock.season,
    population: town.state.population,
    wolfPop: town.state.wolfPop,
    food: town.state.food,
    farms: town.state.farms,
    houses: town.state.houses,
    birthsThisYear: town.state.birthsThisYear,
    deathsThisYear: town.state.deathsThisYear,
    completedYears: town.state.completedYears,
    lastHarvestYear: town.state.lastHarvestYear,
    starvedSinceHarvest: town.state.starvedSinceHarvest,
    bodyReserveDays: town.state.bodyReserveDays,
    records: [...town.state.records],
    rng: town.rng.getState(),
    weatherRng: town.weatherRng.getState(),
    lifecycleRng: town.lifecycle.getRngState(),
    lastInfantDeathDay: town.lifecycle.lastInfantDeathDay,
    constructionWeather: {
      day: town.constructionWeatherDay,
      temperature: town.constructionTemperature,
      precipitation: town.constructionPrecipitation,
    },
    pregnancies: town.genealogy.getVillagers().map((_, index) => {
      const entity = town.genealogyToEntity.get(index);
      const pregnancy =
        entity === undefined
          ? undefined
          : town.world.getComponent(entity, PregnancyComponent);
      return { dueTick: pregnancy?.dueTick ?? null };
    }),
    genealogy: town.genealogy.getState(),
    needs: town.genealogy.getVillagers().map((_, index) => {
      // Entity ids are not index + 1 once construction sites, stockpiles and
      // haul jobs interleave with villager ids; use the lifecycle map.
      const entity = town.genealogyToEntity.get(index);
      const needs =
        entity === undefined
          ? undefined
          : town.world.getComponent(entity, NeedsComponent);
      return {
        hunger: needs?.hunger ?? 1,
        thirst: needs?.thirst ?? 1,
        warmth: needs?.warmth ?? 1,
        rest: needs?.rest ?? 1,
        health: needs?.health ?? 1,
        social: needs?.social ?? 1,
        safety: needs?.safety ?? 1,
        purpose: needs?.purpose ?? 1,
        mood: needs?.mood ?? 1,
      };
    }),
    skills: town.genealogy.getVillagers().map((_, index) => snapshotSkills(town.world, town.genealogyToEntity.get(index))),
    blockedWaits: town.genealogy.getVillagers().map((_, index) => {
      const entity = town.genealogyToEntity.get(index);
      return entity === undefined || town.movement === null ? 0 : town.movement.waitedTicks(entity);
    }),
    homes: {
      of: town.genealogy.getVillagers().map((_, index) => {
        const entity = town.genealogyToEntity.get(index);
        return entity === undefined ? null : (town.world.getComponent(entity, Villager)?.home ?? null);
      }),
      population: saveKey(town.homesPopulation),
      houses: saveKey(town.homesHouses),
      standing: town.homesStanding,
    },
    homeStocks: town.households.snapshot(),
    clothing: town.genealogy.getVillagers().map((_, id) => {
      const entity = town.genealogyToEntity.get(id);
      const coat = entity === undefined ? undefined : town.world.getComponent(entity, Clothing);
      return coat?.condition ?? startingCoat(id);
    }),
    construction: snapshotConstruction(town.world, town.townStockpile, (e) => town.entityToGenealogy.get(e), town.households.tents()),
    economy: town.economy.getState(),
    disasters: town.disasters.getState(),
    deathsByCause: town.getDeathsByCause(),
  };
  const out: Record<string, unknown> = { ...own };
  for (const { name, saved } of town.systems.with('saved')) {
    if (saved.key in out) throw new Error(`town system '${name}' saves under '${saved.key}', which is taken`);
    out[saved.key] = saved.take();
  }
  return out as unknown as WorldState;
}

/** getState() plus the running town itself: what a save file holds, so the
 *  loaded town goes on exactly as this one would. Costs a copy of the whole
 *  ECS world, so readers of the state use getState(). */
export function saveState(town: Town): WorldState & { live: LiveSave } {
  return {
    ...getState(town),
    live: {
      world: snapshotWorld(town.world),
      villagers: town.genealogy.getVillagers().map((v) => town.genealogyToEntity.get(v.id) ?? null),
      tents: [...town.households.tents()],
      stockpile: town.townStockpile,
      jobs: { hour: town.jobsHour, frozen: town.jobsFrozen, of: [...town.jobs] },
      loadJobs: town.workLoads.getState(),
      lifeMood: town.lifeMood && { ...town.lifeMoodKey, offsets: [...town.lifeMood] },
      situationMood: town.situationMood && [...town.situationMood],
      genealogyRng: town.genealogy.getRngState(),
      civic: town.civic.getState(),
      roadTiles: [...town.state.roadTiles],
      buildings: town.state.buildings.map((b) => ({ ...b })),
      disasterEvents: town.disasterEvents.map((e) => ({ ...e })),
    },
  };
}

/** Take over the town of a save's live part (readLiveSave), in place of
 *  the one rebuildWorldFromGenealogy makes from summaries. */
function adoptLiveTown(town: Town, live: LiveTown): void {
  town.world = live.world;
  town.genealogyToEntity.clear();
  town.entityToGenealogy.clear();
  live.villagers.forEach((entity, id) => {
    if (entity === null) return;
    town.genealogyToEntity.set(id, entity);
    town.entityToGenealogy.set(entity, id);
  });
  town.households.adopt(live.world, live.tents);
  town.townStockpile = live.stockpile;
  town.jobs = new Map(live.jobs.of);
  town.jobsHour = live.jobs.hour;
  town.jobsFrozen = live.jobs.frozen;
  town.workLoads.setState(live.loadJobs);
  town.lifeMood = live.lifeMood && Float64Array.from(live.lifeMood.offsets);
  const { day, records, population } = live.lifeMood ?? { day: -1, records: -1, population: -1 };
  Object.assign(town.lifeMoodKey, { day, records, population });
  town.situationMood = live.situationMood && new Map(live.situationMood);
  town.genealogy.setRngState(live.genealogyRng);
  town.civic.setState(live.civic);
  town.state.roadTiles = new Set(live.roadTiles);
  town.state.buildings = [...live.buildings];
  town.disasterEvents.length = 0;
  for (const event of live.disasterEvents) town.disasterEvents.push(event);
}

/**
 * Restore full serialisable state produced by getState() or saveState().
 * Rejects invalid state, a system's own part included, before the town is
 * touched. The GameClock's derived fields (year, month, dayOfMonth, timeOfDay,
 * season) are pure functions of tickCount, so restoring tickCount keeps the
 * clock consistent.
 */
export function setState(town: Town, state: WorldState): void {
  const checked = readTownSave(state, town.households.tents().length);
  const takeOver = town.systems.with('saved').map(({ saved }) => saved.read(readStateField(state, saved.key)));
  restoreTown(town, state, checked);
  for (const take of takeOver) take();
}

function restoreTown(town: Town, state: WorldState, checked: ReturnType<typeof readTownSave>): void {
  const {
    ticks, population, wolfPop, food, farms, houses, birthsThisYear, deathsThisYear, deathsByCause,
    completedYears, lastHarvestYear, starvedSinceHarvest, bodyReserveDays, records,
    lastInfantDeathDay, constructionWeather, genealogy, needs, skills, blockedWaits,
    homes, homeStocks, coats, construction, pregnancies, live, rngState, weatherRngState, lifecycleRngState,
  } = checked;
  // Restore the disasters state before the economy so a rejected disasters
  // restore (e.g. an out-of-bounds burning index) leaves the economy — and
  // the rest of the world — untouched. Reads and validation happen before
  // any mutation.
  const disastersValue = readStateField(state, 'disasters');
  if (typeof disastersValue !== 'object' || disastersValue === null) {
    throw new RangeError('settlement.setState: disasters state is unreadable');
  }
  town.disasters.setState(disastersValue as Parameters<Disasters['setState']>[0]);

  // Restore the economy (stocks, buildings, fields, pastures, RNG) before
  // mutating the settlement, so a rejected restore leaves it untouched.
  let economyState: EconomyState | undefined;
  try {
    economyState = state.economy;
  } catch {
    throw new RangeError('settlement.setState: economy state is unreadable');
  }
  if (economyState !== undefined) {
    town.economy.setState(economyState);
  }

  town.rng.setState(rngState);
  town.weatherRng.setState(weatherRngState);
  if (lifecycleRngState !== null) town.lifecycle.setRngState(lifecycleRngState);
  town.clock.ticks = ticks;
  // The day block (ageing + daily food consumption) ran at the first tick of
  // the current day, so at end of tick T that day is already processed.
  // Restoring previousDay to -1 would make the first tick after a mid-day
  // load re-process the day: villagers age twice, food is consumed twice, and
  // spurious old-age or starvation deaths occur. A state saved at tick 0 has
  // processed no day yet, so -1 is correct there.
  town.previousDay = ticks === 0 ? -1 : Math.floor(ticks / TICKS_PER_DAY);
  town.lifecycle.lastInfantDeathDay = lastInfantDeathDay;
  town.constructionWeatherDay = constructionWeather.day;
  town.constructionTemperature = constructionWeather.temperature;
  town.constructionPrecipitation = constructionWeather.precipitation;
  town.state.population = population;
  town.state.wolfPop = wolfPop;
  town.state.food = food;
  town.state.farms = farms;
  town.state.houses = houses;
  town.state.birthsThisYear = birthsThisYear;
  town.state.deathsThisYear = deathsThisYear;
  town.state.deathsByCause = deathsByCause;
  town.state.completedYears = completedYears;
  town.state.lastHarvestYear = lastHarvestYear;
  town.state.starvedSinceHarvest = starvedSinceHarvest;
  town.state.bodyReserveDays = bodyReserveDays;
  town.state.records.length = 0;
  town.state.records.push(...records);
  // Restore genealogy from the payload readTownSave validated. Re-reading the
  // field here would let a mutating accessor hand a different payload to the
  // restore than the one validated, silently desyncing population from the
  // genealogy. Read once, restore once.
  town.genealogy.setState(genealogy);
  if (live !== undefined) adoptLiveTown(town, live);
  else rebuildWorldFromGenealogy(town, needs, skills, coats);
  if (homes !== undefined) {
    homes.of.forEach((home, gid) => {
      const villager = town.world.getComponent(town.genealogyToEntity.get(gid) ?? -1, Villager);
      if (villager !== undefined) villager.home = home;
    });
    town.homesPopulation = loadKey(homes.population);
    town.homesHouses = loadKey(homes.houses);
    town.homesStanding = homes.standing;
  }
  town.movement?.restoreWaited(
    blockedWaits.flatMap((ticks, gid) => {
      const entity = town.genealogyToEntity.get(gid);
      return entity === undefined ? [] : [[entity, ticks] as const];
    }),
  );
  if (live !== undefined) return; // its world already holds everything below
  town.townStockpile = restoreConstruction(town.world, construction, (gid) => town.genealogyToEntity.get(gid), town.households.tents());
  town.civic.syncBridges(town.world);
  town.households.restore(homeStocks);
  // Restore in-progress pregnancies so a conception made before the save
  // still produces its birth on the same tick a continuous run would. The
  // father is the mother's spouse (conception requires a spouse).
  for (let i = 0; i < pregnancies.length; i++) {
    const dueTick = pregnancies[i].dueTick;
    if (dueTick === null) continue;
    const entity = town.genealogyToEntity.get(i);
    if (entity === undefined) continue;
    const villager = town.world.getComponent(entity, Villager);
    if (!villager || villager.dead) continue;
    town.world.addComponent(entity, PregnancyComponent, {
      mother: entity,
      father: villager.spouse,
      dueTick,
    });
  }
}
