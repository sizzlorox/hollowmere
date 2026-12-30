/** The town's food: ageing, rot, the day's meals and the harvest. */
import simData from '../../../data/tuning.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from '../config.js';
import { fieldsWanted, type TownTable } from '../economy.js';
import { drawFreshFood } from '../food-draw.js';
import {
  eatFromStores,
  famineSafeShare,
  fieldsBroughtIn,
  harvestHands,
  nextBodyReserve,
  starvationDeathsToday,
  starvingPersonDays,
} from '../needs.js';
import { FOOD_POOL } from '../storage.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext, SimSystem } from '../town-types.js';

/** Age the genealogy by one day and fold old-age deaths into the settlement counts. */
class GenealogyAgeingSystem implements SimSystem {
  readonly name = 'genealogy-ageing';
  onDay(ctx: SimContext): void {
    // Age the genealogy (keeps genealogy.ageDays in sync for save/load and the
    // age pyramid). LifecycleSystem owns old-age/infant deaths and the
    // population count, so the dead ids here are not folded into the
    // settlement counts a second time.
    ctx.genealogy.ageDay();
  }
}

/** Food in the yard and the larders rots a little every day, by season
 *  (EconomySystem.foodPoolSpoilageKg). What lies in a storehouse or cellar
 *  rots there (StorageSystem). Runs just before FoodSystem. */
export class FoodSpoilageSystem implements SimSystem {
  readonly name = 'food-spoilage';
  onDay(ctx: SimContext): void {
    ctx.economy.withdraw(
      FOOD_POOL,
      ctx.economy.foodPoolSpoilageKg(ctx.state.food - ctx.economy.inStores(FOOD_POOL), ctx.clock.season),
    );
    ctx.households?.spoilFood((kg) => ctx.economy.foodPoolSpoilageKg(kg, ctx.clock.season));
  }
}

/** Consume one day of food for the whole population, run once per game day. */
export class FoodSystem implements SimSystem {
  readonly name = 'food';
  onDay(ctx: SimContext): void {
    const need = ctx.state.population * ctx.tuning.foodPerPersonPerDay;
    // The pool first, then the granary (needs.ts eatFromStores): a store that
    // will not last to the harvest at full meals is rationed; half rations or
    // more starve nobody.
    const granaryKg = ctx.economy.famineFoodKg();
    // The ration is set by all the food there is, larders included. Each home
    // then eats its share from its own larder (home-stock.ts), and only the
    // rest of the town eats at the store.
    const larderKg = ctx.households?.foodKg() ?? 0;
    const { ration } = eatFromStores(ctx.state.food + larderKg, granaryKg, need, daysToHarvest(ctx.clock.dayOfYear));
    const atStoreKg = ctx.households?.eatDay(ctx.state.population, ration) ?? need * ration;
    // Fish and wild food first: they would only rot.
    const freshKg = drawFreshFood(ctx.economy, atStoreKg, ctx.clock.season);
    const fromPoolKg = ctx.economy.withdraw(FOOD_POOL, atStoreKg - freshKg);
    const fromGranaryKg = Math.min(granaryKg - freshKg, atStoreKg - freshKg - fromPoolKg);
    if (fromGranaryKg > 0) ctx.economy.drawFamineFood(fromGranaryKg, ctx.clock.season);
    // Half rations are safe only while the body has a reserve to burn
    // (needs.ts famineSafeShare): a spell of failed years spends it, and then
    // a remnant living on 60 % of its meals keeps dying until a good harvest.
    const capacity = ctx.tuning.starvationGraceDays;
    const reserve = Number.isFinite(ctx.state.bodyReserveDays) ? ctx.state.bodyReserveDays : capacity;
    const safe = famineSafeShare(ctx.tuning.rationSafeShare, reserve, capacity, ctx.tuning.spentReserveSafeShare);
    ctx.state.bodyReserveDays = nextBodyReserve(reserve, ration, capacity, ctx.tuning.bodyReserveRefillDays);
    const unfed = starvingPersonDays(ctx.state.population, ration, safe);
    if (unfed <= 0) return;
    ctx.state.starvedSinceHarvest = true;
    // An unfed villager survives starvationGraceDays on average
    // (starvationDeathsToday), so hunger thins the town.
    const deaths = starvationDeathsToday(unfed, ctx.tuning.starvationGraceDays, ctx.rng.nextFloat());
    const actual = Math.min(deaths, ctx.state.population);
    ctx.state.population -= actual;
    ctx.state.deathsThisYear += actual;
    ctx.state.deathsByCause.starvation += actual;
    for (let i = 0; i < actual; i++) {
      const victimId = ctx.genealogy.recordDeath('starvation');
      if (victimId === null) break; // nobody left to kill
      ctx.markGenealogyDeath(victimId, 'starvation');
    }
  }
}

