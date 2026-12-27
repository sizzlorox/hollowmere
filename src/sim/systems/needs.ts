/** Every villager's needs, minute by minute, and the deaths they cause. */
import simData from '../../../data/sim.json';
import { World, type Entity } from '../ecs.js';
import { COAT_WEAR_MINUTE, wearCoats } from '../coats.js';
import { stockAmong, type Homes } from '../home-stock.js';
import { isDrinkTime, isMealtime, type NeedsInputs } from '../needs.js';
import { MindComponent } from '../mind.js';
import { NEED_SATISFIED } from '../mind-tables.js';
import { dayPart } from '../scorer.js';
import type { Clothing, Needs, Villager } from '../villager.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { With } from '../system-list.js';
import type { SimContext } from '../town-types.js';
import type { Town } from '../town.js';
import { hasHousemates, isFamilyTime, refreshJobs } from './jobs.js';

/** One inputs record, refilled for each villager: the needs engine reads it
 *  and keeps nothing, and this runs for every villager every game minute. */
const needsInput: NeedsInputs = {
  temperature: 0,
  sheltered: false,
  homeFirewood: false,
  clothingCondition: 1,
  ate: false,
  drank: true,
  slept: false,
  socialized: false,
  feltSafe: false,
  feltPurposeful: false,
  ageYears: 0,
};

const shared = { temperature: 0, drank: true, night: false, familyTime: false };

const CHILD_MAX_YEARS = simData.lifecycle.childMaxYears;

const mindOf = World.reader(MindComponent);

/** The inputs every villager shares this minute, worked out once per tick
 *  before makeNeedsInput fills in each villager's own. */
function setSharedNeedsInput(town: Town): void {
  const minute = town.clock.timeOfDay;
  town.hearthsBurn = town.isColdOut();
  town.mealtime = isMealtime(minute);
  shared.temperature = town.outdoorTemperature();
  shared.drank = isDrinkTime(minute);
  shared.night = dayPart(town.clock.dayOfYear, minute) === 'night';
  shared.familyTime = isFamilyTime(town);
}

export function makeNeedsInput(
  town: Town,
  entity: Entity,
  villager: Villager,
  needs: Needs,
  clothing: Clothing | null | undefined,
  /** The town's homes (Households.homes), looked up once for everyone. */
  homes: Homes,
  /** The systems with a say in it, looked up once for everyone too. */
  systems: ReadonlyArray<With<'needsInput'>> = town.systems.with('needsInput'),
): NeedsInputs {
  // Its own home's hearth and larder; a camper (no home, or one still being
  // built) shares the camp fire and eats at the store.
  const home = stockAmong(homes, villager.home);
  // BRIEF "Social and family", "Safety and comfort", "Purpose and mood":
  // company comes from housemates; safety from a home of one's own; purpose
  // from work (children have play and chores). These were hard-coded true,
  // which pinned mood at 100% in a town with no deaths (devlog 29, item 5).
  // Read off homes and workplaces, not the current goal: a save from before
  // the live town was in it (live-save.ts) loads with no goals.
  const child = villager.ageYears < CHILD_MAX_YEARS;
  const input = needsInput;
  // Out in the winter cold there is no roof and no hearth, only the coat.
  const out = town.hearthsBurn && town.isAwayFromHome(entity, villager);
  input.sheltered = !out && town.state.houses > 0;
  input.homeFirewood = !out && town.hearthLit(home);
  input.clothingCondition = clothing?.condition ?? 1;
  // Meals come at their hours (needs.mealHours); so does water, unless there
  // is a well or a river to walk to (drinkHours; systems/well.ts);
  // and company is the family at home in the evening and night: inputs true
  // every minute pinned hunger, thirst and social at 100% for everyone.
  const hasFood = home ? home.fed || home.foodKg > 0 : town.storeHasFood;
  input.ate = town.mealtime && (hasFood || town.famine);
  input.socialized = shared.familyTime && hasHousemates(town, villager);
  input.feltSafe = villager.home !== null;
  input.feltPurposeful = child || villager.workplace !== null;
  input.ageYears = villager.ageYears;
  // Set again for each villager: a system may have changed them for the last.
  input.temperature = shared.temperature;
  input.drank = shared.drank;
  input.slept = shared.night
    ? town.isAsleep(entity, mindOf(town.world, entity))
    : needs.rest <= NEED_SATISFIED && mindOf(town.world, entity)?.currentGoalId === 'rest';
  for (let i = 0; i < systems.length; i++) systems[i].needsInput(entity, villager, input);
  return input;
}

registerTownSystem({
  name: 'needs',
  order: TICK_ORDER.needs,
  create: (town) => ({
    name: 'needs',
    onTick: (ctx: SimContext): void => {
      // In a famine the town rations and forages, and FoodSystem decides who
      // starves (starvationDeathsToday: an unfed villager survives about
      // starvationGraceDays). The survivors eat scraps, so the needs engine
      // must not also starve every villager two days after the store empties.
      // An empty pool beside a stocked granary is not hunger: FoodSystem
      // feeds the town from the granary.
      town.famine = ctx.disasters.isFamine();
      town.storeHasFood = town.inStore('food');
      town.storeHasFirewood = town.inStore('firewood');
      // Only company reads it: in the hours the family is home, and to look
      // back over the hour when jobs are assigned in the middle of one.
      if (isFamilyTime(town) || town.jobsHour === -1) town.countHomeOccupancy(town.homeOccupancy);
      // Purpose reads each villager's workplace. A fresh world (init or a
      // load) has none until the jobs system runs later this tick, so assign
      // them first; otherwise a loaded town would feel idle for one tick and
      // diverge from the continuous run.
      if (town.jobsHour === -1) refreshJobs(town, ctx.clock.ticks, true);
      if (ctx.clock.timeOfDay === COAT_WEAR_MINUTE) wearCoats(town.world);
      if (town.needsDeathsThisTick.length > 0) town.needsDeathsThisTick.length = 0;
      setSharedNeedsInput(town);
      const homes = town.households.homes();
      const systems = town.systems.with('needsInput');
      for (const { cause, entity } of town.needsSystem.tick(
        town.world,
        1,
        (entity, villager, needs, clothing) => makeNeedsInput(town, entity, villager, needs, clothing, homes, systems),
      )) {
        if (ctx.state.population <= 0) break;
        town.needsDeathsThisTick.push({ entity, cause });
      }
      // Needs-driven deaths are reconciled by the lifecycle system (registered
      // just below) so population and genealogy stay in sync in one place.
    },
  }),
});
