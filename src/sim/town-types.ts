/**
 * The shapes the town is made of: its saved state and yearly records, the
 * mutable state its systems share, and the hooks a system can implement
 * (SimSystem). Adding a system: town-registry.ts.
 */
import simData from '../../data/sim.json';
import type { GameClock } from './clock.js';
import type { Xoshiro128StarStar } from './rng.js';
import type { Genealogy } from './genealogy.js';
import type { Climate } from './climate.js';
import type { EconomyState, EconomySystem } from './economy.js';
import type { TownBoardKnowledge } from './council.js';
import type { Project } from './town-projects.js';
import type { Disasters, DisasterEvent, DisasterOutcome } from './disasters.js';
import type { DeathCause, HarvestLabourTuning, NeedsInputs } from './needs.js';
import type { Forest } from './ecology-trees.js';
import type { WildStock } from './wild-stock.js';
import type { Entity } from './ecs.js';
import type { Needs, Villager } from './villager.js';
import type { MindComponent } from './mind.js';
import type { MotiveType } from './scorer.js';
import type { SavedSkills } from './skills-save.js';
import type { SavedHomes } from './homes-save.js';
import type { Households, SavedHomeStock } from './home-stock.js';
import type { LiveSave } from './live-save.js';
import type { ConstructionSave } from './construction-save.js';
import { FOOD_POOL } from './storage.js';
import { MAX_WORLD_DIMENSION } from './worldgen.js';

/** How a town is founded. */
export interface TownOptions {
  /** Founding settlers; defaults to the tuned `startingPopulation`. */
  readonly settlers?: number;
  /** The live forest on the map (Ecology.trees). Its loggers fell these trees. */
  readonly forest?: Forest;
  /** The live fish of the map's water (Ecology.fish). Its fishers catch these. */
  readonly waters?: WildStock;
  /** The land's live climate. Its warmth, rain and frost fall on the fields;
   *  without it every year is an ordinary one (economy.ts ORDINARY_YEAR). */
  readonly climate?: Climate;
}

export interface SettlementRecord {
  year: number;
  population: number;
  births: number;
  deaths: number;
  food: number;
  deathsByCause: Record<DeathCause, number>; // this year's deaths, by cause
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
  farms: number;
  houses: number;
  birthsThisYear: number;
  deathsThisYear: number;
  completedYears: number;
  lastHarvestYear: number;
  /** The town went hungry (below the ration safe share) since the last harvest.
   *  Optional: older saves lack it and restore as false. */
  starvedSinceHarvest?: boolean;
  /** The townsfolk's body reserve in days of full meals (needs.ts nextBodyReserve).
   *  Optional: older saves lack it and restore as full (starvationGraceDays). */
  bodyReserveDays?: number;
  records: SettlementRecord[];
  rng: [number, number, number, number];
  /** Dedicated weather stream for disaster inputs (temperature, precipitation,
   *  wind, cold snaps). Must be restored on load or a saved town's weather
   *  diverges from a continuous run. */
  weatherRng: [number, number, number, number];
  /** Lifecycle stream (marriage, newborn sex, infant death). Optional so saves
   *  made before it existed still load; those keep the freshly seeded stream. */
  lifecycleRng?: [number, number, number, number];
  /** Last game day an infant-death roll was made (once per day, not per tick). */
  lastInfantDeathDay: number;
  /** Construction weather cached for the current day (drawn from weatherRng once
   *  per day). Without it a mid-day load redraws the day's weather and the
   *  weather stream diverges from a continuous run. Optional: older saves omit it. */
  constructionWeather?: { day: number; temperature: number; precipitation: number };
  /** In-progress pregnancies, parallel to genealogy.getVillagers() (index == entity id).
   * `dueTick` is null when the villager is not pregnant. The father is the
   * mother's spouse (conception requires a spouse, and spouses never change),
   * so it is restored from the villager's spouse link. */
  pregnancies: Array<{ dueTick: number | null }>;
  genealogy: unknown[];
  /** Per-villager needs state, parallel to genealogy.getVillagers() (index == entity id). */
  needs: Needs[];
  /** Per-villager skill levels and practice (xp, last-practice tick; null
   *  before the villager first practised), parallel to
   *  genealogy.getVillagers(). Optional: states built before it existed load
   *  with unskilled villagers. */
  skills?: SavedSkills[];
  /** Per-villager ticks spent waiting behind an occupied tile (movement.ts),
   *  parallel to genealogy.getVillagers(). Optional: older states load with
   *  nobody waiting. */
  blockedWaits?: number[];
  /** Each villager's home and the home rebalance keys (homes-save.ts).
   *  Optional: older states re-spread homes on the first tick. */
  homes?: SavedHomes;
  /** Food and firewood in each home (home-stock.ts). Optional: older states
   *  load with bare homes, which their residents then stock. */
  homeStocks?: SavedHomeStock[];
  /** Condition (0..1) of each villager's coat (coats.ts), parallel to
   *  genealogy.getVillagers(). Optional: older states load with everyone in
   *  the coat they came in. */
  clothing?: number[];
  /** Wolf population, driven by season and prey (used by the wolf disaster). */
  wolfPop: number;
  /** Building entities, site piles, the town stockpile and open haul jobs
   *  (construction-save.ts). Optional: states built before it existed have
   *  no construction. */
  construction?: ConstructionSave;
  /** The town economy: stocks (the food pool among them), buildings, fields,
   *  pastures and RNG. */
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
    /** Share of the standing crop unharmed; absent in older saves (whole). */
    standingCrop?: number;
  };
  /** Trade-and-migration system state (month cooldown and annual intake cap).
   *  Preserved across save/load so a restored town keeps the same intake budget
   *  a continuous run would have, rather than bypassing the annual cap or
   *  re-processing a month change right after load. */
  tradeMigration: {
    /** Last calendar month processed by the trade-and-migration system. */
    lastMonth: number;
    /** Earliest month a new migrant group may be considered. */
    nextMigrantMonth: number;
    /** Migrant groups admitted this calendar year (annual cap counter). */
    migrantsThisYear: number;
  };
  /** This year's deaths by cause; they add up to `deathsThisYear`. Optional:
   *  saves from before it existed load the year's deaths as 'other'. */
  deathsByCause?: Record<DeathCause, number>;
  /** The running town, entity by entity (live-save.ts): only in what
   *  Settlement.saveState() returns. Without it a restore rebuilds the town
   *  from the fields above, with new entity ids and jobs assigned afresh. */
  live?: LiveSave;
}