const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;
/** Season index of autumn, when the crop shows what it will bring. */
const AUTUMN = 2;
/** Day of the year the harvest comes in: the first day of winter (season 3). */
export const HARVEST_DAY_OF_YEAR = 3 * (MONTHS_PER_YEAR / 4) * DAYS_PER_MONTH;

/**
 * Daily meals the store must cover from `dayOfYear` until the harvest is in,
 * today included (1 on harvest day). The town eats on harvest day before the
 * crop is brought in (FoodSystem runs at the day boundary, HarvestSystem on
 * that day's tick), so a store rationed to the harvest must keep that meal.
 * Without it the last day before the harvest ate the whole store and harvest
 * day counted as a starving day for every town that rationed.
 */
export function daysToHarvest(dayOfYear: number): number {
  return ((HARVEST_DAY_OF_YEAR - dayOfYear + DAYS_PER_YEAR) % DAYS_PER_YEAR) + 1;
}

/**
 * Kilograms of grain the farmers cut for the table, on top of what the mill and
 * the herd draw: a year of the town's meals from harvest day on, less what the
 * pool and the larders then still hold and the farms' crop, and no more than
 * the hands at harvest can bring in. Without it the farmers ploughed ripe grain back in
 * while the town starved (seed 45, docs/devlog/63-seed-45-famine.md).
 */
function tableGrainKg(ctx: MealsContext): number {
  const dayKg = dayNeedKg(ctx);
  const leftKg = Math.max(0, pantryKg(ctx) - dayKg * daysToHarvest(ctx.clock.dayOfYear));
  const lackKg = dayKg * DAYS_PER_YEAR - leftKg - standingCropKg(ctx, leftKg);
  return lackKg <= 0 ? 0 : Math.min(lackKg, grainFieldsCut(ctx) * simData.agriculture.fieldYieldKg);
}

/** Grain fields the town has the hands to cut, fewer in a famine. */
function grainFieldsCut(ctx: MealsContext): number {
  const hands = harvestHands(ctx.genealogy.byStage(), ctx.state.starvedSinceHarvest, ctx.tuning.harvestLabour);
  return fieldsBroughtIn(ctx.economy.getFields().length, hands, simData.agriculture.harvestLabourPerField);
}

/** What of the town its meals depend on. */
type MealsContext = Pick<
  SimContext,
  'clock' | 'tuning' | 'state' | 'genealogy' | 'economy' | 'households' | 'disasters'
>;

/** The town's meals for a day, in kg. */
const dayNeedKg = (ctx: MealsContext): number => ctx.state.population * ctx.tuning.foodPerPersonPerDay;
/** Food set by for meals: the pool and the larders. */
const pantryKg = (ctx: MealsContext): number => ctx.state.food + (ctx.households?.foodKg() ?? 0);

/** What the farms' crop now standing will bring in, with `leftKg` in the pool. */
const standingCropKg = (ctx: MealsContext, leftKg: number): number =>
  harvestKg(ctx, leftKg, ctx.disasters.cropShare(ctx.clock.year));

/** The food left on harvest day, and what the crop now standing will bring in,
 *  are less than a year of meals. Before autumn the crop is too young to tell. */
function leanYearAhead(ctx: MealsContext): boolean {
  if (ctx.clock.season !== AUTUMN) return false;
  const dayKg = dayNeedKg(ctx);
  const yearKg = dayKg * DAYS_PER_YEAR;
  const leftKg = Math.max(0, pantryKg(ctx) + ctx.economy.famineFoodKg() - dayKg * daysToHarvest(ctx.clock.dayOfYear));
  return leftKg < yearKg && leftKg + standingCropKg(ctx, leftKg) < yearKg;
}

