/**
 * EconomySystem: the town's production, consumption and trade engine.
 *
 * Tracks physical stocks of every item, runs the processing chains
 * (logs → firewood/planks/charcoal, iron ore + charcoal → iron → tools,
 * wool/leather → cloth/hides → clothing, grain → flour → bread,
 * grain → malt → ale, milk → cheese, herbs → remedies, clay → pottery),
 * agriculture (fields,
 * soil fertility, fallow, orchards), livestock (breeding, winter fodder,
 * slaughter, wool/milk/eggs), tool and clothing wear, spoilage, travelling
 * traders and migrant intake.
 *
 * Nothing teleports: every production batch consumes stocks and every
 * consumption is bounded by population and available stock. All numbers are
 * pure lookups over `data/tuning.ts` (never hard-coded) and the whole system is
 * driven by one seeded PRNG stream, so it is fully deterministic for a seed.
 *
 * The economy is intentionally aggregate (not ECS): it is the headless model
 * used by `npm run balance` and `npm run sim`. The renderer owns the visual
 * entities; the economy owns the numbers.
 */
import { Xoshiro128StarStar } from './rng.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_DAY, TICKS_PER_YEAR } from './config.js';
import { MOIST_SOIL_MM, usualTemperature } from './climate.js';
import { cropGrowthShare } from './crop-growth.js';
import { tableCropWantedKg } from './crops.js';
import { drawSoonestToRot, EDIBLE_IDS, mealKgIn } from './food-draw.js';
import { ITEM_TYPES, itemType, spoilageRatePerTick } from './items.js';
import { remember } from './remember.js';
import { isBarterable } from './barter.js';
import { Books } from './books.js';
import { aleWantedPerMonth } from './tavern.js';
import type { Entity } from './ecs.js';
import { GOODS, isColdStore, storedGood, unitKg, type GoodsKeeper, type WhenFull } from './storage.js';
import simData from '../../data/tuning.js';
import type { SimEconomy, SimAgriculture, SimLivestock, SimTrader, SimMigrant, SimRecipe } from '../../data/sim.d.js';

const economyData = simData.economy as unknown as SimEconomy;
const agricultureData = simData.agriculture as unknown as SimAgriculture;
const livestockData = simData.livestock as unknown as SimLivestock;
const traderData = simData.trader as unknown as SimTrader;
const migrantData = simData.migrant as unknown as SimMigrant;
/** data/tuning.ts economy.naturalSources as entries, built once: regenerateSources runs every tick. */
const naturalSourceEntries = Object.entries(economyData.naturalSources);

/** One production recipe, keyed by its output item id. */
interface Recipe {
  readonly outputId: string;
  readonly outputQuantity: number;
  /** input item id → quantity consumed per batch. */
  readonly inputs: ReadonlyMap<string, number>;
  readonly building: string;
  readonly ticksPerBatch: number;
  /** null = any season; otherwise the only season index this recipe runs in. */
  readonly season: number | null;
  readonly requiresTool: boolean;
  /** Makes a comfort (ale, or the malt for it), not something the town lives on. */
  readonly comfort: boolean;
  /** Units of each input per villager left in the store (grain for bread and hunger). */
  readonly keepInputPerPerson: number;
  /** Most months of demand its workshop keeps made up. */
  readonly stockMonths: number;
  /** Uses up food that feeds more people as it is: the product is no food, or
   *  rots sooner (grain into flour or malt; not milk into cheese). */
  readonly spendsFood: boolean;
}

/** Whether making `outputId` leaves less to eat than its input `inputId`. */
function losesFood(inputId: string, outputId: string): boolean {
  const [input, output] = [itemType(inputId), itemType(outputId)];
  const rot = (rates: readonly number[]): number => rates.reduce((sum, rate) => sum + rate, 0);
  return input.edible && (!output.edible || rot(output.spoilagePerDay) > rot(input.spoilagePerDay));
}

/** A cultivated field. */
interface FieldState {
  /** 'grain' | 'vegetables' | null (fallow). */
  crop: string | null;
  /** Growth 0..1; >= 1 means ready to harvest. */
  growth: number;
  /** Soil fertility 0..1. Declines with each harvest, recovers while fallow. */
  fertility: number;
  /** Day-of-year the crop was sown; null while the field waits for the
   *  sowing month (fieldSown). */
  plantedDay: number | null;
  /** Person-minutes of harvest work done on the ripe crop, up to HARVEST_MINUTES. */
  cutMinutes: number;
}

/** A field in a save; one from before cutting took work has no `cutMinutes`. */
type SavedField = Omit<FieldState, 'cutMinutes'> & Partial<Pick<FieldState, 'cutMinutes'>>;

/** Minutes a farmer spends at work on a day of `agriculture.harvestLabourPerField`. */
const WORKDAY_MINUTES = 8 * 60;
/** Person-minutes of work that bring in one ripe field. */
export const HARVEST_MINUTES = agricultureData.harvestLabourPerField * WORKDAY_MINUTES;

/** The weather over the fields and the people working them. */
export interface Farming {
  /** Share of its fastest growth a crop makes on `dayOfYear`, today, 0..1
   *  (crop-growth.ts). */
  growthShare(dayOfYear: number): number;
  /** Whether it freezes on `dayOfYear`, today. */
  frost(dayOfYear: number): boolean;
  /** How many people are at work on field `index` now. */
  handsOn(index: number): number;
}

/** The seasonal curve's temperatures over moist ground, and hands enough to
 *  cut any field the minute it ripens. */
export const ORDINARY_YEAR: Farming = {
  growthShare: (dayOfYear) => cropGrowthShare(usualTemperature(dayOfYear), MOIST_SOIL_MM),
  frost: (dayOfYear) => usualTemperature(dayOfYear) <= 0,
  handsOn: () => HARVEST_MINUTES,
};

/** Month of the year (0-based) the farmers sow: the last month of spring,
 *  once the ground has thawed. The crop then grows through the summer, ripens
 *  around the turn of autumn and has to be cut before the frosts. */
export const SOWING_MONTH = 2;

/**
 * Whether a field has a crop in the ground: it was sown (plantedDay set) or
 * it is already growing (a crop from a save made before sowing was recorded).
 * A field with a crop chosen but not yet sown lies bare until SOWING_MONTH.
 */
export function fieldSown(f: Readonly<Pick<FieldState, 'crop' | 'growth' | 'plantedDay'>>): boolean {
  return f.crop !== null && (f.plantedDay !== null || f.growth > 0);
}

/** Whether a field's crop stands ready to cut. */
export function fieldRipe(f: Readonly<Pick<FieldState, 'crop' | 'growth'>>): boolean {
  return f.crop !== null && f.growth >= 1;
}

/** Leave `field` bare of its crop, waiting for the next sowing. */
function clearField(field: FieldState): void {
  field.growth = 0;
  field.plantedDay = null;
  field.cutMinutes = 0;
}

/** Season index of winter: nothing grows, and no crop outlasts its first day. */
const WINTER = 3;
/** The last season (summer) in which a bare field is readied for sowing. */
const LAST_READYING_SEASON = 1;

/**
 * Whether farmers have anything to do on a field in `season`: a crop in the
 * ground to tend and cut, or, in spring and summer, a bare field to ready. A
 * field cut for the year or lying fallow needs no hands, nor does any field
 * while nothing grows.
 */
export function fieldNeedsHands(
  f: Readonly<Pick<FieldState, 'crop' | 'growth' | 'plantedDay'>>,
  season: number,
): boolean {
  return f.crop !== null && season !== WINTER && (fieldSown(f) || season <= LAST_READYING_SEASON);
}

/** A pasture with livestock. */
interface PastureState {
  /** species id → animal count. */
  animals: Map<string, number>;
  /** Last season index in which breeding was attempted. */
  lastBreedSeason: number | null;
  lastFodderYear: number | null;
}

/** How the town's meals stand (systems/food.ts townTable). */
export interface TownTable {
  /** The food in store will not last to the harvest at full meals. */
  onRations(): boolean;
  /** Autumn shows a crop that, with the food left, will not feed the town the
   *  year after it. */
  leanYearAhead(): boolean;
  /** All the food in store, the granary's too, would feed the town for a year. */
  hasYearInStore(): boolean;
  /** Kilograms of a crop to bring in for meals on the day a field is cut, on
   *  top of what the town draws of it in an ordinary year. */
  grainWantedKg(): number;
  /** Share of a normal crop standing in the fields: the season's weather, less
   *  what storms, floods and blight took. */
  cropShare(): number;
  /** People have starved since the last harvest, and food is still short. */
  starving(): boolean;
}
/** A town that eats well, in a normal year. */
export const FULL_TABLE: TownTable = {
  onRations: () => false,
  leanYearAhead: () => false,
  hasYearInStore: () => true,
  grainWantedKg: () => 0,
  cropShare: () => 1,
  starving: () => false,
};

/** How many people are at work now in the town's buildings of kind `typeId`
 *  (crews.ts). A recipe's `ticksPerBatch` is one person's work on a batch. */
export type Crews = (typeId: string) => number;

