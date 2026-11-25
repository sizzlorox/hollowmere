/**
 * Economy system: all production chains, agriculture, livestock, spoilage,
 * traders and migrants.
 *
 * Runs one game day per `advanceDay()`. Tracks physical stocks of every item
 * type; nothing is created or consumed except through a logged chain, and
 * production is limited by on-hand inputs, so chains stall when inputs run out
 * and resume when they replenish.
 *
 * Everything scales with population (production capacity and consumption), so
 * stocks stay bounded across a run: consumption grows with the town and trader
 * visits export surplus. The economy runs in parallel to the aggregate
 * `Settlement`: it reads population, farms and houses from the town board but
 * never mutates settlement state. Population changes (migrants) are decisions
 * logged to the audit, not applied to the settlement here.
 *
 * Deterministic: one xoshiro128** stream per economy, all arithmetic plain.
 */

import { Xoshiro128StarStar } from './rng.js';
import { ITEM_TYPES, spoilageRatePerTick } from './items.js';
import { TICKS_PER_DAY } from './config.js';
import simData from '../../data/sim.json';
import type { SimEconomy } from '../../data/sim.d.js';
import type { TownBoardKnowledge } from './council.js';

const DAYS_PER_YEAR = 360;
const SEASON_DAYS = 90;
const BASE_POPULATION = 8;
const ZERO = 1e-9;

const economyData = simData.economy as unknown as SimEconomy;
const settlementData = simData.settlement as unknown as {
  readonly houseCapacity: number;
  readonly foodPerPersonPerDay: number;
  readonly farmYieldPerYear: number;
};
const climateData = simData.climate as unknown as {
  readonly temperatureAnnualMean: number;
  readonly temperatureAnnualAmplitude: number;
  readonly temperaturePeakDay: number;
};

interface EconomyContext {
  readonly tick: number;
  readonly year: number;
  readonly month: number;
  readonly season: number;
  readonly dayOfYear: number;
  readonly population: number;
  readonly farms: number;
  readonly houses: number;
  readonly food: number;
}

interface ClimateLike {
  readonly temperature: number;
  readonly dayOfYear: number;
  readonly lastFrost: number | null;
  readonly firstFrost: number | null;
}

interface Recipe {
  readonly id: string;
  readonly inputs: ReadonlyMap<string, number>;
  readonly outputs: ReadonlyMap<string, number>;
  /** Annual output at base population (8), scaled by population/8 per day. */
  readonly basePerYear: number;
  readonly unlockPopulation: number;
}

function recipe(
  id: string,
  inputs: ReadonlyArray<[string, number]>,
  outputs: ReadonlyArray<[string, number]>,
  basePerYear: number,
  unlockPopulation: number,
): Recipe {
  return {
    id,
    inputs: new Map(inputs),
    outputs: new Map(outputs),
    basePerYear,
    unlockPopulation,
  };
}

/** Processing chains. Rates come from `data/sim.json` (`economy.workshops`);
 *  unlock thresholds are game design. */
const RECIPES: ReadonlyArray<Recipe> = Object.freeze([
  // logs: gathered from the forest (wild felling) and the forester
  recipe('logging-logs', [], [['log', 1]], 260, 8),
  recipe('forester-logs', [], [['log', 1]], 40, 12),
  // logs -> firewood / planks / charcoal
  recipe('woodcutter-firewood', [['log', 2]], [['firewood', 1]], 90, 8),
  recipe('woodcutter-planks', [['log', 1]], [['plank', 1]], 45, 12),
  recipe('woodcutter-charcoal', [['log', 1]], [['charcoal', 1]], 20, 15),
  // stone / iron ore
  recipe('quarry-stone', [], [['stone', 1]], 60, 15),
  recipe('mine-iron-ore', [], [['ironOre', 1]], 25, 20),
  // grain -> flour -> bread
  recipe('mill-flour', [['grain', 1.1]], [['flour', 1]], 200, 18),
  recipe('bakery-bread', [['flour', 0.9]], [['bread', 1]], 180, 22),
  // iron ore + charcoal -> iron -> tools
  recipe('smithy-iron', [['ironOre', 2], ['charcoal', 1]], [['iron', 1]], 30, 25),
  recipe('smithy-tool', [['iron', 1], ['charcoal', 0.5]], [['tool', 1]], 40, 25),
  // wool -> cloth -> clothing ; hide -> leather -> clothing
  recipe('tailor-cloth', [['wool', 2]], [['cloth', 1]], 60, 28),
  recipe('tailor-clothing-cloth', [['cloth', 1.5]], [['clothing', 1]], 40, 30),
  recipe('tailor-leather', [['hide', 2]], [['leather', 1]], 30, 28),
  recipe('tailor-clothing-leather', [['leather', 1]], [['clothing', 1]], 20, 30),
  // clay -> pottery
  recipe('potter-pottery', [['clay', 2]], [['pottery', 1]], 40, 30),
  // herbs -> remedies
  recipe('herbalist-remedy', [['herbs', 3]], [['remedies', 1]], 40, 24),
  // milk -> cheese
  recipe('dairy-cheese', [['milk', 10]], [['cheese', 1]], 50, 32),
  // game -> dried food
  recipe('smokehouse-dried', [['game', 2]], [['driedFood', 1]], 40, 20),
]);