/** How the town's meals stand, for its fields and kitchens (EconomySystem). */
export function townTable(ctx: MealsContext): TownTable {
  const onRations = (): boolean =>
    eatFromStores(pantryKg(ctx), ctx.economy.famineFoodKg(), dayNeedKg(ctx), daysToHarvest(ctx.clock.dayOfYear))
      .ration < 1;
  return {
    onRations,
    leanYearAhead: () => leanYearAhead(ctx),
    starving: () => ctx.state.starvedSinceHarvest && onRations(),
    hasYearInStore: () => pantryKg(ctx) + ctx.economy.famineFoodKg() >= dayNeedKg(ctx) * DAYS_PER_YEAR,
    grainWantedKg: () => tableGrainKg(ctx),
    cropShare: () => ctx.disasters.cropShare(ctx.clock.year),
  };
}

/** Harvest at the start of winter (season 3, day 0), once per year. */
class HarvestSystem implements SimSystem {
  readonly name = 'harvest';
  onTick(ctx: SimContext): void {
    if (ctx.clock.season !== 3 || ctx.clock.dayOfMonth !== 0) {
      return;
    }
    const year = Math.floor(ctx.clock.ticks / TICKS_PER_YEAR);
    if (year === ctx.state.lastHarvestYear) {
      return;
    }
    ctx.state.lastHarvestYear = year;
    // The season's weather (mostly 0.9-1.1, with failed years that come in
    // spells) times the crop blight, storms and floods left standing
    // (Disasters.harvest). A failed harvest can starve the town.
    const harvest = ctx.disasters.harvest(year);
    const cropKg = harvestKg(ctx, ctx.state.food, harvest.factor);
    ctx.state.starvedSinceHarvest = false;
    // What finds no room in the yard and the stores is left in the field.
    ctx.economy.putBack(FOOD_POOL, cropKg);
  }
}

/** Kilograms the town wants to bring in from its fields in a year of weather
 *  `factor`, with `storeKg` in the food pool. */
function harvestKg(
  { state, tuning, genealogy }: Pick<SimContext, 'state' | 'tuning' | 'genealogy'>,
  storeKg: number,
  factor: number,
): number {
  // Only the fields the town has hands for are brought in, and starving hands
  // do less: a famine that thins and weakens the town shrinks the next harvest.
  const labour = tuning.harvestLabour;
  const hands = harvestHands(genealogy.byStage(), state.starvedSinceHarvest, labour);
  const kgPerField = tuning.farmYieldPerYear * factor;
  // And only what the store wants: a full store leaves the surplus in the field.
  const wanted = fieldsWanted({
    fields: state.farms,
    storeKg,
    population: state.population,
    foodPerPersonPerDay: tuning.foodPerPersonPerDay,
    kgPerField,
    targetDays: tuning.foodStoreTargetDays,
    yearMargin: simData.council.foodFieldMargin,
  });
  return Math.min(wanted, fieldsBroughtIn(state.farms, hands, labour.workersPerField)) * kgPerField;
}

/** The food pool as the next harvest will find it, and the crop of an ordinary
 *  year on top: what the stores must have room for that day. */
export function expectedHarvest(ctx: SimContext): { leftKg: number; cropKg: number } {
  const eatenKg = dayNeedKg(ctx) * (daysToHarvest(ctx.clock.dayOfYear) - 1);
  const leftKg = Math.max(0, ctx.state.food - eatenKg);
  return { leftKg, cropKg: harvestKg(ctx, leftKg, 1) };
}

registerTownSystem({
  name: 'genealogy-ageing',
  order: TICK_ORDER.genealogyAgeing,
  create: () => new GenealogyAgeingSystem(),
});
registerTownSystem({ name: 'food-spoilage', order: TICK_ORDER.foodSpoilage, create: () => new FoodSpoilageSystem() });
registerTownSystem({ name: 'food', order: TICK_ORDER.food, create: () => new FoodSystem() });
registerTownSystem({ name: 'harvest', order: TICK_ORDER.harvest, create: () => new HarvestSystem() });