/** Summary of one tick's economic activity, consumed by the settlement layer. */
export interface TickSummary {
  /** Calories of food consumed this tick (0 unless a day boundary). */
  foodConsumedCalories: number;
  /** People who could not be fed this day (settlement converts to deaths). */
  unfedPeople: number;
  /** Kilograms of firewood consumed this tick (0 unless a day boundary). */
  firewoodConsumedKg: number;
  /** Chain names exercised for the first time this tick. */
  chainsExercised: string[];
  /** Human-readable events for the chronicle / audit log. */
  events: string[];
}

/** The economy's full serialisable state. */
export interface EconomyState {
  stocks: [string, number][];
  buildingCounts: [string, number][];
  recipeProgress: [string, number][];
  fields: SavedField[];
  pastures: PastureState[];
  forestLogsKg: number;
  ironOreKg: number;
  clayKg: number;
  herbsKg: number;
  reputation: number;
  rng: [number, number, number, number];
  exercisedChains: string[];
}

const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

/** Crop from one harvest of a field at full fertility (kg). */
const FIELD_YIELD_KG = agricultureData.fieldYieldKg;

/** Cap on batches a single recipe may complete in one tick, so a corrupted
 *  recipeProgress cannot run an unbounded production loop. */
const MAX_BATCHES_PER_TICK = 50;

/** The town barters (with traders, at market) only stock above this many kg. */
const BARTER_KEEP_KG = 100;

/** Build the recipe table from data/tuning.ts. */
function buildRecipes(): Map<string, Recipe> {
  const map = new Map<string, Recipe>();
  const raw = economyData.recipes as unknown as SimRecipe[];
  for (const r of raw) {
    const inputs = new Map<string, number>();
    for (const [id, qty] of Object.entries(r.inputs)) {
      inputs.set(id, qty);
    }
    map.set(r.outputId, {
      outputId: r.outputId,
      outputQuantity: r.outputQuantity,
      inputs,
      building: r.building,
      ticksPerBatch: r.ticksPerBatch,
      season: r.season,
      requiresTool: r.requiresTool,
      comfort: r.comfort ?? false,
      keepInputPerPerson: r.keepInputPerPerson ?? 0,
      stockMonths: r.stockMonths ?? Infinity,
      spendsFood: Object.keys(r.inputs).some((id) => losesFood(id, r.outputId)),
    });
  }
  return map;
}

const RECIPES = buildRecipes();
/** Each comfort made only to be worked up into another (malt), and the recipe that does. */
const COMFORT_USES: ReadonlyMap<string, Recipe> = new Map(
  [...RECIPES.values()].flatMap((next) =>
    [...next.inputs.keys()].filter((id) => RECIPES.get(id)?.comfort).map((id) => [id, next] as const),
  ),
);
/** Stringify `value` for an error message without ever throwing itself. */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return `<${typeof value}>`;
  }
}

/**
 * Coerce one serialisable state list field. Absent (null/undefined) means
 * empty; anything else must be an array, otherwise the restore is rejected
 * as RangeError instead of escaping as a raw TypeError.
 */
function readStateList<T>(value: unknown, name: string): T[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new RangeError(`economy.setState: ${name} must be an array, got ${safeString(value)}`);
  }
  return value as T[];
}
/**
 * Read one `[id, value]` entry from a serialisable state list. An entry that
 * is not an iterable pair is rejected as RangeError instead of escaping as a
 * raw TypeError when it is destructured.
 */
function readStateEntry<T>(entry: unknown, field: string): [string, T] {
  let id: unknown;
  let value: unknown;
  try {
    [id, value] = entry as unknown as Iterable<unknown>;
  } catch {
    throw new RangeError(`economy.setState: invalid ${field} entry ${safeString(entry)}`);
  }
  if (typeof id !== 'string') {
    throw new RangeError(`economy.setState: invalid ${field} entry id ${safeString(id)}`);
  }
  return [id, value as T];
}

/** What the harvest is weighed against (see fieldsWanted). */
export interface HarvestWant {
  /** Fields standing. */
  fields: number;
  /** Kilograms already in the town's food store. */
  storeKg: number;
  population: number;
  foodPerPersonPerDay: number;
  /** Kilograms one field yields this harvest (yield times the season's weather). */
  kgPerField: number;
  /** Days of the town's eating the farmers fill the store to. */
  targetDays: number;
  /** A year's eating times this is always brought in (the council's field margin). */
  yearMargin: number;
}

/**
 * Fields the farmers bring in at harvest, hands aside: enough to fill the
 * store to `targetDays` of the town's eating, and never less than a year's
 * eating times `yearMargin`, so a full store still gets a fresh crop. The rest
 * is left in the field. Without this, fields the council ordered in a famine
 * kept filling the store long after: seed 3 ended with 26 fields for 114 people
 * and food per head doubling (M5 "unbounded", docs/devlog/24-final.md bug 1).
 */
export function fieldsWanted(w: HarvestWant): number {
  const fields = Math.max(0, w.fields);
  if (!(w.kgPerField > 0) || !Number.isFinite(w.storeKg)) return fields;
  const eatenPerDay = Math.max(0, w.population) * w.foodPerPersonPerDay;
  const fillKg = Math.max(0, eatenPerDay * w.targetDays - w.storeKg);
  const yearKg = eatenPerDay * DAYS_PER_MONTH * MONTHS_PER_YEAR * w.yearMargin;
  return Math.min(fields, Math.max(fillKg, yearKg) / w.kgPerField);
}

/**
 * The town economy.
 *
 * `startingStocks` seeds the initial stockpile (the settler cart). Building
 * counts are driven by the settlement/council as projects complete.
 */
export class EconomySystem {
  private readonly rng: Xoshiro128StarStar;
  private readonly recipes: Map<string, Recipe>;
  /** How much the town has of every good. */
  private readonly books = new Books((id) => this.keeper?.settle(id));
  /** building id → number of that building completed and active. */
  private readonly buildingCounts = new Map<string, number>();
  /** recipe outputId → production progress 0..>=1. */
  private readonly recipeProgress = new Map<string, number>();
  private readonly fields: FieldState[] = [];
  private readonly pastures: PastureState[] = [];
  /** Regenerating natural source stocks (bounded). */
  private forestLogsKg = 0;
  private ironOreKg = 0;
  private clayKg = 0;
  private herbsKg = 0;
  /** 0..1; traders and migrants prefer a town with a good reputation. */
  private reputation = 1.0;
  /** Chain names exercised at least once, for the audit log. */
  private readonly exercisedChains = new Set<string>();
  /** Detailed events this run, for the chronicle / audit. */
  private readonly events: string[] = [];
  /** Goes up with every change of buildingCounts. */
  private buildingsVersion = 0;
  /** Recipes with at least one building, in recipe order, and the stock its
   *  workshops work up to. */
  private readonly workingRecipes = remember(
    (counts: ReadonlyMap<string, number>, population: number, _buildingsVersion: number) =>
      [...this.recipes].flatMap(([outputId, recipe]) => {
        const count = counts.get(recipe.building) ?? 0;
        return count > 0 ? [{ outputId, recipe, target: this.stockTarget(outputId, population) }] : [];
      }),
  );

  /** Logs enter the stock only as loggers haul them in (systems/logging.ts). */
  private readonly logsHauledIn: boolean;
  private keeper: GoodsKeeper | null = null;
  private crews: Crews | null = null;
  private farming: Farming = ORDINARY_YEAR;

  constructor(seed: number, startingStocks: ReadonlyMap<string, number> = new Map(), { logsHauledIn = false } = {}) {
    this.logsHauledIn = logsHauledIn;
    // Derive the economy stream from the master seed so the whole run is
    // deterministic and independent of other systems.
    this.rng = new Xoshiro128StarStar(seed * 31 + 7);
    this.recipes = RECIPES;
    this.books.enter(
      [...startingStocks].filter(([id, qty]) => storedGood(id) !== undefined && Number.isFinite(qty) && qty > 0),
    );
    // Initialize recipe progress so each recipe starts partway through its
    // first batch, avoiding a perfectly synchronized first production tick.
    // A comfort's workshops come years later and start empty: a draw for them
    // here would shift every later roll of the seed (herds, traders, frost).
    for (const [outputId, recipe] of this.recipes) {
      this.recipeProgress.set(outputId, recipe.comfort ? 0 : this.rng.nextFloat() * 0.5);
    }
    this.log(`economy: seed ${seed} initialised with ${this.getStocks().size} goods in stock`);
  }

  /** How much of `id`, an item or the food pool, the town has (0 when none). */
  getStock(id: string): number {
    return this.books.of(id);
  }

  /** Total animals across all pastures (0 when none). */
  getTotalAnimals(): number {
    let total = 0;
    for (const pasture of this.pastures) {
      for (const count of pasture.animals.values()) {
        total += count;
      }
    }
    return total;
  }

  /** A copy of every good in stock, the food pool included, and how much. */
  getStocks(): Map<string, number> {
    return new Map(this.books.all());
  }

  /** Town reputation (0..1). */
  getReputation(): number {
    return this.reputation;
  }

