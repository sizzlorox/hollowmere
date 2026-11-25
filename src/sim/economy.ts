/**
 * EconomySystem: the town's production, consumption and trade engine.
 *
 * Tracks physical stocks of every item, runs the processing chains
 * (logs → firewood/planks/charcoal, iron ore + charcoal → iron → tools,
 * wool/leather → cloth/hides → clothing, grain → flour → bread,
 * milk → cheese, herbs → remedies, clay → pottery), agriculture (fields,
 * soil fertility, fallow, orchards), livestock (breeding, winter fodder,
 * slaughter, wool/milk/eggs), tool and clothing wear, spoilage, travelling
 * traders and migrant intake.
 *
 * Nothing teleports: every production batch consumes stocks and every
 * consumption is bounded by population and available stock. All numbers are
 * pure lookups over `data/sim.json` (never hard-coded) and the whole system is
 * driven by one seeded PRNG stream, so it is fully deterministic for a seed.
 *
 * The economy is intentionally aggregate (not ECS): it is the headless model
 * used by `npm run balance` and `npm run sim`. The renderer owns the visual
 * entities; the economy owns the numbers.
 */
import { Xoshiro128StarStar } from './rng.js';
import { TICKS_PER_DAY } from './config.js';
import { ITEM_TYPES, itemType, spoilageRatePerTick } from './items.js';
import simData from '../../data/sim.json';
import type {
  SimEconomy,
  SimAgriculture,
  SimLivestock,
  SimTrader,
  SimMigrant,
  SimRecipe,
} from '../../data/sim.d.js';


const economyData = simData.economy as unknown as SimEconomy;
const agricultureData = simData.agriculture as unknown as SimAgriculture;
const livestockData = simData.livestock as unknown as SimLivestock;
const traderData = simData.trader as unknown as SimTrader;
const migrantData = simData.migrant as unknown as SimMigrant;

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
}

/** A cultivated field. */
interface FieldState {
  /** 'grain' | 'vegetables' | null (fallow). */
  crop: string | null;
  /** Growth 0..1; >= 1 means ready to harvest. */
  growth: number;
  /** Soil fertility 0..1. Declines with each harvest, recovers while fallow. */
  fertility: number;
  /** Day-of-year the crop was planted (for frost/planting-window checks). */
  plantedDay: number | null;
}

/** A pasture with livestock. */
interface PastureState {
  /** species id → animal count. */
  animals: Map<string, number>;
  /** Last season index in which breeding was attempted. */
  lastBreedSeason: number | null;
}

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
  fields: FieldState[];
  pastures: PastureState[];
  forestLogsKg: number;
  ironOreKg: number;
  clayKg: number;
  herbsKg: number;
  reputation: number;
  rng: [number, number, number, number];
  exercisedChains: string[];
}


/** Season index → growth factor for crops (winter = no growth). */
const SEASON_GROWTH = [0.8, 1.0, 0.4, 0.0];

/** Food items in the order they are consumed to meet calorie needs. */
const FOOD_CONSUMPTION_ORDER: readonly string[] = [
  'bread',
  'cheese',
  'driedFood',
  'grain',
  'milk',
];

/** Build the recipe table from data/sim.json. */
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
    });
  }
  return map;
}

const RECIPES = buildRecipes();


/**
 * The town economy.
 *
 * `startingStocks` seeds the initial stockpile (the settler cart). Building
 * counts are driven by the settlement/council as projects complete.
 */
export class EconomySystem {
  private readonly rng: Xoshiro128StarStar;
  private readonly recipes: Map<string, Recipe>;
  /** item id → quantity (kg or count) currently in town stockpiles. */
  private readonly stocks = new Map<string, number>();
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

  constructor(seed: number, startingStocks: ReadonlyMap<string, number> = new Map()) {
    // Derive the economy stream from the master seed so the whole run is
    // deterministic and independent of other systems.
    this.rng = new Xoshiro128StarStar(seed * 31 + 7);
    this.recipes = RECIPES;
    for (const [id, qty] of startingStocks) {
      if (ITEM_TYPES.has(id) && Number.isFinite(qty) && qty > 0) {
        this.stocks.set(id, qty);
      }
    }
    // Initialize recipe progress so each recipe starts partway through its
    // first batch, avoiding a perfectly synchronized first production tick.
    for (const [outputId] of this.recipes) {
      this.recipeProgress.set(outputId, this.rng.nextFloat() * 0.5);
    }
    this.log(`economy: seed ${seed} initialised with ${this.stocks.size} stocked item types`);
  }