/** Gathering sources: always on once the town exists, per year. */
const GATHERING: ReadonlyArray<{ readonly id: string; readonly item: string; readonly basePerYear: number }> = Object.freeze([
  { id: 'gather-game', item: 'game', basePerYear: economyData.gathering.gamePerHunterPerYear },
  { id: 'gather-fish', item: 'fish', basePerYear: economyData.gathering.fishPerFisherPerYear },
  { id: 'gather-herbs', item: 'herbs', basePerYear: economyData.gathering.herbsPerForagerPerYear },
  { id: 'gather-wild-food', item: 'wildFood', basePerYear: economyData.gathering.wildFoodPerForagerPerYear },
  { id: 'gather-clay', item: 'clay', basePerYear: economyData.gathering.clayPerPitPerYear },
]);

/** Food eaten in preference order: preserved/cooked first, raw staples last. */
const FOOD_PREFERENCE: ReadonlyArray<string> = Object.freeze([
  'bread',
  'driedFood',
  'cheese',
  'game',
  'fish',
  'fruit',
  'eggs',
  'milk',
  'flour',
  'grain',
  'wildFood',
]);

const PLANTING_START = economyData.agriculture.plantingWindowStartMonth;
const PLANTING_END = economyData.agriculture.plantingWindowEndMonth;
const HARVEST_MONTH = economyData.agriculture.harvestMonth;
const GRAIN_GDD_TARGET = economyData.agriculture.grainGddTarget; // growing-degree-days for a grain field to mature

interface Field {
  fertility: number; // 0..1
  crop: 'fallow' | 'grain' | 'orchard';
  growth: number; // 0..1
  failed: boolean;
  plantedYear: number;
}

interface Livestock {
  sheep: number;
  cows: number;
  chickens: number;
  cattle: number;
}

export interface ResourceLedger {
  readonly itemId: string;
  readonly quantity: number;
}

export interface ChainRecord {
  readonly chain: string;
  readonly produced: number;
  readonly consumed: number;
  readonly exercised: boolean;
}

export interface MigrantRecord {
  readonly year: number;
  readonly groupSize: number;
  readonly accepted: boolean;
  readonly reasons: ReadonlyArray<string>;
}

export interface TraderRecord {
  readonly year: number;
  readonly month: number;
  readonly arrived: boolean;
  readonly exchanged: ReadonlyArray<string>;
}

export interface EconomyYearlyRecord {
  readonly year: number;
  readonly population: number;
  readonly stocks: ReadonlyArray<ResourceLedger>;
  readonly production: ReadonlyArray<{ readonly chain: string; readonly quantity: number }>;
  readonly consumption: ReadonlyArray<{ readonly chain: string; readonly quantity: number }>;
  readonly chainsExercised: ReadonlyArray<string>;
  readonly migrants: ReadonlyArray<MigrantRecord>;
  readonly traders: ReadonlyArray<TraderRecord>;
}