  /** Whether at least one `buildingId` is completed and active. */
  hasBuilding(buildingId: string): boolean {
    return (this.buildingCounts.get(buildingId) ?? 0) > 0;
  }

  /** Record one or more completed buildings (called by the settlement as projects finish). */
  addBuilding(buildingId: string, count = 1): void {
    if (!Number.isFinite(count) || count <= 0) return;
    this.buildingCounts.set(buildingId, (this.buildingCounts.get(buildingId) ?? 0) + count);
    this.buildingsVersion++;
    this.log(`economy: ${buildingId} built (now ${this.buildingCounts.get(buildingId)})`);
  }

  /** Replace every building count with `counts` (the settlement's standing
   *  buildings), so a building that burns down or is demolished stops producing. */
  setBuildingCounts(counts: ReadonlyMap<string, number>): void {
    const before = new Map(this.buildingCounts);
    this.buildingCounts.clear();
    for (const [id, count] of counts) {
      if (Number.isFinite(count) && count > 0) this.buildingCounts.set(id, Math.floor(count));
    }
    for (const id of new Set([...before.keys(), ...this.buildingCounts.keys()])) {
      const now = this.buildingCounts.get(id) ?? 0;
      if (now !== (before.get(id) ?? 0)) {
        this.buildingsVersion++;
        this.log(`economy: ${id} standing ${now}`);
      }
    }
  }

  /** Chain names exercised at least once. */
  exercised(): ReadonlySet<string> {
    return new Set(this.exercisedChains);
  }

  /** Recent events (caller may drain). */
  drainEvents(): string[] {
    const out = [...this.events];
    this.events.length = 0;
    return out;
  }

  /** Record an audit event. */
  private log(message: string): void {
    this.events.push(message);
  }

  /** Mark a production chain as exercised and record it. */
  private exercise(chain: string, detail?: string): void {
    if (!this.exercisedChains.has(chain)) {
      this.exercisedChains.add(chain);
      this.log(`chain exercised: ${chain}${detail ? ` — ${detail}` : ''}`);
    }
  }

  /** Keep the town's goods in the yard and buildings of `keeper` from now on.
   *  Without one (tests of the economy alone) there is room for everything. */
  keepIn(keeper: GoodsKeeper): void {
    this.keeper = keeper;
  }

  /** Have the workshops worked by the people `crews` counts from now on.
   *  Without it (tests of the economy alone) one person is at work in each
   *  building at all hours. */
  staffedBy(crews: Crews): void {
    this.crews = crews;
  }

  /** Have the fields grow by `farming`'s weather and cut by its hands from now
   *  on. Without it (tests of the economy alone) they are an ORDINARY_YEAR's. */
  farmedBy(farming: Farming): void {
    this.farming = farming;
  }

  /** Kilograms everything the town has weighs together. */
  storedKg(): number {
    return this.books.totalKg();
  }

  /** How much of `id` lies in storehouses and cellars, not out in the yard. */
  inStores(id: string): number {
    return this.keeper?.held(id) ?? 0;
  }

  /** Kilograms the stores have room for. */
  freeKg(): number {
    return this.keeper?.freeKg() ?? Infinity;
  }

  /** The ids of the goods in stock. */
  stockIds(): Iterable<string> {
    return this.books.all().keys();
  }

  /** Kilograms of meals in the granary and stores the town can eat when its
   *  food pool runs dry: every edible stock (grain, flour, bread, cheese...). */
  famineFoodKg(): number {
    return mealKgIn(this);
  }

  /** Eat up to `kg` of meals from the granary in a famine, the food that would rot
   *  soonest in `season` first (bread before grain), and return what was
   *  taken. A town with an empty food pool eats its grain before it starves
   *  (manual:a7c2853c: seed 45 starved 46 -> 6 beside 1200-2700 kg of grain). */
  drawFamineFood(kg: number, season: number): number {
    return drawSoonestToRot(this, EDIBLE_IDS, kg, season);
  }

  /** Take up to `quantity` of `id`, an item or the food pool, out of the yard
   *  or, once that has none, off the shelves. Returns how much was taken. */
  withdraw(id: string, quantity: number): number {
    const have = this.books.of(id);
    if (!Number.isFinite(quantity) || quantity <= 0 || have <= 0) return 0;
    const taken = Math.min(have, quantity);
    this.books.enter([[id, have - taken]]);
    return taken;
  }

  /** The one way in for goods: put `quantity` of `id`, an item or the food
   *  pool, in the stores, the store `into` first when one is given. `whenFull`
   *  says what becomes of goods that find no room. Returns how much is in. */
  putBack(id: string, quantity: number, whenFull: WhenFull = 'leave', into?: Entity): number {
    if (!Number.isFinite(quantity) || quantity <= 0 || storedGood(id) === undefined) return 0;
    const kept = this.keeper?.putAway(id, quantity, whenFull, into) ?? quantity;
    this.books.enter([[id, this.books.of(id) + kept]]);
    return kept;
  }

  /** Whether the hearths burn in `season`: winter only. */
  static heatingSeason(season: number): boolean {
    return season === 3;
  }

  /** Advance the economy one game minute. `dayChanged` is true at the first
   *  tick of a new game day (daily consumption, spoilage, growth run then).
   *  `hearthKg` is the firewood burned straight from the store that day; homes
   *  burn their own (home-stock.ts). Without it everyone burns the store's.
   *  `table` is how the town's meals stand. */
  tick(
    tick: number,
    season: number,
    population: number,
    dayChanged: boolean,
    hearthKg: number = population * economyData.consumptionPerPersonPerDay.firewoodKg,
    table: TownTable,
  ): TickSummary {
    const events: string[] = [];

    let foodConsumedCalories = 0;
    let unfedPeople = 0;
    let firewoodConsumedKg = 0;

    if (dayChanged) {
      const dayResult = this.daily(tick, season, population, hearthKg, table);
      foodConsumedCalories = dayResult.foodConsumedCalories;
      unfedPeople = dayResult.unfedPeople;
      firewoodConsumedKg = dayResult.firewoodConsumedKg;
      events.push(...dayResult.events);
    }

    // Continuous per-tick activity.
    this.cutFields(population, table, events);
    this.produce(season, population, table, events);
    this.tendPastures(season, Math.floor(tick / TICKS_PER_YEAR), events);
    this.regenerateSources();

    return {
      foodConsumedCalories,
      unfedPeople,
      firewoodConsumedKg,
      chainsExercised: [],
      events,
    };
  }

  /** Once-per-day: food consumption, firewood (winter), wear, spoilage, field growth. */
  private daily(
    tick: number,
    season: number,
    population: number,
    hearthKg: number,
    table: TownTable,
  ): {
    foodConsumedCalories: number;
    unfedPeople: number;
    firewoodConsumedKg: number;
    events: string[];
  } {
    const events: string[] = [];
    const day = Math.floor(tick / TICKS_PER_DAY);

    // Field growth happens daily.
    this.growFields(day, season, events);

    // Food: the town's calories come from the settlement's food pool (it
    // decides who starves). On top of that, households eat the prepared foods
    // they want (bread, cheese) at the rate in data/tuning.ts; grain, milk and
    // flour stay in store for the mill, the dairy, the bakery and winter fodder.
    // A town short of food has nothing on top: its loaves and cheese are part of
    // the ration (drawFamineFood).
    let foodConsumedCalories = 0;
    const unfedPeople = 0;
    for (const [id, monthly] of this.isShort(table) ? [] : Object.entries(economyData.foodDemandPerPersonPerMonth)) {
      const taken = this.withdraw(id, (population * monthly) / 30);
      const type = ITEM_TYPES.get(id);
      if (taken > 0 && type) foodConsumedCalories += (taken / type.weightKg) * type.calories;
    }

    // Firewood: winter heating (cold months only).
    let firewoodConsumedKg = 0;
    if (EconomySystem.heatingSeason(season) && population > 0) {
      firewoodConsumedKg = this.withdraw('firewood', hearthKg);
      if (firewoodConsumedKg < hearthKg) {
        events.push(`economy: day ${day} — firewood short ${(hearthKg - firewoodConsumedKg).toFixed(1)} kg`);
      }
    }

    // Livestock: wool, milk and eggs, every day (spoilage below eats what is left).
    this.collectAnimalProducts(population);
    if (table.starving()) this.eatHerd();

    // Wear: tools, pottery and remedies are used up.
    this.wear(population, events);

    // Spoilage: food stocks decay, keyed to season; cellars (cold storage) slow it.
    this.spoil(season, events);

    return { foodConsumedCalories, unfedPeople, firewoodConsumedKg, events };
  }

  /** Wear: each person uses up `wearPerPersonPerMonth` of each good (tools,
   *  pottery, remedies). Runs once a day, so a thirtieth per call. Clothing
   *  wears on its wearer instead, who takes a whole new coat out of the store
   *  (coats.ts); its rate here is what the tailor plans for. */
  private wear(population: number, events: string[]): void {
    if (population <= 0) return;
    for (const [id, monthly] of Object.entries(economyData.wearPerPersonPerMonth)) {
      if (id === 'clothing') continue;
      const qty = (population * monthly) / 30;
      if (qty <= 0) continue;
      const taken = this.withdraw(id, qty);
      if (taken > 0) {
        events.push(`economy: wear consumed ${taken.toFixed(3)} kg ${id}`);
      }
    }
  }