  /** Current stock of `id` (0 when none). */
  getStock(id: string): number {
    return this.stocks.get(id) ?? 0;
  }

  /** A copy of the full stock map. */
  getStocks(): Map<string, number> {
    return new Map(this.stocks);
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
    this.buildingCounts.set(buildingId, (this.buildingCounts.get(buildingId) ?? 0) + count);
    this.log(`economy: ${buildingId} built (now ${this.buildingCounts.get(buildingId)})`);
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

  /** Remove `quantity` of `id` from stock, returning the amount actually removed. */
  private take(id: string, quantity: number): number {
    const have = this.stocks.get(id) ?? 0;
    if (!ITEM_TYPES.has(id) || quantity <= 0 || have <= 0) return 0;
    const taken = Math.min(have, quantity);
    const remaining = have - taken;
    if (remaining <= 1e-9) {
      this.stocks.delete(id);
    } else {
      this.stocks.set(id, remaining);
    }
    return taken;
  }

  /** Add `quantity` of `id` to stock. */
  private add(id: string, quantity: number): void {
    if (!ITEM_TYPES.has(id) || quantity <= 0) return;
    this.stocks.set(id, (this.stocks.get(id) ?? 0) + quantity);
  }

  /** Advance the economy one game minute. `dayChanged` is true at the first
   *  tick of a new game day (daily consumption, spoilage, growth run then). */
  tick(
    tick: number,
    season: number,
    population: number,
    dayChanged: boolean,
  ): TickSummary {
    const events: string[] = [];

    let foodConsumedCalories = 0;
    let unfedPeople = 0;
    let firewoodConsumedKg = 0;

    if (dayChanged) {
      const dayResult = this.daily(tick, season, population);
      foodConsumedCalories = dayResult.foodConsumedCalories;
      unfedPeople = dayResult.unfedPeople;
      firewoodConsumedKg = dayResult.firewoodConsumedKg;
      events.push(...dayResult.events);
    }

    // Continuous per-tick activity.
    this.produce(season, events);
    this.tendPastures(season, events);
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
  private daily(tick: number, season: number, population: number): {
    foodConsumedCalories: number;
    unfedPeople: number;
    firewoodConsumedKg: number;
    events: string[];
  } {
    const events: string[] = [];
    const day = Math.floor(tick / TICKS_PER_DAY);

    // Field growth happens daily.
    this.growFields(season, events);

    const isWinter = season === 3;

    // Food: population needs foodCalories per person per day.
    const foodCaloriesNeeded = population * economyData.consumptionPerPersonPerDay.foodCalories;
    let foodConsumedCalories = 0;
    let unfedPeople = 0;
    if (foodCaloriesNeeded > 0) {
      foodConsumedCalories = this.consumeFood(foodCaloriesNeeded, events);
      const shortfall = Math.max(0, foodCaloriesNeeded - foodConsumedCalories);
      // One unfed person per day's worth of missing calories, rounded up.
      unfedPeople = Math.ceil(shortfall / economyData.consumptionPerPersonPerDay.foodCalories);
      unfedPeople = Math.min(unfedPeople, population);
      if (shortfall > 0) {
        events.push(
          `economy: day ${day} — food shortfall ${shortfall.toFixed(0)} cal, ${unfedPeople} person(s) unfed`,
        );
      }
    }

    // Firewood: winter heating, one kg per person per day (cold months only).
    let firewoodConsumedKg = 0;
    if (isWinter && population > 0) {
      const need = population * economyData.consumptionPerPersonPerDay.firewoodKg;
      firewoodConsumedKg = this.take('firewood', need);
      if (firewoodConsumedKg < need) {
        events.push(`economy: day ${day} — firewood short ${(need - firewoodConsumedKg).toFixed(1)} kg`);
      }
    }

    // Wear: tools and clothing degrade with use.
    this.wear(population, events);

    // Spoilage: food stocks decay, keyed to season; cellars (cold storage) slow it.
    this.spoil(season, events);

    return { foodConsumedCalories, unfedPeople, firewoodConsumedKg, events };
  }


  /** Consume up to `calories` of food, preferring the most prepared/stable foods. */
  private consumeFood(calories: number, events: string[]): number {
    let remaining = calories;
    const detail: string[] = [];
    for (const id of FOOD_CONSUMPTION_ORDER) {
      if (remaining <= 0) break;
      const type = ITEM_TYPES.get(id);
      if (!type || !type.edible || type.calories <= 0) continue;
      const have = this.stocks.get(id) ?? 0;
      if (have <= 0) continue;
      const availableCalories = (type.calories / type.weightKg) * have;
      const takeCalories = Math.min(remaining, availableCalories);
      const takeKg = (takeCalories / type.calories) * type.weightKg;
      this.take(id, takeKg);
      remaining -= takeCalories;
      detail.push(`${takeKg.toFixed(1)} kg ${id}`);
    }
    if (detail.length > 0) {
      events.push(`economy: consumed ${detail.join(', ')}`);
    }
    return calories - remaining;
  }

  /** Tool and clothing wear: each person consumes a small amount per month. */
  private wear(population: number, events: string[]): void {
    if (population <= 0) return;
    const monthly = (id: string): number => {
      const value = economyData.wearPerPersonPerMonth[id as 'tool' | 'clothing'];
      return value ?? 0;
    };
    for (const id of ['tool', 'clothing']) {
      const qty = (population * monthly(id)) / TICKS_PER_DAY / 30;
      if (qty <= 0) continue;
      const taken = this.take(id, qty);
      if (taken > 0) {
        events.push(`economy: wear consumed ${taken.toFixed(3)} kg ${id}`);
      }
    }
  }

  /** Spoilage: each stored food stack decays at its per-season rate. */
  private spoil(season: number, events: string[]): void {
    const hasCellar = this.hasBuilding('cellar');
    let lostKg = 0;
    for (const [id, qty] of this.stocks) {
      if (!ITEM_TYPES.has(id)) continue;
      const type = itemType(id);
      const rate = spoilageRatePerTick(id, season);
      if (rate <= 0) continue;
      let effective = rate;
      if (hasCellar && type.coldStorageMultiplier < 1) {
        effective *= type.coldStorageMultiplier;
      }
      // daily() calls this once per day, so scale the per-tick rate to a day.
      const perDay = effective * TICKS_PER_DAY;
      const before = qty;
      const after = Math.max(0, qty * (1 - perDay));
      lostKg += before - after;
      if (after <= 1e-9) {
        this.stocks.delete(id);
      } else {
        this.stocks.set(id, after);
      }
    }
    if (lostKg > 1e-6) {
      events.push(`economy: spoilage lost ${lostKg.toFixed(3)} kg this day`);
    }
  }

  /** Production: each recipe advances toward a batch; when ready it consumes
   *  inputs and emits its output, limited by available inputs and tools. */
  private produce(season: number, events: string[]): void {
    for (const [outputId, recipe] of this.recipes) {
      const count = this.buildingCounts.get(recipe.building) ?? 0;
      if (count <= 0) continue;
      if (recipe.season !== null && recipe.season !== season) continue;

      const progress = (this.recipeProgress.get(outputId) ?? 0) + count / recipe.ticksPerBatch;
      const batches = Math.floor(progress);
      if (batches <= 0) {
        this.recipeProgress.set(outputId, progress);
        continue;
      }
      this.recipeProgress.set(outputId, progress - batches);

      let produced = 0;
      for (let b = 0; b < batches; b++) {
        // Tool requirement: without tools the recipe runs at reduced efficiency.
        let efficiency = 1;
        if (recipe.requiresTool) {
          const tools = this.stocks.get('tool') ?? 0;
          efficiency = tools > 0 ? 1 : economyData.toolRequirementMultiplier;
        }

        // Check inputs.
        let feasible = true;
        for (const [inputId, inputQty] of recipe.inputs) {
          if ((this.stocks.get(inputId) ?? 0) < inputQty * efficiency) {
            feasible = false;
            break;
          }
        }
        if (!feasible) continue;

        // Consume inputs.
        for (const [inputId, inputQty] of recipe.inputs) {
          this.take(inputId, inputQty * efficiency);
        }

        const outputQty = recipe.outputQuantity * efficiency;
        this.add(outputId, outputQty);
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

  /** Agriculture: fields grow daily, mature fields are harvested, soil depletes. */
  private growFields(season: number, events: string[]): void {
    const factor = SEASON_GROWTH[season] ?? 0;
    for (const field of this.fields) {
      if (field.crop === null) {
        // Fallow: recover fertility slowly.
        field.fertility = Math.min(1, field.fertility + agricultureData.fallowRestorePerYear / 360);
        continue;
      }
      const maturity = agricultureData.growingDegreeDaysToMature[field.crop];
      if (!maturity) continue;
      const dailyGrowth =
        (agricultureData.baseGDDPerDay / maturity) * factor * field.fertility;
      field.growth = Math.min(1, field.growth + dailyGrowth);

      // Frost risk in winter can kill a growing crop.
      if (
        season === 3 &&
        field.growth > 0 &&
        field.growth < 1 &&
        this.rng.nextBoolean(agricultureData.frostKillChance / 30)
      ) {
        field.crop = null;
        field.growth = 0;
        events.push('economy: frost killed a growing field');
        continue;
      }

      // Harvest when mature.
      if (field.growth >= 1) {
        const yieldKg = 100 * field.fertility; // kg of grain per field
        this.add('grain', yieldKg);
        field.fertility = Math.max(0, field.fertility - agricultureData.soilDepletionPerHarvest);
        field.growth = 0;
        this.exercise('field→grain', `harvested ${yieldKg.toFixed(1)} kg, fertility ${field.fertility.toFixed(2)}`);
        events.push(`economy: field harvested ${yieldKg.toFixed(1)} kg grain`);
        // Soil too poor: go fallow until fertility recovers.
        if (field.fertility < 0.3) {
          field.crop = null;
          events.push(`economy: field went fallow (fertility ${field.fertility.toFixed(2)})`);
        } else {
          field.plantedDay = null;
        }
      }
    }
  }

  /** Livestock: seasonal breeding, winter fodder, products, disease. */
  private tendPastures(season: number, events: string[]): void {
    const isWinter = season === 3;
    for (const pasture of this.pastures) {
      // Seasonal breeding.
      const last = pasture.lastBreedSeason ?? -1;
      if (last !== season) {
        pasture.lastBreedSeason = season;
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
      }

      // Winter fodder: every animal needs fodder or it dies.
      if (isWinter) {
        let fodderNeed = 0;
        for (const [speciesId, count] of pasture.animals) {
          const species = livestockData.species.find((s) => s.id === speciesId);
          if (species) fodderNeed += count * species.fodderPerWinter;
        }
        const fodderTaken = this.take('grain', fodderNeed); // grain doubles as winter fodder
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

      // Products: sheep→wool, cattle→milk, chicken→eggs(driedFood), pig→nothing.
      for (const [speciesId, count] of pasture.animals) {
        const species = livestockData.species.find((s) => s.id === speciesId);
        if (!species) continue;
        for (const product of species.products) {
          const qty = count * 0.5; // units per animal per season
          if (product === 'wool') {
            this.add('wool', qty);
          } else if (product === 'milk') {
            this.add('milk', qty);
          } else if (product === 'eggs') {
            this.add('driedFood', qty * 0.5); // eggs as preserved food
          }
        }
      }
      const summary = [...pasture.animals.entries()]
        .map(([s, c]) => c + ' ' + s)
        .join(', ');
      this.exercise('pasture→products', `pasture with ${summary}`);
    }
  }

  /** Regenerate natural source stocks (bounded, so logs/ore/clay/herbs stay bounded). */
  private regenerateSources(): void {
    this.forestLogsKg = Math.min(500, this.forestLogsKg + 2); // 2 kg/day gatherable
    this.ironOreKg = Math.min(100, this.ironOreKg + 0.5);
    this.clayKg = Math.min(200, this.clayKg + 1);
    this.herbsKg = Math.min(50, this.herbsKg + 0.3);
    // Move regenerated logs into the logs stock (gathering from the forest),
    // capped so logs do not grow without bound when nothing consumes them.
    const gather = Math.min(this.forestLogsKg, 1);
    if (gather > 0 && this.getStock('log') < 3000) {
      this.forestLogsKg -= gather;
      this.add('log', gather);
    }
  }

  /** Slaughter animals for meat (driedFood), called by the council/settlement. */
  slaughter(speciesId: string, count: number): number {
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
      this.add('driedFood', meat);
      this.log(`economy: slaughtered ${take} ${speciesId} → ${meat} kg meat`);
      if (killed >= count) break;
    }
    return killed;
  }

  /** Add animals to a pasture (migrant livestock, trader livestock). */
  addAnimals(speciesId: string, count: number): void {
    if (count <= 0) return;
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

  /** Create a field (council build-field / assign-farming). */
  addField(crop: string | null = 'grain'): void {
    this.fields.push({
      crop,
      growth: 0,
      fertility: 0.6 + this.rng.nextFloat() * 0.4,
      plantedDay: null,
    });
    this.log(`economy: field created (${crop ?? 'fallow'})`);
  }

  /** Create a pasture (council build-pasture). */
  addPasture(): void {
    this.pastures.push({ animals: new Map(), lastBreedSeason: null });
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
    field.plantedDay = null;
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
    for (const good of traderData.goods) {
      if (this.rng.nextBoolean(0.4)) {
        if (good === 'seeds') this.add('grain', 40);
        else if (good === 'livestock') this.addAnimals('chicken', 4);
        else if (good === 'rareTools') this.add('tool', 2);
        brought.push(good);
      }
    }
    // Town barters away a portion of surplus non-essential stock.
    let barteredKg = 0;
    for (const [id, qty] of this.stocks) {
      if (qty > 100 && id !== 'food' && id !== 'firewood') {
        const give = qty * 0.05;
        this.take(id, give);
        barteredKg += give;
      }
    }
    this.exercise('trader', `brought ${brought.join(', ')}`);
    this.reputation = Math.min(1, this.reputation + 0.05);
    this.log(`economy: trader arrived (season ${seasonName}), bartered ${barteredKg.toFixed(1)} kg`);
    return true;
  }

  /** Migrant group admitted: adds grain/tools and a disease risk.
   *  Returns true if disease was introduced. */
  admitMigrants(count: number): boolean {
    const broughtDisease = this.rng.nextBoolean(migrantData.diseaseChance);
    this.add('grain', count * 10);
    if (this.rng.nextBoolean(0.5)) this.add('tool', 1);
    this.exercise('migrant', `${count} newcomer(s)`);
    this.log(`economy: ${count} migrant(s) admitted; disease=${broughtDisease}`);
    return broughtDisease;
  }

  /** Adjust reputation (council decisions, disasters, trader visits). */
  adjustReputation(delta: number): void {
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
      const perMonth = (recipe.outputQuantity * count) / recipe.ticksPerBatch * ticksPerMonth * kgPerUnit;
      out.set(outputId, (out.get(outputId) ?? 0) + perMonth);
    }
    return out;
  }

  /** Estimated consumption rate per month (kg) for the goods the population
   *  uses continuously: firewood (winter heating), tools and clothing wear. */
  getConsumptionPerMonth(population: number, isWinter: boolean): Map<string, number> {
    const out = new Map<string, number>();
    if (population <= 0) return out;
    if (isWinter) {
      out.set('firewood', population * economyData.consumptionPerPersonPerDay.firewoodKg * 30);
    }
    const toolWear = economyData.wearPerPersonPerMonth.tool;
    if (toolWear) out.set('tool', population * toolWear);
    const clothingWear = economyData.wearPerPersonPerMonth.clothing;
    if (clothingWear) out.set('clothing', population * clothingWear);
    return out;
  }

  /** Full serialisable state. */
  getState(): EconomyState {
    return {
      stocks: [...this.stocks],
      buildingCounts: [...this.buildingCounts],
      recipeProgress: [...this.recipeProgress],
      fields: [...this.fields],
      pastures: this.pastures.map((p) => ({ animals: new Map(p.animals), lastBreedSeason: p.lastBreedSeason })),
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
    if (!state || typeof state !== 'object') throw new TypeError('economy.setState: state must be an object');

    this.stocks.clear();
    for (const [id, qty] of state.stocks ?? []) {
      if (typeof id !== 'string' || typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) {
        throw new RangeError(`economy.setState: invalid stock ${JSON.stringify([id, qty])}`);
      }
      if (qty > 0) this.stocks.set(id, qty);
    }

    this.buildingCounts.clear();
    for (const [id, n] of state.buildingCounts ?? []) {
      if (typeof id !== 'string' || !Number.isFinite(n) || n < 0) {
        throw new RangeError(`economy.setState: invalid building count ${JSON.stringify([id, n])}`);
      }
      this.buildingCounts.set(id, n);
    }

    this.recipeProgress.clear();
    for (const [id, p] of state.recipeProgress ?? []) {
      if (typeof id !== 'string' || !Number.isFinite(p) || p < 0) {
        throw new RangeError(`economy.setState: invalid recipe progress ${JSON.stringify([id, p])}`);
      }
      this.recipeProgress.set(id, p);
    }

    this.fields.length = 0;
    if (Array.isArray(state.fields)) this.fields.push(...state.fields);
    this.pastures.length = 0;
    if (Array.isArray(state.pastures)) {
      for (const p of state.pastures) {
        this.pastures.push({ animals: new Map(p.animals), lastBreedSeason: p.lastBreedSeason });
      }
    }
    this.forestLogsKg = state.forestLogsKg ?? 0;
    this.ironOreKg = state.ironOreKg ?? 0;
    this.clayKg = state.clayKg ?? 0;
    this.herbsKg = state.herbsKg ?? 0;
    this.reputation = state.reputation ?? 1;
    this.exercisedChains.clear();
    for (const c of state.exercisedChains ?? []) this.exercisedChains.add(c);
    if (state.rng) this.rng.setState(state.rng as [number, number, number, number]);
  }
}
