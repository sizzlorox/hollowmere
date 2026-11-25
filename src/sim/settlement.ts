/**
 * Deterministic headless settlement model.
 *
 * The settlement is the aggregate model used by the headless CLI and the
 * balance harness. One tick = one game minute, never skipped. Food is produced
 * by farms (expanded by the council) and consumed by the population; births
 * need food on hand and a free home; starvation and winter cold kill.
 *
 * Pure TypeScript, no DOM: the same source runs headless in Node and in the
 * browser worker. Fully deterministic for a given seed.
 */
import { GameClock } from './clock.js';
import { Xoshiro128StarStar } from './rng.js';
import { TICKS_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from './config.js';
import { Genealogy } from './genealogy.js';
import { EconomySystem } from './economy.js';
import type { TownBoardKnowledge } from './council.js';
import type { EconomyState } from './economy.js';
import { Disasters, type DisasterEvent } from './disasters.js';
import type { DisasterOutcome } from './disasters.js';
import simData from '../../data/sim.json';
import { World, type Entity } from './ecs.js';
import {
  Clothing,
  NeedsComponent,
  NeedsSystem,
  Villager,
  type Needs,
  type Sex,
  type SkillSet,
  type TraitSet,
} from './villager.js';
import type { DeathCause } from './needs.js';

export interface SettlementRecord {
  year: number;
  population: number;
  births: number;
  deaths: number;
  food: number;
  deathsByCause: { starvation: number; cold: number; other: number }; // this year's deaths, by cause
}

export interface SettlementSnapshot {
  clock: {
    ticks: number;
    year: number;
    month: number;
    dayOfMonth: number;
    timeOfDay: number;
    season: number;
  };
  records: SettlementRecord[];
}

export interface WorldState {
  tickCount: number;
  year: number;
  month: number;
  dayOfMonth: number;
  timeOfDay: number;
  season: number;
  population: number;
  food: number;
  farms: number;
  houses: number;
  birthsThisYear: number;
  deathsThisYear: number;
  completedYears: number;
  lastHarvestYear: number;
  records: SettlementRecord[];
  rng: [number, number, number, number];
  genealogy: unknown[];
  /** Per-villager needs state, parallel to genealogy.getVillagers() (index == entity id). */
  needs: Array<{
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
    health: number;
    social: number;
    safety: number;
    purpose: number;
    mood: number;
  }>;
  /** The town economy: stocks, buildings, fields, pastures and RNG. */
  economy: EconomyState;
  /** Disaster system state (fire, disease, famine, cold, storms, wildlife). */
  disasters: {
    rng: [number, number, number, number];
    burning: [number, number][];
    burnt: number[];
    susceptible: number;
    infected: number;
    recovered: number;
    diseaseActive: boolean;
    famineActive: boolean;
    coldActive: boolean;
  };
}

interface SettlementTuning {
  startingPopulation: number;
  startingFood: number;
  startingFarms: number;
  startingHouses: number;
  foodPerPersonPerDay: number;
  farmYieldPerYear: number;
  houseCapacity: number;
  birthChancePerTick: number;
  deathChancePerTick: number;
  winterDeathChancePerTick: number;
  birthMinFood: number;
  /** How many days without food a villager can survive before starving to death. */
  starvationGraceDays: number;
}

const tuning = simData.settlement as unknown as SettlementTuning;
/** Default traits for founding settlers; skills and traits are wired in later steps. */
const defaultTraits: TraitSet = { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
/** Default skills for founding settlers; skills are wired in later steps. */
const defaultSkills: SkillSet = {
  farming: 0,
  woodcutting: 0,
  building: 0,
  hunting: 0,
  crafting: 0,
  healing: 0,
  teaching: 0,
};
/** Stringify a value for an error message. If the value's own `toString()`
 * throws, the validation failure is still reported as a RangeError instead of
 * escaping as a raw Error. */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return `<${typeof value}>`;
  }
}

/** Stringify a record for an error message without throwing, so a circular or
 * otherwise unserialisable record still surfaces as RangeError instead of a
 * raw Error/TypeError thrown while building the message itself. */
function safeRecord(record: unknown): string {
  try {
    return JSON.stringify(record);
  } catch {
    return `<unreadable record>`;
  }
}

/** Read one field of the restore state. A hostile state object whose accessor
 * throws must still surface as RangeError (the documented validation contract),
 * never a raw Error, and the world stays unmodified because every read happens
 * before any mutation. */
function readStateField(state: WorldState, key: string): unknown {
  try {
    return (state as unknown as Record<string, unknown>)[key];
  } catch {
    throw new RangeError(`settlement: state field ${safeString(key)} is unreadable`);
  }
}

/** Read one field of the restore record. A hostile record whose accessor throws
 * is rejected as RangeError, never a raw Error. */
function readRecordField(record: unknown, key: string): unknown {
  try {
    return (record as Record<string, unknown>)[key];
  } catch {
    throw new RangeError(`settlement: record field ${safeString(key)} is unreadable`);
  }
}