  /** Whether a store that keeps goods cold stands. */
  private hasColdStore(): boolean {
    return [...this.buildingCounts.keys()].some(isColdStore);
  }

  /** Whether a cellar chills all the town has: only in a town whose goods lie
   *  nowhere in particular. A keeper knows which goods lie in the cellar. */
  private everythingInCellar(): boolean {
    return this.keeper === null && this.hasColdStore();
  }

  /** Spoilage: each stored food stack decays at its per-season rate. What lies
   *  in a storehouse or cellar rots there (StorageSystem), not here. */
  private spoil(season: number, events: string[]): void {
    const chilled = this.everythingInCellar();
    const left: Array<[id: string, amount: number]> = [];
    let lostKg = 0;
    for (const [id, qty] of this.books.all()) {
      if (storedGood(id)?.mealsSetBy) continue;
      const type = itemType(id);
      const rate = spoilageRatePerTick(id, season);
      if (rate <= 0) continue;
      let effective = rate;
      if (chilled && type.coldStorageMultiplier < 1) {
        effective *= type.coldStorageMultiplier;
      }
      // daily() calls this once per day, so scale the per-tick rate to a day.
      const perDay = effective * TICKS_PER_DAY;
      const before = qty;
      const stored = Math.min(qty, this.inStores(id));
      const after = Math.max(0, stored + (qty - stored) * (1 - perDay));
      lostKg += before - after;
      left.push([id, after]);
    }
    this.books.enter(left);
    if (lostKg > 1e-6) {
      events.push(`economy: spoilage lost ${lostKg.toFixed(3)} kg this day`);
    }
  }

  /** Kilograms that `foodKg` of meals set by, in the yard or in a larder,
   *  loses to rot today: `foodPoolSpoilagePerDay[season]` of it. The food
   *  pool's only sink besides eating, so a glut of harvests decays instead of
   *  piling up. */
  foodPoolSpoilageKg(foodKg: number, season: number): number {
    if (!Number.isFinite(foodKg) || foodKg <= 0) return 0;
    const base = economyData.foodPoolSpoilagePerDay[season] ?? 0;
    const rate = this.everythingInCellar() ? base * economyData.foodPoolCellarMultiplier : base;
    return Math.min(foodKg, foodKg * Math.max(0, rate));
  }

  /** Stock each workshop works up to: `targetMonths` of the town's demand for
   *  its output (winter heating included), never below `minUnits`. A good that
   *  rots is stocked only `shareOfKeeping` of the time it keeps, floor included:
   *  bread is baked days ahead for the mouths there are, and the flour waits
   *  in store (M5: months of loaves rotted, so bread sat at zero most months
   *  and spiked after a crash). Derived from population and building counts
   *  only, so it needs no saved state. */
  private stockTarget(outputId: string, population: number): number {
    return this.stockTargets(this.buildingCounts, population, this.buildingsVersion).get(outputId)!;
  }

  /** `stockTarget` of every recipe's output. */
  private readonly stockTargets = remember(
    (
      _buildingCounts: ReadonlyMap<string, number>,
      population: number,
      _buildingsVersion: number,
    ): ReadonlyMap<string, number> => {
      const monthlyDemand = this.getConsumptionPerMonth(population, true);
      const { targetMonths, minUnits, shareOfKeeping } = economyData.workshopStock;
      return new Map(
        [...this.recipes].map(([outputId, { stockMonths }]) => {
          const months = Math.min(targetMonths, stockMonths, this.keepsMonths(outputId) * shareOfKeeping);
          return [outputId, Math.max((minUnits * months) / targetMonths, (monthlyDemand.get(outputId) ?? 0) * months)];
        }),
      );
    },
  );

  /** How much of `outputId` its workshop works up to today: its stock target,
   *  and of a comfort that goes into another (malt into ale) no more than the
   *  other's store still lacks. */
  private storeWanted(outputId: string, population: number, target = this.stockTarget(outputId, population)): number {
    const next = COMFORT_USES.get(outputId);
    if (next === undefined) return target;
    const lacking = Math.max(0, this.stockTarget(next.outputId, population) - this.getStock(next.outputId));
    return Math.min(target, (lacking * next.inputs.get(outputId)!) / next.outputQuantity);
  }

  /** Months a store of `id` keeps: one over its mean daily spoilage (a cellar
   *  slows it, as in spoil()). Infinity for a good that does not rot. */
  private keepsMonths(id: string): number {
    const type = ITEM_TYPES.get(id);
    if (!type || type.spoilagePerDay.length === 0) return Infinity;
    let perDay = type.spoilagePerDay.reduce((sum, rate) => sum + rate, 0) / type.spoilagePerDay.length;
    if (this.hasColdStore() && type.coldStorageMultiplier < 1) perDay *= type.coldStorageMultiplier;
    return perDay > 0 ? 1 / perDay / DAYS_PER_MONTH : Infinity;
  }

  /** The store of `inputId` the workshops using it will draw: each recipe's
   *  output stock target times its input per unit of output. Null when no
   *  recipe uses it (eggs go to the food store, not a workshop). */
  private inputTarget(inputId: string, population: number): number | null {
    let target: number | null = null;
    for (const [outputId, recipe] of this.recipes) {
      const perUnit = recipe.inputs.get(inputId);
      if (perUnit === undefined) continue;
      // No grain is brought in for ale nobody brews.
      if (recipe.comfort && !this.hasBuilding(recipe.building)) continue;
      target = (target ?? 0) + (this.stockTarget(outputId, population) * perUnit) / recipe.outputQuantity;
    }
    return target;
  }

  /** How many people are at work now in the buildings of kind `typeId`. */
  private crewIn(typeId: string): number {
    return this.crews !== null ? this.crews(typeId) : (this.buildingCounts.get(typeId) ?? 0);
  }

  /** Whether the store has what one batch of `recipe` takes at `efficiency`,
   *  over what is kept back for the town. */
  private hasInputs(recipe: Recipe, population: number, efficiency: number): boolean {
    for (const inputId of recipe.inputs.keys())
      if (!this.hasInput(recipe, inputId, population, efficiency)) return false;
    return true;
  }

  private hasInput(recipe: Recipe, inputId: string, population: number, efficiency: number): boolean {
    return this.books.of(inputId) >= recipe.inputs.get(inputId)! * efficiency + recipe.keepInputPerPerson * population;
  }

  /** Whether a crew would have something to work on: each input lies in store,
   *  or is dug or picked by the crew itself (regenerateSources). */
  private hasWork(recipe: Recipe, population: number): boolean {
    const efficiency = this.toolShare(recipe);
    return [...recipe.inputs.keys()].every(
      (id) =>
        economyData.naturalSources[id]?.building === recipe.building ||
        this.hasInput(recipe, id, population, efficiency),
    );
  }

  /** The kinds of building the town cannot leave empty now, in recipe order:
   *  one of their goods runs short (data/tuning.ts `workshopStock.staffBelow`)
   *  and what it is made of lies in store or is fetched by the crew. */
  shortWorkshops(season: number, population: number, table: TownTable): ReadonlySet<string> {
    const short = new Set<string>();
    for (const { outputId, recipe, target } of this.workingRecipes(
      this.buildingCounts,
      population,
      this.buildingsVersion,
    )) {
      if (recipe.season !== null && recipe.season !== season) continue;
      const wanted = this.storeWanted(outputId, population, target);
      if (this.getStock(outputId) >= wanted * economyData.workshopStock.staffBelow) continue;
      if (this.sparesFood(recipe, table) && this.hasWork(recipe, population)) short.add(recipe.building);
    }
    return short;
  }

  /** A town short of food eats its grain as it is, and malts none it may need. */
  private sparesFood(recipe: Recipe, table: TownTable): boolean {
    return !recipe.spendsFood || (recipe.comfort ? table.hasYearInStore() : !this.isShort(table));
  }

  /** Food is short, or will be once the harvest is in. */
  private isShort(table: TownTable): boolean {
    return table.onRations() || table.leanYearAhead();
  }

  /** The size of a batch: without tools a recipe that needs one makes less. */
  private toolShare(recipe: Recipe): number {
    return recipe.requiresTool && this.books.of('tool') <= 0 ? economyData.toolRequirementMultiplier : 1;
  }