export interface SettlementTuning {
  startingPopulation: number;
  startingFood: number;
  startingFarms: number;
  startingHouses: number;
  foodPerPersonPerDay: number;
  farmYieldPerYear: number;
  /** Farmers fill the food store to this many days of eating (economy.ts fieldsWanted). */
  foodStoreTargetDays: number;
  houseCapacity: number;
  /** How many days without food a villager can survive before starving to death. */
  starvationGraceDays: number;
  /** Share of full meals at or above which a rationing town starves nobody. */
  rationSafeShare: number;
  /** The safe share once the body reserve is spent (needs.ts famineSafeShare). */
  spentReserveSafeShare: number;
  /** Days of full meals that refill a spent body reserve (needs.ts nextBodyReserve). */
  bodyReserveRefillDays: number;
  /** A field needs hands to bring in (needs.ts harvestHands, fieldsBroughtIn). */
  harvestLabour: HarvestLabourTuning;
}

export const tuning = simData.settlement as unknown as SettlementTuning;

/** Disaster grid tile, both ways, that sits on the camp tile: as far from each
 *  edge of the grid as the widest map reaches, so every tile of any map is on
 *  it. Saves hold fires by grid tile: a change here needs a step in
 *  worker/save-versions.ts. */
export const DISASTER_GRID_CENTRE = MAX_WORLD_DIMENSION;
/** Tiles along each side of the disaster grid. Only what can burn takes room
 *  (fire-map.ts). */
export const DISASTER_GRID_SIZE = 2 * DISASTER_GRID_CENTRE;

/** Return a zeroed deaths-by-cause record covering every death cause, so no
 *  disaster death is silently folded into 'other'. */
export function emptyDeathsByCause(): Record<DeathCause, number> {
  return {
    starvation: 0,
    cold: 0,
    thirst: 0,
    health: 0,
    oldAge: 0,
    infant: 0,
    fire: 0,
    disease: 0,
    famine: 0,
    storm: 0,
    flood: 0,
    wolf: 0,
    blight: 0,
    livestock: 0,
    accident: 0,
    other: 0,
  };
}