/** Read one numeric field of the restore state. A hostile state object whose
 * accessor throws, or whose field is not a number, is rejected as RangeError
 * (the documented validation contract), never a raw Error, and the world stays
 * unmodified because every read happens before any mutation. */
function readNumberField(state: WorldState, key: string): number {
  const value = readStateField(state, key);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(
      `settlement: ${safeString(key)} must be a finite number, got ${safeString(value)}`,
    );
  }
  return value;
}

export class Settlement {
  private readonly clock: GameClock;
  private readonly rng: Xoshiro128StarStar;
  private readonly genealogy: Genealogy;
  /** Previous game day, used to advance genealogy once per day. */
  private previousDay = -1;

  private population = 0;
  private food = 0;
  private farms = 0; // active fields; each produces farmYieldPerYear food per year
  private houses = 0; // each provides houseCapacity housing slots
  private birthsThisYear = 0;
  private deathsThisYear = 0;
  private completedYears = 0; // count of fully completed years (1-indexed records)
  private lastHarvestYear = -1; // 0-indexed elapsed year last harvested
  private deathsByCause = { starvation: 0, cold: 0, other: 0 }; // deaths this year, by cause
  private readonly records: SettlementRecord[] = [];
  /** The town economy: production chains, stocks, agriculture, livestock, trade. */
  private readonly economy: EconomySystem;
  /** The disaster system: fire, disease, famine, cold, storms, wildlife. */
  private readonly disasters: Disasters;
  /** Cumulative disaster census: one entry per naturally-occurring disaster event. */
  private readonly disasterEvents: DisasterEvent[] = [];
  /** Wolf population, driven by season and prey (used by the wolf disaster). */
  private wolfPop = 4;
  /** Whether this world has a river (flood risk). Fixed at worldgen from the seed. */
  private readonly hasRiver: boolean;
  /** Dedicated weather stream for disaster inputs (temperature noise, precipitation,
   *  wind). Kept separate from the main sim rng so disaster draws do not perturb
   *  births, deaths or harvests. */
  private readonly weatherRng: Xoshiro128StarStar;
  /** ECS world holding the settlers as Villager entities with Needs components. */
  private world!: World;
  /** Steps every villager's needs each tick and reports needs-driven deaths. */
  private readonly needsSystem: NeedsSystem;
  /** Outdoor temperature for the current day, refreshed by advanceDisasters(). */
  private currentTemperature = 6;
  /** Cached once per tick: whether the food stock can feed the population. */
  private foodAvailable = false;
  /** Cached once per tick: whether the firewood stock can heat homes. */
  private firewoodAvailable = false;