  private produce(season: number, population: number, table: TownTable, events: string[]): void {
    for (const { outputId, recipe, target } of this.workingRecipes(
      this.buildingCounts,
      population,
      this.buildingsVersion,
    )) {
      if (recipe.season !== null && recipe.season !== season) continue;
      // A full store: the workshop idles instead of piling up goods nobody uses.
      if (this.getStock(outputId) >= this.storeWanted(outputId, population, target)) continue;
      const crew = this.crewIn(recipe.building);
      if (crew <= 0) continue;

      const progress = (this.recipeProgress.get(outputId) ?? 0) + crew / recipe.ticksPerBatch;
      const batches = Math.min(Math.floor(progress), MAX_BATCHES_PER_TICK);
      if (batches <= 0) {
        this.recipeProgress.set(outputId, progress);
        continue;
      }
      this.recipeProgress.set(outputId, progress - batches);
      if (!this.sparesFood(recipe, table)) continue;

      let produced = 0;
      for (let b = 0; b < batches; b++) {
        const efficiency = this.toolShare(recipe);
        if (!this.hasInputs(recipe, population, efficiency)) continue;
        // Full stores: nothing heavier is made than what it is made of.
        let addedKg = unitKg(outputId) * recipe.outputQuantity * efficiency;
        for (const [inputId, inputQty] of recipe.inputs) addedKg -= unitKg(inputId) * inputQty * efficiency;
        if (addedKg > 0 && this.freeKg() < addedKg) continue;

        // Consume inputs.
        for (const [inputId, inputQty] of recipe.inputs) {
          this.withdraw(inputId, inputQty * efficiency);
        }

        const outputQty = recipe.outputQuantity * efficiency;
        this.putBack(outputId, outputQty, 'pile');
        produced += outputQty;

        this.exercise(
          `chain: ${Array.from(recipe.inputs.keys()).join('+')}→${outputId}`,
          `batch ${b + 1}/${batches} at ${recipe.building}`,
        );
      }
      if (produced > 0) {
        events.push(`economy: ${recipe.building} produced ${produced.toFixed(2)} ${outputId}`);
      }
    }
  }