/** Mutable simulation state exposed to registered systems through the
 * context. Scalar fields live here so systems can read and write them by
 * reference; arrays and objects are shared by reference too. */
export interface SimState {
  population: number;
  /** Kilograms in the food pool, read from the economy's books (books.ts). */
  readonly food: number;
  farms: number; // active fields; each produces farmYieldPerYear food per year
  houses: number; // each provides houseCapacity housing slots
  birthsThisYear: number;
  deathsThisYear: number;
  completedYears: number; // count of fully completed years (1-indexed records)
  lastHarvestYear: number; // 0-indexed elapsed year last harvested
  /** True once anyone ate below the ration safe share since the last harvest. */
  starvedSinceHarvest: boolean;
  /** Days of full meals the townsfolk's bodies have left to burn (needs.ts nextBodyReserve). */
  bodyReserveDays: number;
  deathsByCause: Record<DeathCause, number>; // deaths this year, by cause
  records: SettlementRecord[];
  /** Road tiles ("x,y") laid by the council to connect construction sites. */
  roadTiles: Set<string>;
  /** Construction sites the council has placed (tile + building type). */
  buildings: Array<{ readonly x: number; readonly y: number; readonly typeId: string; readonly state: string }>;
  /** Wolf population, driven by season and prey (used by the wolf disaster). */
  wolfPop: number;
}

/** The state of a town newly founded. A class, not an object literal: V8 keeps
 *  a literal with a getter as a hash table, and every system reads this record
 *  every game minute. */
class TownState implements SimState {
  farms = tuning.startingFarms;
  houses = tuning.startingHouses;
  birthsThisYear = 0;
  deathsThisYear = 0;
  completedYears = 0;
  lastHarvestYear = -1;
  starvedSinceHarvest = false;
  bodyReserveDays = tuning.starvationGraceDays;
  deathsByCause = emptyDeathsByCause();
  records: SettlementRecord[] = [];
  roadTiles = new Set<string>();
  buildings: SimState['buildings'] = [];
  wolfPop = 4;

  constructor(
    private readonly economy: Pick<EconomySystem, 'getStock'>,
    public population: number,
  ) {}

  get food(): number {
    return this.economy.getStock(FOOD_POOL);
  }
}

/** The state of a town newly founded by `settlers`, whose stores are in the
 *  books of `economy`. */
export function foundingState(economy: Pick<EconomySystem, 'getStock'>, settlers: number): SimState {
  return new TownState(economy, settlers);
}

/** Context handed to every system hook. Sub-systems and helpers are read-only;
 * `state` is mutable and shared with the settlement. */
export interface SimContext {
  readonly clock: GameClock;
  readonly tick: number;
  readonly dayChanged: boolean;
  readonly yearChanged: boolean;
  readonly rng: Xoshiro128StarStar;
  readonly tuning: SettlementTuning;
  readonly state: SimState;
  readonly genealogy: Genealogy;
  readonly economy: EconomySystem;
  /** Each home's food and firewood. Optional: a context without homes (tests
   *  of one system) eats and burns everything from the store. */
  readonly households?: Households;
  readonly disasters: Disasters;
  readonly weatherRng: Xoshiro128StarStar;
  applyKill(count: number, cause?: DeathCause): void;
  /** Mark the ECS villager behind a genealogy record dead, keeping genealogy
   *  and the ECS `dead` flag in sync. Used by FoodSystem for starvation deaths. */
  markGenealogyDeath(genealogyId: number, cause: DeathCause): void;
  recordDisasterEvent(event: DisasterEvent): void;
  /** `malnutrition` (0..1, needs.ts malnutritionShare) raises the day's disease deaths. */
  applyDisasterEffects(outcome: DisasterOutcome, malnutrition: number): void;
}

/** The callbacks a SimContext carries into the settlement. */
export type ContextHooks = Pick<
  SimContext,
  'applyKill' | 'markGenealogyDeath' | 'recordDisasterEvent' | 'applyDisasterEffects'
>;

/** What a system adds to a villager's list of motives for one think. */
export interface MotiveCall {
  readonly entity: Entity;
  readonly tick: number;
  /** Everyone's bedtime. */
  readonly night: boolean;
  /** Hunger, cold, illness or another survival need already presses. */
  readonly pressed: boolean;
  /** Put motive `id` on the list (its goal: registerMindPieces). With a
   *  `need`, only while that need is at or below `enough`. */
  consider(id: string, type: MotiveType, need: string | undefined, basePriority: number, enough?: number): void;
}