  constructor(seed: number) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      let seedRepr: string;
      try {
        seedRepr = String(seed);
      } catch {
        seedRepr = `<${typeof seed}>`;
      }
      throw new RangeError(`settlement: seed must be a finite non-negative integer, got ${seedRepr}`);
    }
    this.clock = new GameClock(simData.calendar);
    this.rng = new Xoshiro128StarStar(seed);
    this.population = tuning.startingPopulation;
    this.food = tuning.startingFood;
    this.farms = tuning.startingFarms;
    this.houses = tuning.startingHouses;
    this.genealogy = new Genealogy(seed);
    this.genealogy.init(tuning.startingPopulation);
    this.needsSystem = new NeedsSystem();
    // Settler cart: a small stock of the essentials to seed the economy.
    const cart = new Map<string, number>([
      ['grain', 120],
      ['firewood', 60],
      ['log', 40],
      ['tool', 2],
      ['clothing', 8],
    ]);
    this.economy = new EconomySystem(seed, cart);
    // Seed a small pasture so the livestock and wolf disasters have a natural
    // herd to act upon. The economy manages breeding, winter fodder and products
    // from here on; nothing about this is scripted.
    this.economy.addPasture();
    this.economy.addAnimals('chicken', 6);
    // Disaster geography: a small fixed grid representing the town layout.
    // Wooden structures are flammable so fire can ignite and spread naturally;
    // the well lets bucket lines extinguish flames. The river flag enables
    // flood risk on seeded worlds.
    this.hasRiver = this.rng.nextBoolean(0.4);
    this.weatherRng = new Xoshiro128StarStar((seed * 2654435761) | 0);
    const dWidth = 12;
    const dHeight = 12;
    this.disasters = new Disasters(seed, dWidth, dHeight);
    const wellIndex = 6 * dWidth + 6; // (6, 6)
    for (let y = 0; y < dHeight; y++) {
      for (let x = 0; x < dWidth; x++) {
        const index = y * dWidth + x;
        const wooden = x >= 4 && x <= 7 && y >= 4 && y <= 7; // central town cluster
        this.disasters.configureTile(index, x, y, {
          flammable: wooden,
          material: wooden ? 'wood' : 'stone',
          hasWell: index === wellIndex,
          hasBuilding: wooden,
        });
      }
    }
    // Spawn the founding settlers as ECS villagers with Needs components.
    this.rebuildWorldFromGenealogy();
  }

  /** Advance the simulation by exactly one game minute. Never skips a tick. */
  tick(): void {
    this.clock.step();
    const day = Math.floor(this.clock.ticks / TICKS_PER_DAY);
    const dayChanged = day !== this.previousDay;
    if (dayChanged) {
      const oldAgeDead = this.genealogy.ageDay();
      for (const _id of oldAgeDead) {
        this.population = Math.max(0, this.population - 1);
        this.deathsThisYear += 1;
        this.deathsByCause.other += 1;
      }
      // Consume the day's food once per game day. A shortfall starves
      // gradually (consumeDailyFood) instead of collapsing the town in a few
      // ticks the moment the stock hits zero.
      this.consumeDailyFood();
      this.previousDay = day;
      // Advance the disaster system once per game day and apply its effects.
      this.advanceDisasters();
    }

    // When a full year elapses, flush the just-completed year's record.
    const elapsedYear = Math.floor(this.clock.ticks / TICKS_PER_YEAR); // 0-indexed
    if (elapsedYear > this.completedYears) {
      this.flushYear(this.completedYears + 1); // 1-indexed record year
      this.completedYears = elapsedYear;
      this.birthsThisYear = 0;
      this.deathsThisYear = 0;
      this.deathsByCause = { starvation: 0, cold: 0, other: 0 };
    }

    this.harvest();
    this.demographics();

    // Drive the town economy every tick; its daily activity (food/firewood
    // consumption, spoilage, field growth) runs on day boundaries.
    this.economy.tick(
      this.clock.ticks,
      this.clock.season,
      this.population,
      dayChanged,
    );
    // Step every villager's needs each tick. Unmet needs deal health damage
    // and can kill; deaths are folded into the population and cause counts.
    this.foodAvailable = this.food > 0;
    const stocks = this.economy.getStocks();
    this.firewoodAvailable = (stocks.get('firewood') ?? 0) > 0;
    for (const { cause, entity } of this.needsSystem.tick(
      this.world,
      1,
      (entity, villager, needs, clothing) =>
        this.makeNeedsInput(entity, villager, needs, clothing),
    )) {
      if (this.population <= 0) {
        break;
      }
      this.population -= 1;
      this.deathsThisYear += 1;
      const bucket =
        cause === 'starvation' ? 'starvation' : cause === 'cold' ? 'cold' : 'other';
      this.deathsByCause[bucket] += 1;
      this.genealogy.recordDeathById(entity - 1, cause);
    }
  }
  /**
   * Consume one day of food for the whole population, run once per game day.
   *
   * When the stock cannot cover the day's need, the uncovered person-days are
   * converted to deaths at a rate of one death per `starvationGraceDays` of
   * uncovered food. A temporary shortage therefore causes gradual attrition
   * instead of the old death spiral, where an empty stock killed one villager
   * per tick until the town was extinct.
   */
  private consumeDailyFood(): void {
    const need = this.population * tuning.foodPerPersonPerDay;
    if (this.food >= need) {
      this.food -= need;
      return;
    }
    // Not enough food for everyone today. shortfallPersonDays is the number of
    // person-days that went unfed. A villager needs starvationGraceDays of
    // uncovered food before dying of it.
    const shortfallPersonDays = (need - this.food) / tuning.foodPerPersonPerDay;
    this.food = 0;
    const deaths = Math.ceil(shortfallPersonDays / tuning.starvationGraceDays);
    const actual = Math.min(deaths, this.population);
    this.population -= actual;
    this.deathsThisYear += actual;
    this.deathsByCause.starvation += actual;
    for (let i = 0; i < actual; i++) {
      this.recordDeathInGenealogy('starvation');
    }
  }

  /** Advance the disaster system one game day and apply its effects to the settlement. */
  private advanceDisasters(): void {
    if (this.population === 0) {
      // A collapsed town has no one to be affected; keep the clock ticking.
      return;
    }
    const dayOfYear = this.clock.dayOfYear;
    const season = this.clock.season;

    // Seasonal temperature with daily noise, clamped to seasonal bounds.
    const phase = (2 * Math.PI * (dayOfYear - 135)) / 360;
    const baseTemp = 6 + 12 * Math.cos(phase);
    let temperature = baseTemp + (this.weatherRng.nextFloat() - 0.5) * 8;
    // Cold snap: an occasional sharp winter temperature drop (climate data) that
    // can push the temperature below the cold-disaster threshold.
    if (season === 3 && this.weatherRng.nextFloat() < simData.climate.coldSnapProbability) {
      temperature -= simData.climate.coldSnapDrop;
    }
    const tMin = [-20, -5, -5, -20][season] ?? -20;
    const tMax = [24, 34, 34, 24][season] ?? 24;
    temperature = Math.min(tMax, Math.max(tMin, temperature));

    // Precipitation (mm) with a seasonal chance.
    const precipChance = [0.4, 0.3, 0.4, 0.5][season] ?? 0;
    const precipitation =
      this.weatherRng.nextFloat() < precipChance ? this.weatherRng.nextFloat() * 6 : 0;

    // Wind vector driving fire spread.
    const wind = {
      dx: this.weatherRng.nextFloat() * 2 - 1,
      dy: this.weatherRng.nextFloat() * 2 - 1,
    };

    const need = this.population * tuning.foodPerPersonPerDay;
    const malnutrition = need > 0 ? Math.min(1, Math.max(0, (need - this.food) / need)) : 0;
    const capacity = this.houses * tuning.houseCapacity;
    const crowding = capacity > 0 ? Math.min(1, this.population / capacity) : 0;

    const inputs = {
      tick: this.clock.ticks,
      dayOfYear,
      season,
      temperature,
      precipitation,
      wind,
      foodStockKg: this.food,
      population: this.population,
      herdSize: this.economy.getTotalAnimals(),
      cropAcres: this.farms,
      wolfPop: this.wolfPop,
      hasHealer: this.economy.hasBuilding('herbalist'),
      hasQuarantine: this.economy.hasBuilding('herbalist'),
      hasTrader: this.economy.hasBuilding('tradingPost'),
      hasMigrant: false,
      hasRiver: this.hasRiver,
      malnutrition,
      crowding,
    };

    const outcome = this.disasters.advanceDay(inputs);
    this.applyDisasterEffects(outcome);
    for (const event of outcome.events) {
      this.disasterEvents.push(event);
    }

    // Wolf population: breed in warm seasons, thin in winter.
    if (season === 3) {
      this.wolfPop = Math.max(0, this.wolfPop - 1);
    } else if (this.weatherRng.nextFloat() < 0.1) {
      this.wolfPop = Math.min(30, this.wolfPop + 1);
    }
  }

  /** Apply one day's disaster effects to population, food, livestock and buildings. */
  private applyDisasterEffects(outcome: DisasterOutcome): void {
    let diseaseDeaths = 0;
    for (const event of outcome.events) {
      if (event.type === 'disease') {
        diseaseDeaths += Math.max(0, Math.round(event.severity * 0.1));
      }
    }
    this.applyKill(diseaseDeaths, 'health');

    for (const effect of outcome.effects) {
      switch (effect.kind) {
        case 'kill':
          if (effect.target === 'villager') {
            const kills = Math.floor(effect.amount * 0.4) + (this.weatherRng.nextFloat() < (effect.amount * 0.4) % 1 ? 1 : 0);
            this.applyKill(Math.max(0, kills), 'health');
          }
          break;
        case 'foodLoss':
          this.food = Math.max(0, this.food - effect.amount);
          break;
        case 'cropLoss':
          this.food = Math.max(0, this.food - effect.amount * 50);
          break;
        case 'animalLoss':
          this.economy.removeAnimals(Math.max(0, Math.round(effect.amount)));
          break;
        case 'burnBuilding':
        case 'damageBuilding':
          // Buildings are tracked by the economy; the disaster itself is
          // recorded in the census regardless.
          break;
        case 'infect':
        case 'recover':
        case 'ignite':
        case 'extinguish':
        default:
          // Census-only; state lives inside the Disasters system.
          break;
      }
    }
  }

  /** Kill `count` villagers, folding disaster deaths into the 'other' cause bucket
   *  so the deaths-by-cause keys stay stable for the balance report. */
  private applyKill(
    count: number,
    genealogyCause: 'starvation' | 'cold' | 'health' | 'oldAge' | 'infant' = 'health',
  ): void {
    const actual = Math.min(count, this.population);
    this.population -= actual;
    this.deathsByCause.other += actual;
    this.deathsThisYear += actual;
    for (let i = 0; i < actual; i++) {
      this.recordDeathInGenealogy(genealogyCause);
    }
  }
  /** Record one death in the genealogy and mark the matching ECS villager dead,
   *  so `population`, the genealogy, and the ECS `dead` flag stay in sync.
   *  ECS entities are created in genealogy order (entity = genealogy id + 1);
   *  villagers without an ECS entity (e.g. births, which spawn no entity) are
   *  simply skipped here. */
  private recordDeathInGenealogy(cause: DeathCause): void {
    const victimId = this.genealogy.recordDeath(cause);
    if (victimId === null) {
      return;
    }
    const villager = this.world.getComponent((victimId + 1) as Entity, Villager);
    if (villager) {
      villager.dead = true;
      villager.causeOfDeath = cause;
    }
  }

  private harvest(): void {
    if (this.clock.season !== 3 || this.clock.dayOfMonth !== 0) {
      return;
    }
    const year = Math.floor(this.clock.ticks / TICKS_PER_YEAR);
    if (year === this.lastHarvestYear) {
      return;
    }
    this.lastHarvestYear = year;
    // Weather makes the yield seed-dependent but deterministic.
    const yieldFactor = 0.9 + 0.2 * this.rng.nextFloat();
    this.food += this.farms * tuning.farmYieldPerYear * yieldFactor;
  }

  private demographics(): void {
    const winter = this.clock.season === 3;
    const pop = this.population;
    if (pop === 0) {
      return;
    }
    const housingCapacity = this.houses * tuning.houseCapacity;

    // Births: need food on hand and a free home for the child.
    if (
      this.food > tuning.birthMinFood &&
      this.population < housingCapacity &&
      this.rng.nextFloat() < tuning.birthChancePerTick * pop
    ) {
      this.population += 1;
      this.birthsThisYear += 1;
      this.genealogy.recordBirth(this.clock.ticks);
    }

    // Background deaths.
    if (this.rng.nextFloat() < tuning.deathChancePerTick * pop) {
      this.population = Math.max(0, this.population - 1);
      this.deathsThisYear += 1;
      this.deathsByCause.other += 1;
      this.recordDeathInGenealogy('other');
    }
    // Winter cold deaths.
    if (winter && this.rng.nextFloat() < tuning.winterDeathChancePerTick * pop) {
      this.population = Math.max(0, this.population - 1);
      this.deathsThisYear += 1;
      this.deathsByCause.cold += 1;
      this.recordDeathInGenealogy('cold');
    }
  }

  private flushYear(recordYear: number): void {
    this.records.push({
      year: recordYear,
      population: this.population,
      births: this.birthsThisYear,
      deaths: this.deathsThisYear,
      food: Math.max(0, this.food),
      deathsByCause: { ...this.deathsByCause },
    });
  }

  /** Current snapshot: clock state plus all completed yearly records. */
  snapshot(): SettlementSnapshot {
    return {
      clock: {
        ticks: this.clock.ticks,
        year: this.clock.year,
        month: this.clock.month,
        dayOfMonth: this.clock.dayOfMonth,
        timeOfDay: this.clock.timeOfDay,
        season: this.clock.season,
      },
      records: [...this.records],
    };
  }

  /** Game minutes elapsed since the world started. */
  getTickCount(): number {
    return this.clock.ticks;
  }

  /** Full serialisable state: everything that affects future ticks from this point. */
  getState(): WorldState {
    return {
      tickCount: this.clock.ticks,
      year: this.clock.year,
      month: this.clock.month,
      dayOfMonth: this.clock.dayOfMonth,
      timeOfDay: this.clock.timeOfDay,
      season: this.clock.season,
      population: this.population,
      food: this.food,
      farms: this.farms,
      houses: this.houses,
      birthsThisYear: this.birthsThisYear,
      deathsThisYear: this.deathsThisYear,
      completedYears: this.completedYears,
      lastHarvestYear: this.lastHarvestYear,
      records: [...this.records],
      rng: this.rng.getState(),
      genealogy: this.genealogy.getState(),
      needs: this.genealogy.getVillagers().map((_, index) => {
        // Entity ids start at 1 (index 0 is unused), so entity id = index + 1.
        const needs = this.world.getComponent((index + 1) as Entity, NeedsComponent);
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
      economy: this.economy.getState(),
      disasters: this.disasters.getState(),
    };
  }

  /**
   * Restore full serialisable state produced by getState(). Rejects invalid state.
   * The GameClock's derived fields (year, month, dayOfMonth, timeOfDay, season) are
   * pure functions of tickCount, so restoring tickCount keeps the clock consistent.
   */
  setState(state: WorldState): void {
    if (typeof state !== 'object' || state === null) {
      throw new TypeError('settlement.setState: state must be an object');
    }

    const ticks = readNumberField(state, 'tickCount');
    if (!Number.isFinite(ticks) || ticks < 0 || Math.floor(ticks) !== ticks) {
      throw new RangeError(
        `settlement.setState: tickCount must be a non-negative integer, got ${safeString(ticks)}`,
      );
    }

    const population = readNumberField(state, 'population');
    if (
      !Number.isFinite(population) ||
      population < 0 ||
      Math.floor(population) !== population
    ) {
      throw new RangeError(
        `settlement.setState: population must be a non-negative integer, got ${safeString(population)}`,
      );
    }

    const food = readNumberField(state, 'food');
    if (!Number.isFinite(food) || food < 0) {
      throw new RangeError(
        `settlement.setState: food must be non-negative and finite, got ${safeString(food)}`,
      );
    }

    const farms = readNumberField(state, 'farms');
    if (!Number.isFinite(farms) || farms < 0 || Math.floor(farms) !== farms) {
      throw new RangeError(
        `settlement.setState: farms must be a non-negative integer, got ${safeString(farms)}`,
      );
    }

    const houses = readNumberField(state, 'houses');
    if (!Number.isFinite(houses) || houses < 0 || Math.floor(houses) !== houses) {
      throw new RangeError(
        `settlement.setState: houses must be a non-negative integer, got ${safeString(houses)}`,
      );
    }

    const birthsThisYear = readNumberField(state, 'birthsThisYear');
    if (
      !Number.isFinite(birthsThisYear) ||
      birthsThisYear < 0 ||
      Math.floor(birthsThisYear) !== birthsThisYear
    ) {
      throw new RangeError(
        `settlement.setState: birthsThisYear must be a non-negative integer, got ${safeString(birthsThisYear)}`,
      );
    }

    const deathsThisYear = readNumberField(state, 'deathsThisYear');
    if (
      !Number.isFinite(deathsThisYear) ||
      deathsThisYear < 0 ||
      Math.floor(deathsThisYear) !== deathsThisYear
    ) {
      throw new RangeError(
        `settlement.setState: deathsThisYear must be a non-negative integer, got ${safeString(deathsThisYear)}`,
      );
    }

    const completedYears = readNumberField(state, 'completedYears');
    if (
      !Number.isFinite(completedYears) ||
      completedYears < 0 ||
      Math.floor(completedYears) !== completedYears
    ) {
      throw new RangeError(
        `settlement.setState: completedYears must be a non-negative integer, got ${safeString(completedYears)}`,
      );
    }

    const lastHarvestYear = readNumberField(state, 'lastHarvestYear');
    if (
      !Number.isFinite(lastHarvestYear) ||
      Math.floor(lastHarvestYear) !== lastHarvestYear ||
      lastHarvestYear < -1
    ) {
      throw new RangeError(
        `settlement.setState: lastHarvestYear must be an integer >= -1, got ${safeString(lastHarvestYear)}`,
      );
    }

    const recordsValue = readStateField(state, 'records');
    if (!Array.isArray(recordsValue)) {
      throw new TypeError('settlement.setState: records must be an array');
    }
    const records: SettlementRecord[] = [];
    let recordCount: number;
    try {
      recordCount = recordsValue.length;
    } catch {
      throw new RangeError('settlement.setState: records length is unreadable');
    }
    for (let i = 0; i < recordCount; i++) {
      let record: unknown;
      try {
        record = recordsValue[i];
      } catch {
        throw new RangeError(`settlement.setState: invalid record ${i} is unreadable`);
      }
      if (typeof record !== 'object' || record === null) {
        throw new RangeError(`settlement.setState: invalid record ${safeRecord(record)}`);
      }
      const year = readRecordField(record, 'year');
      const population = readRecordField(record, 'population');
      const births = readRecordField(record, 'births');
      const deaths = readRecordField(record, 'deaths');
      const food = readRecordField(record, 'food');
      if (
        typeof year !== 'number' ||
        !Number.isFinite(year) ||
        Math.floor(year) !== year ||
        year < 0 ||
        typeof population !== 'number' ||
        !Number.isFinite(population) ||
        Math.floor(population) !== population ||
        population < 0 ||
        typeof births !== 'number' ||
        !Number.isFinite(births) ||
        Math.floor(births) !== births ||
        births < 0 ||
        typeof deaths !== 'number' ||
        !Number.isFinite(deaths) ||
        Math.floor(deaths) !== deaths ||
        deaths < 0 ||
        typeof food !== 'number' ||
        !Number.isFinite(food) ||
        food < 0
      ) {
        throw new RangeError(
          `settlement.setState: invalid record ${safeRecord(record)}`,
        );
      }
      const deathsByCause = readRecordField(record, 'deathsByCause');
      if (
        typeof deathsByCause !== 'object' ||
        deathsByCause === null
      ) {
        throw new RangeError(
          `settlement.setState: invalid record ${safeRecord(record)}`,
        );
      }
      const starvation = readRecordField(deathsByCause, 'starvation');
      const cold = readRecordField(deathsByCause, 'cold');
      const other = readRecordField(deathsByCause, 'other');
      if (
        typeof starvation !== 'number' ||
        !Number.isFinite(starvation) ||
        Math.floor(starvation) !== starvation ||
        starvation < 0 ||
        typeof cold !== 'number' ||
        !Number.isFinite(cold) ||
        Math.floor(cold) !== cold ||
        cold < 0 ||
        typeof other !== 'number' ||
        !Number.isFinite(other) ||
        Math.floor(other) !== other ||
        other < 0
      ) {
        throw new RangeError(
          `settlement.setState: invalid record ${safeRecord(record)}`,
        );
      }
      records.push({
        year,
        population,
        births,
        deaths,
        food,
        deathsByCause: { starvation, cold, other },
      });
    }
    const genealogyValue = readStateField(state, 'genealogy');
    if (!Array.isArray(genealogyValue)) {
      throw new RangeError('settlement.setState: genealogy must be an array');
    }
    // The settlement's population and the genealogy's living villager count are
    // restored together: every settlement birth and death is attributed to the
    // genealogy, so the two counts must match. A mismatch would let the
    // starvation model kill (or fail to kill) villagers the genealogy has no
    // record of, and can make the daily starvation loop run for victims that do
    // not exist. Reject before any mutation: the probe parses the payload, and
    // the count check catches drift the settlement itself could never produce.
    const genealogy = new Genealogy(0);
    genealogy.setState(genealogyValue);
    if (genealogy.getLiving().length !== population) {
      throw new RangeError(
        `settlement.setState: genealogy has ${genealogy.getLiving().length} living villagers but population is ${population}`,
      );
    }
    // Restore per-villager needs, parallel to the genealogy villager array
    // (index == entity id). Validated before any mutation so a corrupt needs
    // payload leaves the world untouched. A needs length that does not match
    // the population would let the needs tick iterate over villagers the
    // genealogy has no record of.
    const needsValue = readStateField(state, 'needs');
    if (!Array.isArray(needsValue)) {
      throw new RangeError('settlement.setState: needs must be an array');
    }
    if (needsValue.length !== genealogy.getVillagers().length) {
      throw new RangeError(
        `settlement.setState: needs has ${needsValue.length} entries but the genealogy has ${genealogy.getVillagers().length} villagers`,
      );
    }
    const needs: Array<{
      hunger: number;
      thirst: number;
      warmth: number;
      rest: number;
      health: number;
      social: number;
      safety: number;
      purpose: number;
      mood: number;
    }> = [];
    for (let i = 0; i < needsValue.length; i++) {
      const entry = needsValue[i];
      if (typeof entry !== 'object' || entry === null) {
        throw new RangeError(`settlement.setState: invalid needs entry ${i}`);
      }
      const hunger = readNumberField(entry, 'hunger');
      const thirst = readNumberField(entry, 'thirst');
      const warmth = readNumberField(entry, 'warmth');
      const rest = readNumberField(entry, 'rest');
      const health = readNumberField(entry, 'health');
      const social = readNumberField(entry, 'social');
      const safety = readNumberField(entry, 'safety');
      const purpose = readNumberField(entry, 'purpose');
      const mood = readNumberField(entry, 'mood');
      for (const value of [
        hunger,
        thirst,
        warmth,
        rest,
        health,
        social,
        safety,
        purpose,
        mood,
      ]) {
        if (value < 0 || value > 1) {
          throw new RangeError(
            `settlement.setState: needs entry ${i} must be a number in 0..1, got ${safeString(value)}`,
          );
        }
      }
      needs.push({ hunger, thirst, warmth, rest, health, social, safety, purpose, mood });
    }
    // Restore the disasters state before the economy so a rejected disasters
    // restore (e.g. an out-of-bounds burning index) leaves the economy — and
    // the rest of the world — untouched. Reads and validation happen before
    // any mutation.
    const disastersValue = readStateField(state, 'disasters');
    if (typeof disastersValue !== 'object' || disastersValue === null) {
      throw new RangeError('settlement.setState: disasters state is unreadable');
    }
    this.disasters.setState(disastersValue as Parameters<Disasters['setState']>[0]);

    // Restore the economy (stocks, buildings, fields, pastures, RNG) before
    // mutating the settlement, so a rejected restore leaves it untouched.
    let economyState: EconomyState | undefined;
    try {
      economyState = state.economy;
    } catch {
      throw new RangeError('settlement.setState: economy state is unreadable');
    }
    if (economyState !== undefined) {
      this.economy.setState(economyState);
    }

    this.rng.setState(readStateField(state, 'rng') as [number, number, number, number]);
    this.clock.ticks = ticks;
    // The day block (ageing + daily food consumption) ran at the first tick of
    // the current day, so at end of tick T that day is already processed.
    // Restoring previousDay to -1 would make the first tick after a mid-day
    // load re-process the day: villagers age twice, food is consumed twice, and
    // spurious old-age or starvation deaths occur. A state saved at tick 0 has
    // processed no day yet, so -1 is correct there.
    this.previousDay = ticks === 0 ? -1 : Math.floor(ticks / TICKS_PER_DAY);
    this.population = population;
    this.food = food;
    this.farms = farms;
    this.houses = houses;
    this.birthsThisYear = birthsThisYear;
    this.deathsThisYear = deathsThisYear;
    this.completedYears = completedYears;
    this.lastHarvestYear = lastHarvestYear;
    this.records.length = 0;
    this.records.push(...records);
    this.genealogy.setState(readStateField(state, 'genealogy') as unknown[]);
    this.rebuildWorldFromGenealogy(needs);
  }

  getPopulation(): number {
    return this.population;
  }

  getFood(): number {
    return this.food;
  }

  /** Active fields; each produces farmYieldPerYear food per year. */
  getFarms(): number {
    return this.farms;
  }

  /** Houses built; each provides houseCapacity housing slots. */
  getHouses(): number {
    return this.houses;
  }

  /** Total housing slots (houses * houseCapacity). */
  getHousingCapacity(): number {
    return this.houses * tuning.houseCapacity;
  }

  /** Deaths this year, by cause (starvation | cold | other). Reset at each year boundary. */
  getDeathsByCause(): Readonly<{ starvation: number; cold: number; other: number }> {
    return { ...this.deathsByCause };
  }
  /** The settlement's villagers with their current needs, for inspection and tests. */
  getVillagers(): Array<{
    entity: Entity;
    name: string;
    sex: Sex;
    ageYears: number;
    dead: boolean;
    causeOfDeath: DeathCause | null;
    health: number;
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
  }> {
    const out: Array<{
      entity: Entity;
      name: string;
      sex: Sex;
      ageYears: number;
      dead: boolean;
      causeOfDeath: DeathCause | null;
      health: number;
      hunger: number;
      thirst: number;
      warmth: number;
      rest: number;
    }> = [];
    for (const [entity, villager, needs] of this.world.query(Villager, NeedsComponent)) {
      out.push({
        entity,
        name: villager.name,
        sex: villager.sex,
        ageYears: villager.ageYears,
        dead: villager.dead,
        causeOfDeath: villager.causeOfDeath,
        health: needs.health,
        hunger: needs.hunger,
        thirst: needs.thirst,
        warmth: needs.warmth,
        rest: needs.rest,
      });
    }
    return out;
  }

  private makeNeedsInput(
    _entity: Entity,
    villager: Villager,
    _needs: Needs,
    clothing: Clothing | null | undefined,
  ): {
    temperature: number;
    sheltered: boolean;
    homeFirewood: boolean;
    clothingCondition: number;
    ate: boolean;
    drank: boolean;
    slept: boolean;
    socialized: boolean;
    feltSafe: boolean;
    feltPurposeful: boolean;
    ageYears: number;
  } {
    const night = this.clock.timeOfDay >= 1080 || this.clock.timeOfDay < 360;
    return {
      temperature: this.currentTemperature,
      sheltered: this.houses > 0,
      homeFirewood: this.firewoodAvailable,
      clothingCondition: clothing?.condition ?? 1,
      ate: this.foodAvailable,
      drank: true,
      slept: night,
      socialized: true,
      feltSafe: true,
      feltPurposeful: true,
      ageYears: villager.ageYears,
    };
  }

  /**
   * (Re)build the ECS world from the genealogy's villager records, so the
   * settlers that own needs and can die are kept in sync with the restored
   * aggregate population. Used at init and after setState().
   */
  private rebuildWorldFromGenealogy(savedNeeds?: Array<{
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
    health: number;
    social: number;
    safety: number;
    purpose: number;
    mood: number;
  }>): void {
    this.world = new World();
    const weightLimitKg = simData.villager.weightLimitKg;
    const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
    let needIndex = 0;
    for (const record of this.genealogy.getVillagers()) {
      const entity = this.world.createEntity();
      this.world.addComponent(entity, Villager, {
        name: record.name,
        sex: record.sex,
        ageYears: record.ageDays / daysPerYear,
        mother: record.mother ?? null,
        father: record.father ?? null,
        spouse: record.spouse ?? null,
        children: [...record.children],
        traits: defaultTraits,
        skills: defaultSkills,
        weightLimitKg,
        home: null,
        workplace: null,
      });
      this.world.addComponent(entity, NeedsComponent, savedNeeds?.[needIndex++]);
      this.world.addComponent(entity, Clothing);
      if (record.dead) {
        const villager = this.world.getComponent(entity, Villager);
        if (villager) {
          villager.dead = true;
          villager.causeOfDeath = record.causeOfDeath ?? 'other';
        }
      }
    }
  }

  /**
   * Everything the town board knows: the council's only information source.
   * Production is the farm output, consumption is population demand, and housing
   * is the current capacity versus occupied population.
   */
  getBoardKnowledge(): TownBoardKnowledge {
    const population = this.population;
    const food = this.food;
    const consumptionPerMonth = population * tuning.foodPerPersonPerDay * 30;
    const productionPerMonth = (this.farms * tuning.farmYieldPerYear) / 12;
    const stocks = new Map<string, number>([['food', food]]);
    for (const [id, qty] of this.economy.getStocks()) {
      stocks.set(id, qty);
    }
    // The council forecasts every tracked resource, not just food: production
    // from workshops and consumption from heating, wear and population.
    const economyProduction = this.economy.getProductionPerMonth();
    const economyConsumption = this.economy.getConsumptionPerMonth(
      population,
      this.clock.season === 3,
    );
    const fullConsumption = new Map<string, number>([['food', consumptionPerMonth]]);
    for (const [id, qty] of economyConsumption) {
      fullConsumption.set(id, (fullConsumption.get(id) ?? 0) + qty);
    }
    const fullProduction = new Map<string, number>([['food', productionPerMonth]]);
    for (const [id, qty] of economyProduction) {
      fullProduction.set(id, (fullProduction.get(id) ?? 0) + qty);
    }
    return {
      tick: this.clock.ticks,
      year: this.clock.year,
      month: this.clock.month,
      season: this.clock.season,
      population,
      stocks,
      consumptionPerMonth: fullConsumption,
      productionPerMonth: fullProduction,
      housingCapacity: this.houses * tuning.houseCapacity,
      housingOccupied: population,
    };
  }

  /**
   * Apply one council project to the settlement. Returns true when the project
   * was recognised and applied, false for an unknown project id.
   */
  applyProject(projectId: string): boolean {
    if (projectId === 'expand-farming') {
      this.farms += 1;
      return true;
    }
    if (projectId === 'build-house') {
      this.houses += 1;
      return true;
    }
    return false;
  }

  /** Disaster census: one entry per naturally-occurring disaster event, newest last. */
  getDisasterEvents(): ReadonlyArray<DisasterEvent> {
    return [...this.disasterEvents];
  }
}