  /**
   * Agriculture, once a game day (`day` counts from tick 0): a field is sown
   * in SOWING_MONTH, grows by the day's warmth and water, stands ripe until it
   * is cut (cutFields) or frost takes it, and then lies bare, resting its
   * soil, until the next sowing. Fertility sets the size of the harvest, not
   * how fast the crop ripens.
   */
  private growFields(day: number, season: number, events: string[]): void {
    const dayOfYear = ((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
    const sowingTime = Math.floor(dayOfYear / DAYS_PER_MONTH) === SOWING_MONTH;
    const rest = agricultureData.fallowRestorePerYear / DAYS_PER_YEAR;
    const degreeDays = agricultureData.baseGDDPerDay * this.farming.growthShare(dayOfYear);
    const frost = this.farming.frost(dayOfYear);
    for (const field of this.fields) {
      if (field.crop === null) {
        // Fallow: recover fertility slowly; take it back into the farming
        // year in spring once the soil is good enough.
        field.fertility = Math.min(1, field.fertility + rest);
        if (season === 0 && field.fertility >= agricultureData.replantFertility) {
          field.crop = 'grain';
          field.growth = 0;
          field.plantedDay = null;
        }
        continue;
      }
      if (!fieldSown(field)) {
        // Bare stubble waiting for the sowing month; the soil rests meanwhile.
        field.fertility = Math.min(1, field.fertility + rest);
        if (sowingTime) field.plantedDay = dayOfYear;
        continue;
      }
      const maturity = agricultureData.growingDegreeDaysToMature[field.crop];
      if (!maturity) continue;
      field.growth = Math.min(1, field.growth + degreeDays / maturity);

      // Frost takes a standing crop, ripe or not; none stands into the winter.
      if (season === WINTER || (frost && this.rng.nextBoolean(agricultureData.frostKillChance))) {
        events.push(`economy: frost killed a ${fieldRipe(field) ? 'ripe' : 'growing'} field`);
        clearField(field);
      }
    }
  }

  /** A minute of harvest: whoever is at work on a ripe field cuts it, and the
   *  grain comes in once the field is done. */
  private cutFields(population: number, table: TownTable, events: string[]): void {
    for (let i = 0; i < this.fields.length; i++) {
      const field = this.fields[i];
      if (!fieldRipe(field)) continue;
      field.cutMinutes = Math.min(HARVEST_MINUTES, field.cutMinutes + this.farming.handsOn(i));
      if (field.cutMinutes >= HARVEST_MINUTES) this.bringIn(field, population, table, events);
    }
  }

  /** Bring in the crop of `field`, cut, which then lies bare until the next sowing. */
  private bringIn(field: FieldState, population: number, table: TownTable, events: string[]): void {
    const crop = field.crop!;
    const yieldKg = FIELD_YIELD_KG * field.fertility * table.cropShare();
    // Only what the store will draw before the next harvest is brought in,
    // and what a town short of food will eat of it; the rest is ploughed
    // back, so the soil loses only the share taken.
    const wanted = (tableCropWantedKg(crop, population) ?? this.grainWantedKg(population)) + table.grainWantedKg();
    const takenKg = this.putBack(crop, Math.min(yieldKg, Math.max(0, wanted - this.getStock(crop))));
    const share = yieldKg > 0 ? takenKg / yieldKg : 0;
    field.fertility = Math.max(0, field.fertility - agricultureData.soilDepletionPerHarvest * share);
    clearField(field);
    this.exercise(
      `field→${crop}`,
      `harvested ${takenKg.toFixed(1)} of ${yieldKg.toFixed(1)} kg, fertility ${field.fertility.toFixed(2)}`,
    );
    events.push(`economy: field harvested ${takenKg.toFixed(1)} kg ${crop}`);
    // Soil too poor: go fallow until fertility recovers.
    if (field.fertility < 0.3) {
      field.crop = null;
      events.push(`economy: field went fallow (fertility ${field.fertility.toFixed(2)})`);
    }
  }

  /**
   * Kilograms of grain the store should hold after the harvest: what the mill
   * draws for the town's bread in a year and the herd's winter fodder, times
   * `agriculture.grainMargin` (data/tuning.ts), never
   * below the mill's own stock target. Without it every field was brought in
   * whole, and fields sown for a bigger town filled the granary after a crash
   * (M5 grain "unbounded", docs/devlog/41-balance-50x50.md bug 1).
   */
  private grainWantedKg(population: number): number {
    const millPerYear = (this.getConsumptionPerMonth(population, false).get('grain') ?? 0) * MONTHS_PER_YEAR;
    let fodder = 0;
    for (const pasture of this.pastures) {
      for (const [speciesId, count] of pasture.animals) {
        fodder += count * (livestockData.species.find((s) => s.id === speciesId)?.fodderPerWinter ?? 0);
      }
    }
    const margin = agricultureData.grainMargin;
    return Math.max(this.inputTarget('grain', population) ?? 0, (millPerYear + fodder) * margin);
  }

  /**
   * Spring market: for each species whose product a standing workshop works
   * (milk at the dairy, wool at the tailor) and that the town keeps fewer than
   * a breeding pair of, a herder buys a pair, bartering surplus goods worth
   * their meat (kg for kg). One animal cannot breed, and a trader comes about
   * once in three years, so a town that lost its cows kept a dairy with no
   * milk for a decade (M5 milk and cheese stuck at zero, seed 45 in
   * docs/devlog/41-balance-50x50.md).
   */
  private restockHerds(events: string[]): void {
    for (const species of livestockData.species) {
      if (this.herdCount(species.id) >= 2 || !this.workshopUses(Object.keys(species.yieldPerAnimalPerDay))) continue;
      const price = 2 * species.meatPerSlaughter;
      if (!this.barterSurplus(price)) continue;
      this.addAnimals(species.id, 2);
      events.push(`economy: bartered ${price} kg of surplus goods for a pair of ${species.id} at market`);
    }
  }

  /** Pay `kg` at market out of the barterable goods above BARTER_KEEP_KG, in
   *  stock order, and return true; or take nothing and return false when the
   *  surplus falls short. */
  private barterSurplus(kg: number): boolean {
    const surplus = [...this.getStocks()].filter(([id, qty]) => isBarterable(id) && qty > BARTER_KEEP_KG);
    if (surplus.reduce((sum, [, qty]) => sum + qty - BARTER_KEEP_KG, 0) < kg) return false;
    let owed = kg;
    for (const [id, qty] of surplus) {
      owed -= this.withdraw(id, Math.min(owed, qty - BARTER_KEEP_KG));
      if (owed <= 1e-9) break;
    }
    return true;
  }

  /** Whether a standing workshop takes any of `items` as a recipe input. */
  private workshopUses(items: readonly string[]): boolean {
    for (const recipe of this.recipes.values()) {
      if (!this.hasBuilding(recipe.building)) continue;
      for (const id of items) if (recipe.inputs.has(id)) return true;
    }
    return false;
  }

  /** Livestock: seasonal breeding, winter fodder, products, disease. */
  private tendPastures(season: number, year: number, events: string[]): void {
    const isWinter = season === 3;
    for (const pasture of this.pastures) {
      // Seasonal breeding and production: runs once per season.
      const last = pasture.lastBreedSeason ?? -1;
      if (last !== season) {
        pasture.lastBreedSeason = season;
        if (season === 0 && pasture === this.pastures[0]) this.restockHerds(events);
        for (const species of livestockData.species) {
          const have = pasture.animals.get(species.id) ?? 0;
          if (have < 2) continue; // need a breeding pair
          const max = livestockData.maxAnimalsPerPasture;
          if (have >= max) continue;
          let born = 0;
          for (let i = 0; i < have; i++) {
            if (this.rng.nextBoolean(species.breedChancePerSeason)) born += 1;
          }
          const room = max - have;
          const added = Math.min(born, room);
          if (added > 0) {
            pasture.animals.set(species.id, have + added);
            events.push(`economy: ${added} ${species.id}(s) born`);
          }
        }
        // Products (wool, milk, eggs) are collected daily in collectAnimalProducts.
        const summary = [...pasture.animals.entries()].map(([s, c]) => c + ' ' + s).join(', ');
        this.exercise('pasture→products', `pasture with ${summary}`);
        if (season === 1) this.makeHay(events);
        if (season === 2) this.cullHerd(pasture, events);
      }

      // Winter fodder: every animal needs fodder or it dies. Consumed once per winter.
      if (isWinter && pasture.lastFodderYear !== year) {
        pasture.lastFodderYear = year;
        let fodderNeed = 0;
        for (const [speciesId, count] of pasture.animals) {
          const species = livestockData.species.find((s) => s.id === speciesId);
          if (species) fodderNeed += count * species.fodderPerWinter;
        }
        // Hay first; grain doubles as winter fodder when the hay runs out.
        const hayTaken = this.withdraw('hay', fodderNeed);
        const fodderTaken = hayTaken + this.withdraw('grain', fodderNeed - hayTaken);
        if (fodderTaken < fodderNeed) {
          const shortfallRatio = 1 - fodderTaken / Math.max(fodderNeed, 1);
          for (const [speciesId, count] of [...pasture.animals]) {
            const starve = Math.floor(count * shortfallRatio);
            if (starve > 0) {
              pasture.animals.set(speciesId, count - starve);
              if (pasture.animals.get(speciesId) === 0) pasture.animals.delete(speciesId);
            }
          }
          events.push(`economy: winter fodder short ${(fodderNeed - fodderTaken).toFixed(1)} kg`);
        }
      }
    }
  }

  /** Summer mowing: each pasture tops the hay store up to
   *  `livestock.hayPerPasturePerSummer` kg, so the store stays bounded. Called once
   *  per pasture, so each call adds at most one pasture's share. */
  private makeHay(events: string[]): void {
    const perPasture = livestockData.hayPerPasturePerSummer;
    const target = perPasture * this.pastures.length;
    const mown = Math.min(perPasture, target - this.getStock('hay'));
    if (mown <= 0) return;
    this.putBack('hay', mown);
    events.push(`economy: ${mown.toFixed(0)} kg of hay mown`);
  }

  /** Daily yield of every pasture animal (`yieldPerAnimalPerDay` in data/tuning.ts).
   *  Eggs go into the preserved-food store. */
  private collectAnimalProducts(population: number): void {
    for (const pasture of this.pastures) {
      for (const [speciesId, count] of pasture.animals) {
        const species = livestockData.species.find((s) => s.id === speciesId);
        if (!species) continue;
        for (const [product, perDay] of Object.entries(species.yieldPerAnimalPerDay)) {
          const id = product === 'eggs' ? 'driedFood' : product;
          // Nobody shears or milks for a store the workshops will never draw
          // down: wool from a growing flock had no other sink (docs/devlog/29).
          const cap = this.inputTarget(id, population);
          if (cap !== null && this.getStock(id) >= cap) continue;
          this.putBack(id, count * perDay);
        }
      }
    }
  }

  /** Regenerate natural source stocks (bounded, so logs/ore/clay/herbs stay bounded). */
  private regenerateSources(): void {
    if (!this.logsHauledIn) this.gatherLogs();
    this.ironOreKg = Math.min(100, this.ironOreKg + 0.5);
    this.clayKg = Math.min(200, this.clayKg + 1);
    this.herbsKg = Math.min(50, this.herbsKg + 0.3);
    // Ore, clay and herbs are dug or picked by the crew of the workshop that
    // uses them, up to the stock cap in data/tuning.ts.
    for (const [id, source] of naturalSourceEntries) {
      if (this.getStock(id) >= source.stockCap || this.crewIn(source.building) <= 0) continue;
      const take = Math.min(this.naturalSourceKg(id), 1, source.stockCap - this.getStock(id));
      if (take <= 0) continue;
      this.setNaturalSourceKg(id, this.naturalSourceKg(id) - take);
      this.putBack(id, take);
    }
  }

  /** A town with no forest of its own (no ecology, tests of the economy alone)
   *  gathers logs from an abstract one, up to the stock loggers stop at. */
  private gatherLogs(): void {
    this.forestLogsKg = Math.min(500, this.forestLogsKg + 2);
    const gather = Math.min(this.forestLogsKg, 1);
    if (this.getStock('log') >= simData.logging.stockCap) return;
    this.forestLogsKg -= gather;
    this.putBack('log', gather);
  }

  private naturalSourceKg(id: string): number {
    if (id === 'ironOre') return this.ironOreKg;
    if (id === 'clay') return this.clayKg;
    if (id === 'herbs') return this.herbsKg;
    return 0;
  }

  private setNaturalSourceKg(id: string, kg: number): void {
    if (id === 'ironOre') this.ironOreKg = kg;
    else if (id === 'clay') this.clayKg = kg;
    else if (id === 'herbs') this.herbsKg = kg;
  }

  /** Autumn slaughter: each species above the breeding stock is culled down to
   *  it before winter fodder is due, for meat (dried) and leather. */
  private cullHerd(pasture: PastureState, events: string[]): void {
    const keep = livestockData.cullAbovePerSpecies;
    for (const [speciesId, count] of [...pasture.animals]) {
      if (count <= keep) continue;
      const species = livestockData.species.find((s) => s.id === speciesId);
      const culled = count - keep;
      pasture.animals.set(speciesId, keep);
      this.putBack('driedFood', culled * (species?.meatPerSlaughter ?? 0));
      this.putBack('leather', culled * (species?.leatherPerSlaughter ?? 0));
      events.push(`economy: autumn cull of ${culled} ${speciesId}`);
    }
  }

  /** A starving town's day: one animal for meat, of the kind that feeds the
   *  town least alive, so the milk goes last. */
  private eatHerd(): void {
    const feeds = (s: SimLivestock['species'][number]): number =>
      Object.entries(s.yieldPerAnimalPerDay).reduce(
        (sum, [id, perDay]) => sum + (ITEM_TYPES.get(id)?.calories ?? 0) * perDay,
        0,
      );
    const [next] = livestockData.species
      .filter((s) => this.herdCount(s.id) > 0)
      .sort((a, b) => feeds(a) - feeds(b) || b.meatPerSlaughter - a.meatPerSlaughter);
    if (next) this.slaughter(next.id, 1);
  }

  slaughter(speciesId: string, count: number): number {
    if (!Number.isFinite(count) || count <= 0) return 0;
    let killed = 0;
    for (const pasture of this.pastures) {
      const have = pasture.animals.get(speciesId) ?? 0;
      if (have === 0) continue;
      const take = Math.min(count - killed, have);
      if (take <= 0) continue;
      pasture.animals.set(speciesId, have - take);
      if (pasture.animals.get(speciesId) === 0) pasture.animals.delete(speciesId);
      killed += take;
      const species = livestockData.species.find((s) => s.id === speciesId);
      const meat = species ? take * species.meatPerSlaughter : take * 2;
      this.putBack('driedFood', meat);
      this.log(`economy: slaughtered ${take} ${speciesId} → ${meat} kg meat`);
      if (killed >= count) break;
    }
    return killed;
  }

  /** Add animals to a pasture (migrant livestock, trader livestock). */
  addAnimals(speciesId: string, count: number): void {
    if (!Number.isFinite(count) || count <= 0) return;
    let remaining = count;
    for (const pasture of this.pastures) {
      const max = livestockData.maxAnimalsPerPasture;
      const have = [...pasture.animals.values()].reduce((a, b) => a + b, 0);
      const room = max - have;
      if (room <= 0) continue;
      const add = Math.min(remaining, room);
      pasture.animals.set(speciesId, (pasture.animals.get(speciesId) ?? 0) + add);
      remaining -= add;
      if (remaining <= 0) break;
    }
    if (remaining > 0 && this.pastures.length > 0) {
      // Overflow into the first pasture even over cap (migrant herds).
      const first = this.pastures[0];
      first.animals.set(speciesId, (first.animals.get(speciesId) ?? 0) + remaining);
    }
    this.log(`economy: ${count} ${speciesId} added to pastures`);
  }
  /** Remove `count` animals from pastures, proportionally across species.
   *  Removes at most `count` (and at most every animal that exists).
   */
  removeAnimals(count: number): void {
    if (!Number.isFinite(count) || count <= 0) return;
    let remaining = Math.floor(count);
    for (const pasture of this.pastures) {
      if (remaining <= 0) break;
      const total = [...pasture.animals.values()].reduce((a, b) => a + b, 0);
      if (total === 0) continue;
      // How many animals this pasture contributes, capped by what is left to
      // remove. Using a fixed per-pasture target keeps the proportional shares
      // from being skewed by a shrinking `remaining`.
      const toRemoveHere = Math.min(remaining, total);
      let removedHere = 0;
      for (const [speciesId, have] of [...pasture.animals.entries()]) {
        if (removedHere >= toRemoveHere) break;
        const remove = Math.floor((have / total) * toRemoveHere);
        if (remove <= 0) continue;
        const newCount = have - remove;
        if (newCount <= 0) pasture.animals.delete(speciesId);
        else pasture.animals.set(speciesId, newCount);
        removedHere += remove;
      }
      // Mop up rounding residue within this pasture: one animal at a time from
      // any species that still has animals, until the pasture's target is met.
      for (const [speciesId] of [...pasture.animals.entries()]) {
        if (removedHere >= toRemoveHere) break;
        const cur = pasture.animals.get(speciesId);
        if (cur === undefined || cur <= 0) continue;
        pasture.animals.set(speciesId, cur - 1);
        if (pasture.animals.get(speciesId) === 0) pasture.animals.delete(speciesId);
        removedHere += 1;
      }
      remaining -= removedHere;
    }
  }

  /** Every field, in creation order: crop (null = fallow), growth 0..1,
   *  fertility. Copies; pure read. */
  getFields(): ReadonlyArray<Readonly<FieldState>> {
    return this.fields.map((f) => ({ ...f }));
  }

  /** Create a field (council build-field / assign-farming). */
  addField(crop: string | null = 'grain'): void {
    this.fields.push({
      crop,
      growth: 0,
      fertility: 0.6 + this.rng.nextFloat() * 0.4,
      plantedDay: null,
      cutMinutes: 0,
    });
    this.log(`economy: field created (${crop ?? 'fallow'})`);
  }

  /** Have field i grow `crops[i]` from the next sowing on (crops.ts
   *  planSowing). A change of crop rests the soil; a field that is sown or
   *  fallow keeps what it has. */
  assignCrops(crops: readonly (string | null)[]): void {
    this.fields.forEach((field, i) => {
      const crop = crops[i] ?? null;
      if (crop === null || field.crop === null || crop === field.crop || fieldSown(field)) return;
      field.crop = crop;
      field.fertility = Math.min(1, field.fertility + agricultureData.rotationRestore);
    });
  }

  /** Create a pasture (council build-pasture). */
  addPasture(): void {
    this.pastures.push({ animals: new Map(), lastBreedSeason: null, lastFodderYear: null });
    this.log('economy: pasture created');
  }

  /** Plant a fallow field (respects planting windows). `month` is 0..11. */
  plantField(fieldIndex: number, crop: string, month: number): boolean {
    const field = this.fields[fieldIndex];
    if (!field || field.crop !== null) return false;
    const window = agricultureData.plantingWindow[crop];
    if (!window || !window.includes(month)) return false;
    field.crop = crop;
    field.growth = 0;
    field.plantedDay = month * DAYS_PER_MONTH;
    return true;
  }

  /** Travelling trader: monthly arrival roll; on arrival, barter goods. */
  traderVisit(season: number): boolean {
    const seasonName = ['Spring', 'Summer', 'Autumn', 'Winter'][season] ?? 'Spring';
    const chance = traderData.arrivalChancePerMonth[seasonName] ?? 0;
    if (!this.rng.nextBoolean(chance)) return false;

    const bonus =
      traderData.riverBonus * this.rng.nextFloat() +
      traderData.roadBonus * this.rng.nextFloat() +
      traderData.reputationWeight * this.reputation;
    if (!this.rng.nextBoolean(Math.min(0.9, chance + bonus * 0.2))) return false;

    // The trader brings a small selection of goods.
    const brought: string[] = [];
    // A trader who hears the town lacks a breeding pair of some species always
    // brings animals; otherwise each good is a 40% chance.
    const lacksPair = this.herdCount(this.scarcestSpecies()) < 2;
    for (const good of traderData.goods) {
      const roll = this.rng.nextBoolean(0.4);
      if (roll || (good === 'livestock' && lacksPair)) {
        if (good === 'seeds') this.putBack('grain', 40);
        else if (good === 'livestock') this.addAnimals(this.scarcestSpecies(), 4);
        else if (good === 'rareTools') this.putBack('tool', 2);
        brought.push(good);
      }
    }
    // Town barters away a portion of surplus non-essential stock.
    let barteredKg = 0;
    for (const [id, qty] of this.getStocks()) {
      if (qty > BARTER_KEEP_KG && isBarterable(id)) {
        const give = qty * 0.05;
        this.withdraw(id, give);
        barteredKg += give;
      }
    }
    this.exercise('trader', `brought ${brought.join(', ')}`);
    this.reputation = Math.min(1, this.reputation + 0.05);
    this.log(`economy: trader arrived (season ${seasonName}), bartered ${barteredKg.toFixed(1)} kg`);
    return true;
  }

  /** The species with the fewest head across every pasture (data order breaks
   *  ties). A trader sells what the town lacks: a species that wolves or
   *  disease took below a breeding pair can only come back this way. */
  private scarcestSpecies(): string {
    let best = livestockData.species[0].id;
    for (const species of livestockData.species) {
      if (this.herdCount(species.id) < this.herdCount(best)) best = species.id;
    }
    return best;
  }

  /** Head of `speciesId` across every pasture. */
  private herdCount(speciesId: string): number {
    let total = 0;
    for (const pasture of this.pastures) total += pasture.animals.get(speciesId) ?? 0;
    return total;
  }

  /** Migrant group admitted: adds grain/tools and a disease risk.
   *  Returns true if disease was introduced. */
  admitMigrants(count: number): boolean {
    if (!Number.isFinite(count) || count <= 0) return false;
    const broughtDisease = this.rng.nextBoolean(migrantData.diseaseChance);
    this.putBack('grain', count * 10);
    if (this.rng.nextBoolean(0.5)) this.putBack('tool', 1);
    this.exercise('migrant', `${count} newcomer(s)`);
    this.log(`economy: ${count} migrant(s) admitted; disease=${broughtDisease}`);
    return broughtDisease;
  }

  /** Adjust reputation (council decisions, disasters, trader visits). */
  adjustReputation(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this.reputation = Math.min(1, Math.max(0, this.reputation + delta));
  }

  /** Theoretical production rate per month (kg) for each recipe output, based on
   *  the number of active buildings. Actual output is limited by input stock. */
  getProductionPerMonth(): Map<string, number> {
    const out = new Map<string, number>();
    const ticksPerMonth = TICKS_PER_DAY * 30;
    for (const [outputId, recipe] of this.recipes) {
      const count = this.buildingCounts.get(recipe.building) ?? 0;
      if (count <= 0) continue;
      const type = ITEM_TYPES.get(outputId);
      const kgPerUnit = type ? type.weightKg : 1;
      const perMonth = ((recipe.outputQuantity * count) / recipe.ticksPerBatch) * ticksPerMonth * kgPerUnit;
      out.set(outputId, (out.get(outputId) ?? 0) + perMonth);
    }
    // Fields with a crop: one harvest of FIELD_YIELD_KG × fertility a year
    // (sown once, in SOWING_MONTH), spread over the year's months.
    for (const field of this.fields) {
      if (field.crop === null || !agricultureData.growingDegreeDaysToMature[field.crop]) continue;
      out.set(field.crop, (out.get(field.crop) ?? 0) + (FIELD_YIELD_KG * field.fertility) / MONTHS_PER_YEAR);
    }
    return out;
  }

  /** Estimated consumption rate per month for the goods the town uses up:
   *  firewood (winter heating), wear on tools, clothing, pottery and remedies,
   *  the prepared foods households want, and, for each standing workshop, the
   *  inputs it needs to meet that demand for its output (a smithy covering
   *  tool wear needs iron; a bloomery making that iron needs ore and charcoal). */
  getConsumptionPerMonth(population: number, isWinter: boolean): Map<string, number> {
    const out = new Map<string, number>();
    if (population <= 0) return out;
    const add = (id: string, qty: number): void => {
      if (qty > 0) out.set(id, (out.get(id) ?? 0) + qty);
    };
    if (isWinter) {
      add('firewood', population * economyData.consumptionPerPersonPerDay.firewoodKg * 30);
    }
    for (const [id, monthly] of Object.entries(economyData.wearPerPersonPerMonth)) add(id, population * monthly);
    for (const [id, monthly] of Object.entries(economyData.foodDemandPerPersonPerMonth)) add(id, population * monthly);
    // Only a tavern pours ale (tavern.ts): without one nobody asks for any.
    if (this.hasBuilding('tavern')) add('ale', aleWantedPerMonth(population));
    // Walk down each chain from the finished goods; a recipe is visited once
    // per pass, and a pass per recipe reaches the deepest chain.
    const derived = new Set<string>();
    for (let pass = 0; pass < this.recipes.size; pass++) {
      for (const [outputId, recipe] of this.recipes) {
        if (derived.has(outputId) || !this.hasBuilding(recipe.building)) continue;
        const demand = out.get(outputId) ?? 0;
        if (demand <= 0) continue;
        derived.add(outputId);
        for (const [inputId, qty] of recipe.inputs) add(inputId, (demand / recipe.outputQuantity) * qty);
      }
    }
    return out;
  }

  /** Full serialisable state. */
  getState(): EconomyState {
    return {
      stocks: [...this.getStocks()],
      buildingCounts: [...this.buildingCounts],
      recipeProgress: [...this.recipeProgress],
      fields: [...this.fields],
      pastures: this.pastures.map((p) => ({
        animals: new Map(p.animals),
        lastBreedSeason: p.lastBreedSeason,
        lastFodderYear: p.lastFodderYear,
      })),
      forestLogsKg: this.forestLogsKg,
      ironOreKg: this.ironOreKg,
      clayKg: this.clayKg,
      herbsKg: this.herbsKg,
      reputation: this.reputation,
      rng: this.rng.getState(),
      exercisedChains: [...this.exercisedChains],
    };
  }

  /** Restore state produced by getState(). Rejects invalid state. */
  setState(state: EconomyState): void {
    if (!state || typeof state !== 'object') {
      throw new RangeError('economy.setState: state must be an object');
    }

    // Parse and validate everything before mutating, so a rejected restore
    // leaves the economy completely untouched.
    const stocks = new Map<string, number>();
    for (const entry of readStateList<unknown>(state.stocks, 'stocks')) {
      const [id, qty] = readStateEntry(entry, 'stocks');
      if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) {
        throw new RangeError(`economy.setState: invalid stock ${JSON.stringify([id, qty])}`);
      }
      if (storedGood(id) === undefined) {
        throw new RangeError(`economy.setState: unknown stock item ${JSON.stringify(id)}`);
      }
      if (qty > 0) stocks.set(id, qty);
    }

    const buildingCounts = new Map<string, number>();
    for (const entry of readStateList<unknown>(state.buildingCounts, 'buildingCounts')) {
      const [id, n] = readStateEntry(entry, 'buildingCounts');
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
        throw new RangeError(`economy.setState: invalid building count ${JSON.stringify([id, n])}`);
      }
      if (n > 0) buildingCounts.set(id, n);
    }

    const recipeProgress = new Map<string, number>();
    for (const entry of readStateList<unknown>(state.recipeProgress, 'recipeProgress')) {
      const [id, p] = readStateEntry(entry, 'recipeProgress');
      if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) {
        throw new RangeError(`economy.setState: invalid recipe progress ${JSON.stringify([id, p])}`);
      }
      if (!this.recipes.has(id)) {
        throw new RangeError(`economy.setState: unknown recipe progress ${JSON.stringify(id)}`);
      }
      recipeProgress.set(id, p);
    }