export interface EconomyAudit {
  readonly chainsExercised: ReadonlyArray<string>;
  readonly chainProduction: ReadonlyMap<string, number>;
  readonly chainConsumption: ReadonlyMap<string, number>;
  readonly stockMin: ReadonlyMap<string, number>;
  readonly stockMax: ReadonlyMap<string, number>;
  readonly stockFinal: ReadonlyMap<string, number>;
  readonly zeroTouching: ReadonlyArray<string>;
  readonly unbounded: ReadonlyArray<string>;
  readonly migrants: ReadonlyArray<MigrantRecord>;
  readonly traders: ReadonlyArray<TraderRecord>;
  readonly yearly: ReadonlyArray<EconomyYearlyRecord>;
}

/**
 * One town economy. Constructed with a seed and the council (used for migrant
 * and trader verdicts so the council is the single source of those decisions).
 */
export class EconomySystem {
  private readonly council: { evaluateMigrants(count: number, board: TownBoardKnowledge): { accept: boolean; reasons: string[] } };
  private readonly rng: Xoshiro128StarStar;
  /** itemId -> quantity (units). */
  private readonly stocks = new Map<string, number>();
  /** Recipe ids unlocked so far (by population threshold). */
  private readonly unlocked = new Set<string>();
  private readonly fields: Field[] = [];
  private livestock: Livestock = { sheep: 0, cows: 0, chickens: 0, cattle: 0 };
  private pastureUnlocked = false;
  /** Last month / year processed, to detect boundaries. */
  private lastMonth: number;
  private lastYear: number;
  /** Trader reputation, 0..1, rises with successful barter. */
  private reputation = 0.5;

  // Audit accumulators.
  private readonly chainProduction = new Map<string, number>();
  private readonly chainConsumption = new Map<string, number>();
  private readonly chainsExercised = new Set<string>();
  private readonly stockMin = new Map<string, number>();
  private readonly stockMax = new Map<string, number>();
  private readonly yearly: EconomyYearlyRecord[] = [];
  private readonly migrants: MigrantRecord[] = [];
  private readonly traders: TraderRecord[] = [];
  private yearlyMigrants: MigrantRecord[] = [];
  private yearlyTraders: TraderRecord[] = [];