/** A set time of day at which villagers think again, instead of at their hourly
 *  slot: dawn, dusk, a break, opening time. */
export interface WakeCall {
  /** Whether it goes out this minute. Asked every game minute; the town is
   *  searched only when it does. */
  isDue(clock: GameClock): boolean;
  /** Whether it reaches the living villager `entity`. */
  reaches(entity: Entity, mind: MindComponent, clock: GameClock): boolean;
}

/** What a system asks of the hourly job round (jobs.ts assignJobs). */
export interface Staffing {
  /** Place among the systems' claims, lowest first (STAFF_FIRST). */
  readonly urgency: number;
  /** Workplaces that cannot wait: each gets its first worker before the
   *  others get any. */
  readonly first: readonly Entity[];
  /** Workplaces whose work lies away from the building, and the tiles to stand
   *  on, nearest first; one with none posts no job. */
  readonly grounds?: ReadonlyMap<Entity, readonly [number, number][]>;
}

/** A system's own part of a save. */
export interface SavedPart {
  /** Its field in the saved state; unique, and never one of WorldState's own. */
  readonly key: string;
  /** What to save: plain data, sharing nothing with the running system.
   *  Name villagers by genealogy id: an old save renumbers entities. */
  take(): unknown;
  /** Check `saved` (undefined in a save from before this system) and return
   *  the step that takes it over, run once the rest of the town is restored.
   *  Throws RangeError on bad data, having changed nothing. */
  read(saved: unknown): () => void;
}

/** A simulation system plugs into the settlement. Implement the hooks you
 * need and register it for every town with `registerTownSystem`
 * (town-registry.ts), or on one town with {@link Settlement.registerSystem}.
 * Hooks run in tick order: `onDay` systems (when the day changes), then
 * `onYear` systems (when the year changes), then `onTick` systems (every
 * tick). */
export interface SimSystem {
  readonly name: string;
  onInit?(ctx: SimContext): void;
  onTick?(ctx: SimContext): void;
  onDay?(ctx: SimContext): void;
  onYear?(ctx: SimContext): void;

  /** The times of day at which this system has villagers think again. */
  readonly wakeCalls?: readonly WakeCall[];
  /** Just before the town thinks: `interrupt` whoever should think again now
   *  because of what has happened (a fire breaks out). A set time: `wakeCalls`. */
  rouse?(ctx: SimContext): void;
  /** Motives this system gives a villager who is thinking. */
  motives?(call: MotiveCall): void;
  /** Facts the planner starts from for `entity`, over the ones every villager
   *  has. Name each in registerMindPieces `facts`. */
  mindFacts?(entity: Entity): Record<string, unknown>;
  /** Where `entity` walks for plan action `actionId`: a tile, null for
   *  nowhere to go just now, undefined when the action is not this system's.
   *  Asked while it walks too, so a place that moves is followed. */
  placeFor?(entity: Entity, actionId: string): [number, number] | null | undefined;
  /** Change what `entity` lives through this minute (food, drink, shelter).
   *  `input` is reused for the next villager: do not keep it. */
  needsInput?(entity: Entity, villager: Villager, input: NeedsInputs): void;

  /** Its workplaces' part in the job round. Asked once a round. */
  staffing?(): Staffing;
  /** How much of `typeId` enters the town's books for a load of `quantity`
   *  from workplace `source`; undefined when the load is not this system's. */
  booked?(typeId: string, quantity: number, source: Entity): number | undefined;
  /** What building `entity` is doing now, in one line for the inspector;
   *  undefined when this system does not run it. */
  activity?(entity: Entity): string | undefined;
  /** Why workplace `entity` has no work for anyone, or null while it has;
   *  undefined when this system does not run it. */
  restingBecause?(entity: Entity): string | null | undefined;

  /** Council projects this system brings, by project id: how the council plans
   *  each, and what it does to the town. */
  readonly projects?: Readonly<Record<string, Project>>;
  /** What this system posts on the town board for the council to read. */
  board?(): Partial<TownBoardKnowledge>;
  /** Hand over the lines logged since the last call, oldest first. */
  drainEvents?(): string[];

  readonly saved?: SavedPart;
}