    const fields: FieldState[] = [];
    if (!Array.isArray(state.fields)) {
      throw new RangeError(`economy.setState: fields must be an array, got ${safeString(state.fields)}`);
    }
    for (const f of state.fields) {
      if (!f || typeof f !== 'object') {
        throw new RangeError(`economy.setState: invalid field ${JSON.stringify(f)}`);
      }
      if (f.crop !== null && typeof f.crop !== 'string') {
        throw new RangeError(`economy.setState: invalid field crop ${JSON.stringify(f.crop)}`);
      }
      if (f.crop !== null && !ITEM_TYPES.has(f.crop)) {
        throw new RangeError(`economy.setState: unknown field crop ${JSON.stringify(f.crop)}`);
      }
      if (typeof f.growth !== 'number' || !Number.isFinite(f.growth) || f.growth < 0 || f.growth > 1) {
        throw new RangeError(`economy.setState: invalid field growth ${JSON.stringify(f.growth)}`);
      }
      if (typeof f.fertility !== 'number' || !Number.isFinite(f.fertility) || f.fertility < 0 || f.fertility > 1) {
        throw new RangeError(`economy.setState: invalid field fertility ${JSON.stringify(f.fertility)}`);
      }
      if (
        f.plantedDay !== null &&
        (typeof f.plantedDay !== 'number' || !Number.isFinite(f.plantedDay) || f.plantedDay < 0)
      ) {
        throw new RangeError(`economy.setState: invalid field plantedDay ${JSON.stringify(f.plantedDay)}`);
      }
      const cutMinutes: unknown = f.cutMinutes === undefined ? 0 : f.cutMinutes;
      if (typeof cutMinutes !== 'number' || !(cutMinutes >= 0 && cutMinutes <= HARVEST_MINUTES)) {
        throw new RangeError(`economy.setState: invalid field cutMinutes ${JSON.stringify(cutMinutes)}`);
      }
      fields.push({
        crop: f.crop,
        growth: f.growth,
        fertility: f.fertility,
        plantedDay: f.plantedDay,
        cutMinutes,
      });
    }