  constructor(
    seed: number,
    council: { evaluateMigrants(count: number, board: TownBoardKnowledge): { accept: boolean; reasons: string[] } },
  ) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      throw new RangeError(`economy: seed must be a finite non-negative integer, got ${seed}`);
    }
    this.council = council;
    this.rng = new Xoshiro128StarStar(seed);
    this.lastMonth = -1;
    this.lastYear = -1;
  }

  /** Read-only stock quantity for an item (0 when absent). */
  stock(itemId: string): number {
    return this.stocks.get(itemId) ?? 0;
  }

  /** All stocks as a read-only array. */
  stocksLedger(): ReadonlyArray<ResourceLedger> {
    const out: ResourceLedger[] = [];
    for (const [itemId, quantity] of this.stocks) {
      out.push({ itemId, quantity });
    }
    out.sort((a, b) => a.itemId.localeCompare(b.itemId));
    return out;
  }

  /** Workshops unlocked so far. */
  unlockedWorkshops(): ReadonlySet<string> {
    return new Set(this.unlocked);
  }

  /**
   * Advance one game day. `context` comes from the town board; `climate` is the
   * current day's climate snapshot (optional: a default temperature curve is
   * used when absent).
   */
  advanceDay(context: EconomyContext, climate?: ClimateLike): void {
    const scale = Math.max(context.population, 1) / BASE_POPULATION;
    const temp = this.temperature(context, climate);
    const season = context.season;

    this.unlockWorkshops(context.population);
    this.syncFields(context.farms);

    // 1. Production chains (limited by on-hand inputs).
    this.produceDay(scale);
    // 2. Gathering (game, fish, herbs, wild food, clay).
    this.gatherDay(scale);
    // 3. Consumption by the population (food, firewood, tools, clothing).
    this.consumeDay(context);
    // 4. Spoilage by item and season.
    this.spoilageDay(season);
    // 5. Agriculture: planting, growth, frost/pest, harvest.
    this.agricultureDay(context, temp, scale);
    this.trackStocks();

    // Month boundary: traders.
    if (context.month !== this.lastMonth) {
      this.lastMonth = context.month;
      this.traderDay(context);
    }
    // Year boundary: livestock, migrants, yearly snapshot.
    if (context.year !== this.lastYear) {
      this.lastYear = context.year;
      this.livestockYear(scale);
      this.migrantYear(context);
      this.flushYear(context);
    }
  }

  // ---- production ---------------------------------------------------------
  private produceDay(scale: number): void {
    for (const recipe of RECIPES) {
      if (!this.unlocked.has(recipe.id)) continue;
      let capacity = (recipe.basePerYear / DAYS_PER_YEAR) * scale;
      capacity *= 0.9 + 0.2 * this.rng.nextFloat();
      if (capacity <= 0) continue;

      let maxOut = capacity;
      for (const [input, perUnit] of recipe.inputs) {
        const avail = this.stocks.get(input) ?? 0;
        const limited = avail / perUnit;
        if (limited < maxOut) maxOut = limited;
      }
      if (maxOut <= ZERO) continue;

      for (const [input, perUnit] of recipe.inputs) {
        this.stocks.set(input, (this.stocks.get(input) ?? 0) - maxOut * perUnit);
      }
      for (const [output, perUnit] of recipe.outputs) {
        this.stocks.set(output, (this.stocks.get(output) ?? 0) + maxOut * perUnit);
      }
      this.chainProduction.set(recipe.id, (this.chainProduction.get(recipe.id) ?? 0) + maxOut);
      this.chainsExercised.add(recipe.id);
    }
  }

  private gatherDay(scale: number): void {
    for (const source of GATHERING) {
      const amount = (source.basePerYear / DAYS_PER_YEAR) * scale;
      if (amount <= 0) continue;
      this.stocks.set(source.item, (this.stocks.get(source.item) ?? 0) + amount);
      this.chainProduction.set(source.id, (this.chainProduction.get(source.id) ?? 0) + amount);
      this.chainsExercised.add(source.id);
    }
  }

  // ---- consumption --------------------------------------------------------

  private consumeDay(context: EconomyContext): void {
    // Food: population demand, drawn from the most preserved stock first.
    let remaining = context.population * settlementData.foodPerPersonPerDay;
    for (const id of FOOD_PREFERENCE) {
      if (remaining <= ZERO) break;
      const have = this.stocks.get(id) ?? 0;
      const take = Math.min(have, remaining);
      if (take > 0) {
        this.stocks.set(id, have - take);
        remaining -= take;
        this.chainConsumption.set('food-consumption', (this.chainConsumption.get('food-consumption') ?? 0) + take);
        this.chainsExercised.add('food-consumption');
      }
    }

    // Firewood: seasonal per-person need.
    const firewoodNeed =
      context.population * economyData.consumption.firewoodKgPerPersonPerDay[Math.max(0, Math.min(3, context.season))];
    const haveFirewood = this.stocks.get('firewood') ?? 0;
    const takeFirewood = Math.min(haveFirewood, firewoodNeed);
    if (takeFirewood > 0) {
      this.stocks.set('firewood', haveFirewood - takeFirewood);
      this.chainConsumption.set('firewood-consumption', (this.chainConsumption.get('firewood-consumption') ?? 0) + takeFirewood);
      this.chainsExercised.add('firewood-consumption');
    }

    // Tool wear: replacements per person per year.
    const toolNeed =
      (context.population * economyData.consumption.toolReplacementsPerPersonPerYear) / DAYS_PER_YEAR;
    const takeTool = this.deduct('tool', toolNeed);
    if (takeTool > 0) {
      this.chainConsumption.set('tool-wear', (this.chainConsumption.get('tool-wear') ?? 0) + takeTool);
      this.chainsExercised.add('tool-wear');
    }

    // Clothing wear: replacements per person per year.
    const clothingNeed =
      (context.population * economyData.consumption.clothingReplacementsPerPersonPerYear) / DAYS_PER_YEAR;
    const takeClothing = this.deduct('clothing', clothingNeed);
    if (takeClothing > 0) {
      this.chainConsumption.set('clothing-wear', (this.chainConsumption.get('clothing-wear') ?? 0) + takeClothing);
      this.chainsExercised.add('clothing-wear');
    }
  }

  private deduct(itemId: string, need: number): number {
    const have = this.stocks.get(itemId) ?? 0;
    const take = Math.min(have, need);
    if (take > 0) {
      this.stocks.set(itemId, have - take);
    }
    return take;
  }

  // ---- spoilage -----------------------------------------------------------

  private spoilageDay(season: number): void {
    for (const [itemId, quantity] of this.stocks) {
      if (!ITEM_TYPES.has(itemId)) continue;
      const rate = spoilageRatePerTick(itemId, season) * TICKS_PER_DAY; // per day
      const loss = quantity * rate;
      if (loss > ZERO) {
        this.stocks.set(itemId, quantity - loss);
        this.chainConsumption.set(`spoilage-${itemId}`, (this.chainConsumption.get(`spoilage-${itemId}`) ?? 0) + loss);
      }
      if (this.stocks.get(itemId) ?? 0 <= ZERO) {
        this.stocks.delete(itemId);
      }
    }
  }

  // ---- agriculture --------------------------------------------------------

  private agricultureDay(context: EconomyContext, temp: number, scale: number): void {
    const growingDegreeBase = economyData.agriculture.growingDegreeBase;

    for (const field of this.fields) {
      if (field.crop === 'fallow') {
        if (
          context.month >= PLANTING_START &&
          context.month <= PLANTING_END &&
          field.fertility >= economyData.agriculture.minFertilityForYield &&
          this.rng.nextFloat() < 0.5
        ) {
          const seedCost = 1;
          const haveGrain = this.stocks.get('grain') ?? 0;
          // The first planting uses the settlers' seed grain (brought with the
          // cart); every later planting draws seed from the previous harvest, so
          // a town that eats its seed grain cannot re-sow until it acquires more.
          const isFirstPlanting = field.plantedYear === -1;
          if (isFirstPlanting || haveGrain >= seedCost) {
            if (!isFirstPlanting) {
              this.stocks.set('grain', haveGrain - seedCost);
            }
            field.crop = 'grain';
            field.growth = 0;
            field.failed = false;
            field.plantedYear = context.year;
            this.chainConsumption.set('agriculture-seed', (this.chainConsumption.get('agriculture-seed') ?? 0) + seedCost);
          }
        }
        continue;
      }

      if (field.crop === 'grain' && !field.failed) {
        // Daily growth from growing-degree-days.
        const gdd = Math.max(0, temp - growingDegreeBase);
        field.growth += gdd / GRAIN_GDD_TARGET;
        // Frost kills a growing crop.
        if (temp <= 0 && this.rng.nextFloat() < economyData.agriculture.frostKillChance) {
          field.failed = true;
        }
        // Harvest month.
        if (context.month === HARVEST_MONTH) {
          this.harvestField(field, context, scale);
        }
      }

      if (field.crop === 'orchard') {
        field.growth += 1 / (economyData.agriculture.orchardYearsToMature * DAYS_PER_YEAR);
        if (context.month === HARVEST_MONTH && field.growth >= 1) {
          const fruit = economyData.agriculture.orchardFruitPerYear * scale;
          this.stocks.set('fruit', (this.stocks.get('fruit') ?? 0) + fruit);
          this.chainProduction.set('orchard-fruit', (this.chainProduction.get('orchard-fruit') ?? 0) + fruit);
          this.chainsExercised.add('orchard-fruit');
        }
      }
    }

    // Annual blight / pest check at the start of the growing season.
    if (context.month === PLANTING_START && context.dayOfYear < 14) {
      for (const field of this.fields) {
        if (field.crop === 'grain' && !field.failed) {
          if (this.rng.nextFloat() < economyData.agriculture.blightChancePerYear) {
            field.failed = true;
          }
          if (this.rng.nextFloat() < economyData.agriculture.pestChancePerYear) {
            field.failed = true;
          }
        }
      }
    }
  }

  private harvestField(field: Field, context: EconomyContext, scale: number): void {
    if (field.growth < 1 || field.failed) {
      field.crop = 'fallow';
      field.growth = 0;
      field.failed = false;
      field.plantedYear = -1;
      // A failed crop still depletes the soil slightly.
      field.fertility = Math.max(0, field.fertility - economyData.agriculture.soilDepletionPerCrop * 0.5);
      return;
    }
    const yieldFactor = 0.8 + 0.4 * this.rng.nextFloat();
    const moistureFactor = 0.9 + 0.2 * Math.sin((context.dayOfYear / DAYS_PER_YEAR) * 2 * Math.PI);
    const yieldAmount =
      settlementData.farmYieldPerYear * field.fertility * yieldFactor * moistureFactor * scale;
    this.stocks.set('grain', (this.stocks.get('grain') ?? 0) + yieldAmount);
    this.chainProduction.set('agriculture-grain', (this.chainProduction.get('agriculture-grain') ?? 0) + yieldAmount);
    this.chainsExercised.add('agriculture-grain');
    field.fertility = Math.max(0, field.fertility - economyData.agriculture.soilDepletionPerCrop);
    field.crop = 'fallow';
    field.growth = 0;
    field.failed = false;
    field.plantedYear = -1;
  }

  // ---- livestock ----------------------------------------------------------

  private livestockYear(scale: number): void {
    if (!this.pastureUnlocked) return;
    const total = this.livestock.sheep + this.livestock.cows + this.livestock.chickens + this.livestock.cattle;

    // Breeding.
    for (const species of ['sheep', 'cows', 'chickens', 'cattle'] as const) {
      if (this.rng.nextFloat() < economyData.livestock.breedChancePerYear) {
        if (
          total < economyData.livestock.maxPastureAnimals &&
          this.livestock[species] < economyData.livestock.maxPastureAnimals
        ) {
          this.livestock[species] += 1;
        }
      }
    }
    const total2 = this.livestock.sheep + this.livestock.cows + this.livestock.chickens + this.livestock.cattle;

    // Winter fodder (grain).
    const fodderNeed = total2 * economyData.livestock.fodderPerAnimalPerWinterDay * SEASON_DAYS;
    const haveGrain = this.stocks.get('grain') ?? 0;
    const takeFodder = Math.min(haveGrain, fodderNeed);
    this.stocks.set('grain', haveGrain - takeFodder);
    this.chainConsumption.set('livestock-fodder', (this.chainConsumption.get('livestock-fodder') ?? 0) + takeFodder);
    this.chainsExercised.add('livestock-fodder');
    if (takeFodder < fodderNeed * 0.5) {
      // Starve a share of the herd when fodder is scarce.
      const lost = Math.floor(total2 * 0.25);
      this.cullAnimals(lost);
    }

    // Production.
    this.stocks.set('wool', (this.stocks.get('wool') ?? 0) + this.livestock.sheep * economyData.livestock.woolPerSheepPerYear * scale);
    this.stocks.set('milk', (this.stocks.get('milk') ?? 0) + this.livestock.cows * economyData.livestock.milkPerCowPerYear * scale);
    this.stocks.set('eggs', (this.stocks.get('eggs') ?? 0) + this.livestock.chickens * economyData.livestock.eggsPerChickenPerYear * scale);
    this.chainProduction.set('livestock-wool', (this.chainProduction.get('livestock-wool') ?? 0) + this.livestock.sheep * economyData.livestock.woolPerSheepPerYear * scale);
    this.chainProduction.set('livestock-milk', (this.chainProduction.get('livestock-milk') ?? 0) + this.livestock.cows * economyData.livestock.milkPerCowPerYear * scale);
    this.chainProduction.set('livestock-eggs', (this.chainProduction.get('livestock-eggs') ?? 0) + this.livestock.chickens * economyData.livestock.eggsPerChickenPerYear * scale);
    this.chainsExercised.add('livestock-wool');
    this.chainsExercised.add('livestock-milk');
    this.chainsExercised.add('livestock-eggs');

    // Slaughter cattle/sheep for meat.
    const slaughterCount = Math.floor(this.livestock.cattle * 0.2);
    const meat = slaughterCount * economyData.livestock.slaughterMeatPerAnimal;
    const hide = slaughterCount * economyData.livestock.hidePerAnimal;
    this.cullAnimals(slaughterCount);
    this.stocks.set('game', (this.stocks.get('game') ?? 0) + meat);
    this.stocks.set('hide', (this.stocks.get('hide') ?? 0) + hide);
    this.chainProduction.set('livestock-slaughter', (this.chainProduction.get('livestock-slaughter') ?? 0) + meat);
    this.chainProduction.set('livestock-hide', (this.chainProduction.get('livestock-hide') ?? 0) + hide);
    this.chainsExercised.add('livestock-slaughter');
    this.chainsExercised.add('livestock-hide');

    // Disease.
    if (this.rng.nextFloat() < economyData.livestock.diseaseChancePerYear) {
      const lost = Math.floor(total2 * 0.3);
      this.cullAnimals(lost);
      this.chainConsumption.set('livestock-disease', (this.chainConsumption.get('livestock-disease') ?? 0) + lost);
      this.chainsExercised.add('livestock-disease');
    }
  }

  private cullAnimals(count: number): void {
    const order: Array<keyof Livestock> = ['cattle', 'sheep', 'cows', 'chickens'];
    let remaining = count;
    for (const species of order) {
      if (remaining <= 0) break;
      const lost = Math.min(this.livestock[species], remaining);
      this.livestock[species] -= lost;
      remaining -= lost;
    }
  }

  // ---- traders ------------------------------------------------------------

  private traderDay(context: EconomyContext): void {
    const tradingPostUnlocked = this.unlocked.has('trading-post');
    if (!tradingPostUnlocked) return;
    const chance = economyData.trade.traderChancePerMonth[context.month] + this.reputation * 0.02;
    if (this.rng.nextFloat() >= chance) return;

    const exchanged: string[] = [];
    // Barter: the town exports surplus food/clothing/tools and imports trader
    // goods (seeds, livestock, rare tools).
    for (const good of economyData.trade.traderGoods) {
      if (this.rng.nextFloat() < 0.6) {
        const importAmount = 2 + Math.floor(this.rng.nextFloat() * 6);
        this.stocks.set(good, (this.stocks.get(good) ?? 0) + importAmount);
        exchanged.push(`${good}+${importAmount}`);
      }
    }
    // Pay for imports with surplus food if available.
    const pay = Math.min(this.stocks.get('bread') ?? 0, exchanged.length * 5);
    if (pay > 0) {
      this.stocks.set('bread', (this.stocks.get('bread') ?? 0) - pay);
      exchanged.push(`bread-${pay}`);
      this.reputation = Math.min(1, this.reputation + 0.02);
    } else {
      this.reputation = Math.max(0, this.reputation - 0.01);
    }
    this.yearlyTraders.push({ year: context.year, month: context.month, arrived: true, exchanged });
    this.chainsExercised.add('trade-barter');
  }

  // ---- migrants -----------------------------------------------------------

  private migrantYear(context: EconomyContext): void {
    if (this.rng.nextFloat() >= economyData.migration.askChancePerYear) return;
    const groupSize =
      this.rng.nextInt(economyData.migration.groupSizeMin, economyData.migration.groupSizeMax);
    const board = this.migrantBoard(context);
    const verdict = this.council.evaluateMigrants(groupSize, board);
    this.yearlyMigrants.push({ year: context.year, groupSize, accepted: verdict.accept, reasons: verdict.reasons });
    this.chainsExercised.add('migration');
    if (verdict.accept) {
      this.chainProduction.set('migration-accepted', (this.chainProduction.get('migration-accepted') ?? 0) + groupSize);
    }
  }

  private migrantBoard(context: EconomyContext): TownBoardKnowledge {
    const consumptionPerMonth = context.population * settlementData.foodPerPersonPerDay * 30;
    const productionPerMonth = (context.farms * settlementData.farmYieldPerYear) / 12;
    return {
      tick: context.tick,
      year: context.year,
      month: context.month,
      season: context.season,
      population: context.population,
      stocks: new Map([['food', context.food]]),
      consumptionPerMonth: new Map([['food', consumptionPerMonth]]),
      productionPerMonth: new Map([['food', productionPerMonth]]),
      housingCapacity: context.houses * settlementData.houseCapacity,
      housingOccupied: context.population,
    };
  }

  // ---- housekeeping -------------------------------------------------------

  private temperature(context: EconomyContext, climate?: ClimateLike): number {
    if (climate && typeof climate.temperature === 'number') {
      return climate.temperature;
    }
    // Default deterministic annual temperature curve from the data file.
    const angle = ((context.dayOfYear % DAYS_PER_YEAR) / DAYS_PER_YEAR) * 2 * Math.PI;
    const phase = (climateData.temperaturePeakDay / DAYS_PER_YEAR) * 2 * Math.PI;
    return (
      climateData.temperatureAnnualMean +
      climateData.temperatureAnnualAmplitude * Math.sin(angle - phase)
    );
  }

  private unlockWorkshops(population: number): void {
    for (const recipe of RECIPES) {
      if (!this.unlocked.has(recipe.id) && population >= recipe.unlockPopulation) {
        this.unlocked.add(recipe.id);
      }
    }
    if (population >= 15) this.pastureUnlocked = true;
    if (population >= 35) this.unlocked.add('trading-post');
  }

  private syncFields(farms: number): void {
    while (this.fields.length < farms) {
      this.fields.push({ fertility: 0.6, crop: 'fallow', growth: 0, failed: false, plantedYear: -1 });
    }
  }

  private trackStocks(): void {
    for (const [itemId, quantity] of this.stocks) {
      const prevMin = this.stockMin.get(itemId);
      const prevMax = this.stockMax.get(itemId);
      if (prevMin === undefined || quantity < prevMin) this.stockMin.set(itemId, quantity);
      if (prevMax === undefined || quantity > prevMax) this.stockMax.set(itemId, quantity);
    }
    // Ensure every item ever seen has min/max entries.
    for (const itemId of ITEM_TYPES.keys()) {
      if (!this.stockMin.has(itemId)) this.stockMin.set(itemId, 0);
      if (!this.stockMax.has(itemId)) this.stockMax.set(itemId, 0);
    }
  }

  private flushYear(context: EconomyContext): void {
    this.yearly.push({
      year: context.year,
      population: context.population,
      stocks: this.stocksLedger(),
      production: Array.from(this.chainProduction.entries()).map(([chain, quantity]) => ({ chain, quantity })),
      consumption: Array.from(this.chainConsumption.entries()).map(([chain, quantity]) => ({ chain, quantity })),
      chainsExercised: Array.from(this.chainsExercised).sort(),
      migrants: [...this.yearlyMigrants],
      traders: [...this.yearlyTraders],
    });
    this.yearlyMigrants = [];
    this.yearlyTraders = [];
  }

  /** Audit of the full run: chains exercised, stock bounds, yearly records. */
  audit(context: EconomyContext): EconomyAudit {
    const chainsExercised = Array.from(this.chainsExercised).sort();
    const chainProduction = new Map(this.chainProduction);
    const chainConsumption = new Map(this.chainConsumption);
    const stockFinal = new Map(this.stocks);
    const zeroTouching: string[] = [];
    const unbounded: string[] = [];

    for (const [itemId, maxStock] of this.stockMax) {
      const minStock = this.stockMin.get(itemId) ?? 0;
      // Touched zero: stock was produced/consumed at some point and hit zero.
      if ((chainProduction.has(itemId) || chainConsumption.has(itemId)) && minStock <= ZERO) {
        zeroTouching.push(itemId);
      }
      // Unbounded: stock grew beyond 20 years of per-person consumption at final scale.
      const scale = Math.max(context.population, 1) / BASE_POPULATION;
      const consumptionBound =
        (settlementData.foodPerPersonPerDay * context.population * DAYS_PER_YEAR) * 20 * scale;
      if (maxStock > consumptionBound && maxStock > 1000) {
        unbounded.push(itemId);
      }
    }

    return {
      chainsExercised,
      chainProduction,
      chainConsumption,
      stockMin: new Map(this.stockMin),
      stockMax: new Map(this.stockMax),
      stockFinal,
      zeroTouching: zeroTouching.sort(),
      unbounded: unbounded.sort(),
      migrants: [...this.migrants].concat(this.yearlyMigrants),
      traders: [...this.traders].concat(this.yearlyTraders),
      yearly: [...this.yearly],
    };
  }
}