    const pastures: PastureState[] = [];
    for (const p of readStateList<PastureState>(state.pastures, 'pastures')) {
      if (!p || typeof p !== 'object') {
        throw new RangeError(`economy.setState: invalid pasture ${JSON.stringify(p)}`);
      }
      const animals = new Map<string, number>();
      const rawAnimals = p.animals;
      let animalEntries: Iterable<[string, unknown]>;
      if (rawAnimals === null || rawAnimals === undefined) {
        animalEntries = [];
      } else if (
        typeof rawAnimals !== 'object' ||
        typeof (rawAnimals as Iterable<unknown>)[Symbol.iterator] !== 'function'
      ) {
        throw new RangeError(`economy.setState: invalid pasture animals ${safeString(rawAnimals)}`);
      } else {
        animalEntries = rawAnimals as Iterable<[string, unknown]>;
      }
      for (const entry of animalEntries) {
        if (!Array.isArray(entry)) {
          throw new RangeError(`economy.setState: invalid pasture animals entry ${safeString(entry)}`);
        }
        const [id, count] = entry;
        if (
          typeof id !== 'string' ||
          typeof count !== 'number' ||
          !Number.isFinite(count) ||
          count < 0 ||
          !Number.isInteger(count)
        ) {
          throw new RangeError(`economy.setState: invalid animal count ${JSON.stringify([id, count])}`);
        }
        const species = livestockData.species.find((s) => s.id === id);
        if (!species) {
          throw new RangeError(`economy.setState: unknown pasture species ${JSON.stringify(id)}`);
        }
        animals.set(id, count);
      }
      if (
        p.lastBreedSeason !== null &&
        (typeof p.lastBreedSeason !== 'number' || !Number.isFinite(p.lastBreedSeason) || p.lastBreedSeason < 0)
      ) {
        throw new RangeError(`economy.setState: invalid pasture lastBreedSeason ${JSON.stringify(p.lastBreedSeason)}`);
      }
      if (
        p.lastFodderYear !== null &&
        p.lastFodderYear !== undefined &&
        (typeof p.lastFodderYear !== 'number' ||
          !Number.isFinite(p.lastFodderYear) ||
          !Number.isInteger(p.lastFodderYear) ||
          p.lastFodderYear < 0)
      ) {
        throw new RangeError(`economy.setState: invalid pasture lastFodderYear ${JSON.stringify(p.lastFodderYear)}`);
      }
      pastures.push({ animals, lastBreedSeason: p.lastBreedSeason, lastFodderYear: p.lastFodderYear ?? null });
    }

    const forestLogsKg = this.validatedNaturalSourceStock(state.forestLogsKg, 'forestLogsKg');
    const ironOreKg = this.validatedNaturalSourceStock(state.ironOreKg, 'ironOreKg');
    const clayKg = this.validatedNaturalSourceStock(state.clayKg, 'clayKg');
    const herbsKg = this.validatedNaturalSourceStock(state.herbsKg, 'herbsKg');

    const reputation = state.reputation === undefined ? 1 : this.validatedReputation(state.reputation);

    const exercisedChains = new Set<string>();
    for (const c of readStateList<string>(state.exercisedChains, 'exercisedChains')) {
      if (typeof c !== 'string') {
        throw new RangeError(`economy.setState: invalid exercised chain ${JSON.stringify(c)}`);
      }
      exercisedChains.add(c);
    }

    const rng = state.rng ? Xoshiro128StarStar.validateState(state.rng) : null;

    // All validation passed; commit. The class fields are `readonly`, so
    // clear-and-repopulate instead of reassignment.
    this.books.enter([...GOODS.map((id) => [id, 0] as const), ...stocks]);
    this.buildingCounts.clear();
    for (const [id, n] of buildingCounts) this.buildingCounts.set(id, n);
    this.buildingsVersion++;
    this.recipeProgress.clear();
    for (const [id, p] of recipeProgress) this.recipeProgress.set(id, p);
    this.fields.length = 0;
    for (const f of fields) this.fields.push(f);
    this.pastures.length = 0;
    for (const p of pastures) this.pastures.push(p);
    this.forestLogsKg = forestLogsKg;
    this.ironOreKg = ironOreKg;
    this.clayKg = clayKg;
    this.herbsKg = herbsKg;
    this.reputation = reputation;
    this.exercisedChains.clear();
    for (const c of exercisedChains) this.exercisedChains.add(c);
    if (rng) this.rng.setState(rng);
  }

  private validatedNaturalSourceStock(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`economy.setState: invalid natural source stock ${name} ${JSON.stringify(value)}`);
    }
    return value;
  }

  private validatedReputation(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new RangeError(`economy.setState: invalid reputation ${JSON.stringify(value)}`);
    }
    return value;
  }
}
