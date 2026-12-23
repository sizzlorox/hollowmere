/**
 * Deterministic headless settlement model.
 *
 * The settlement is the aggregate model used by the headless CLI and the
 * balance harness. One tick = one game minute, never skipped. Food is produced
 * by farms (expanded by the council) and consumed by the population; births
 * need food on hand and a free home; starvation and winter cold kill.
 *
 * The tick is driven by a registry of simulation systems. Built-in behaviour
 * (genealogy ageing, food consumption, disasters, the year flush, harvest,
 * demographics and the economy) lives in registered systems, and the nine
 * integration steps (per-villager needs, utility AI and planner, pathfinding
 * and movement, hauling and storage, construction state machine, lifecycle,
 * skills/relationships/mood/gossip, council site selection, traders and
 * migrants) plug in by calling {@link Settlement.registerSystem} with their
 * own system objects -- no edit to this file is required.
 *
 * Pure TypeScript, no DOM: the same source runs headless in Node and in the
 * browser worker. Fully deterministic for a given seed.
 */
import { GameClock } from './clock.js';
import { Xoshiro128StarStar } from './rng.js';
import { TICKS_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR, TICKS_PER_YEAR } from './config.js';
import { Genealogy, type VillagerRecord } from './genealogy.js';
import { LifecycleSystem, PregnancyComponent } from './lifecycle.js';
import { EconomySystem, fieldSown, fieldsWanted } from './economy.js';
import type { TownBoardKnowledge, CouncilDecision, DamagedBuildingKnowledge } from './council.js';
import type { EconomyState } from './economy.js';
import {
  Disasters,
  diseaseCaseFatalityPerDay,
  diseaseDeathsToday,
  type DisasterEvent,
  type DisasterOutcome,
  type DisasterType,
} from './disasters.js';
import {
  fieldsBroughtIn,
  harvestHands,
  isDrinkTime,
  isMealtime,
  eatFromStores,
  malnutritionShare,
  starvationDeathsToday,
  starvingPersonDays,
  famineSafeShare,
  nextBodyReserve,
  type DeathCause,
  type HarvestLabourTuning,
  type NeedsInputs,
} from './needs.js';
import simData from '../../data/sim.json';
import { World, type Entity } from './ecs.js';
import type { World as GameWorld } from './worldgen.js';
import {
  campChoreSites,
  campGround,
  campLayout,
  campOrigin,
  isCampable,
  pitchedTents,
  spreadHomes,
  type CampChoreSite,
  type CampLayout,
  type CampOrigin,
  type CampTile,
} from './camp.js';
import { campClearing, inTreelineGrove } from './ecology-trees.js';
import { CivicSystem, civicTuning, findBridgeSite } from './civic.js';
import {
  Clothing,
  NeedsComponent,
  NeedsSystem,
  Villager,
  Movement,
  type Needs,
  type Sex,
  type SkillSet,
  type TraitSet,
} from './villager.js';
import { think, shouldThink, interrupt, MindComponent, type MindContextBuilder } from './mind.js';
import { isNightTime, type Motive, type MotiveType, type ScoreContext } from './scorer.js';
import { plan, type Action, type Goal, type PlanResult, type WorldState as PlanWorldState } from './planner.js';
import { KnowledgeComponent } from './knowledge.js';
import { Position } from './position.js';
import { MovementSystem, buildCostGrid } from './movement.js';
import { CostGrid } from './pathfind.js';
import { HaulSystem, ItemPile, HaulJob, Hauling, WorkLoadSystem, carriedItem, isLoadDue, loadProgress, workLoadOf, type HouseholdGood, type TripGood, type WorkerAtWork } from './haul.js';
import { StorageSystem, Stockpile } from './storage.js';
import { itemType } from './items.js';
import { ConstructionSystem, buildingFrozen, type Weather } from './construction.js';
import { BURNT_CONDITION, Building, buildingType } from './building.js';
import { SkillSocialSystem, type SkillId } from './skills-social.js';
import { readSkillsSave, restoreSkills, snapshotSkills, type SavedSkills } from './skills-save.js';
import { loadKey, readHomesSave, saveKey, type SavedHomes } from './homes-save.js';
import { HomeStock, Households, readHomeStocks, type HomeStockView, type SavedHomeStock } from './home-stock.js';
import { fireMaterial, layFireMap } from './fire-map.js';
import { COAT_WEAR_MINUTE, putOnCoat, readCoats, sendForCoats, startingCoat, wearCoats } from './coats.js';
import { assignHomeTiles, assignJobs, breaksMayTurn, LONELY_BELOW, minutesIntoBreak, onWorkBreak, type CampChores, type Job } from './jobs.js';
import { TAVERN_ACTION, TAVERN_GOAL, TavernSystem } from './tavern.js';
import { lifeEventMood, villagerMood } from './mood.js';
import { situationMoods } from './mood-situation.js';
import { migrantIntake, type MigrantIntakeTuning } from './migrant-intake.js';
import { snapshotWorld } from './world-save.js';
import { readLiveSave, type LiveSave, type LiveTown } from './live-save.js';
import { NO_CONSTRUCTION, readConstructionSave,restoreConstruction, snapshotConstruction, type ConstructionSave } from './construction-save.js';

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
  food: number;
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

interface SettlementTuning {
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

const tuning = simData.settlement as unknown as SettlementTuning;
/** Migrant group size, yearly cap and food reserve (data/sim.json migrant). */
const migrantTuning: MigrantIntakeTuning = simData.migrant;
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

/** How often each villager thinks (game minutes). Staggered by entity id so
 *  all agents do not think on the same tick. */
const MIND_THINK_INTERVAL = 60;
/** Disaster grid tile that sits on the camp tile (the well at the town
 *  centre). Maps the abstract fire grid onto world tiles. */
const DISASTER_GRID_CENTRE = 6;
/** Share of the town's food lost when a building that stores it burns. */
const STORE_FIRE_LOSS = 0.25;
/** How hard a forced disaster (debug menu) strikes, 0..1. */
const DEBUG_SEVERITY = 0.6;
/** Building states in which a building stands finished and in use. Not
 *  'damaged': fire can mark a site that was never built 'damaged'. */
const STANDING_STATES: ReadonlySet<string> = new Set(['active']);
/** A building that was finished and still stands, to burn: damaged counts. */
const isStandingSite = (state: string): boolean => state === 'active' || state === 'damaged';
/** Building states a workshop still produces in: a damaged building works until it is repaired or ruined. */
const WORKING_STATES: ReadonlySet<string> = new Set(['active', 'damaged']);
/** Building states between the council's order and completion. */
const UNFINISHED_STATES: ReadonlySet<string> = new Set(['planned', 'cleared', 'materials delivered', 'under construction']);
/** A need above this value is considered satisfied and is not a motive. */
const NEED_SATISFIED = 0.6;
/** Warmth above which a chilled villager at its own fire goes out again. */
const WARMED_THROUGH = 0.9;
/** Score of the night 'sleep' motive (src/sim/scorer.ts): work scores at most
 *  0.4 + 0.5 diligence at night; a need motive (base 0.5) under the
 *  threshold scores 0.5 + (1 - value) > 0.9. */
const SLEEP_PRIORITY = 1.0;
/** Score of an evening at the tavern: just above the most diligent work
 *  (0.4 + 0.5 by day + 0.5 diligence). */
const TAVERN_PRIORITY = 1.5;
/** Cheapest-first GOAP actions available to every villager. Fallback actions
 *  are always applicable so the planner always returns a plan for an
 *  unsatisfied goal. */
const mindActions: readonly Action[] = Object.freeze([
  { id: 'go home', cost: 1, isApplicable: (s: PlanWorldState) => s.at !== 'home', apply: (s: PlanWorldState) => ({ ...s, at: 'home' }) },
  { id: 'eat stored food', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && ((s.foodStock ?? 0) as number) > 0 && !s.fed, apply: (s: PlanWorldState) => ({ ...s, fed: true, foodStock: ((s.foodStock ?? 0) as number) - 1 }) },
  // A last resort, dearer than walking home to a stocked larder.
  { id: 'forage for food', cost: 3, isApplicable: (s: PlanWorldState) => !s.fed, apply: (s: PlanWorldState) => ({ ...s, fed: true }) },
  { id: 'drink water', cost: 1, isApplicable: (s: PlanWorldState) => !s.drunk, apply: (s: PlanWorldState) => ({ ...s, drunk: true }) },
  { id: 'warm by hearth', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && ((s.firewoodStock ?? 0) as number) > 0 && !s.warm, apply: (s: PlanWorldState) => ({ ...s, warm: true, firewoodStock: ((s.firewoodStock ?? 0) as number) - 1 }) },
  // With no wood for the hearth, home is still out of the wind.
  { id: 'find shelter', cost: 3, isApplicable: (s: PlanWorldState) => s.at === 'home' && !s.warm, apply: (s: PlanWorldState) => ({ ...s, warm: true }) },
  { id: 'sleep at home', cost: 1, isApplicable: (s: PlanWorldState) => s.at === 'home' && !s.rested, apply: (s: PlanWorldState) => ({ ...s, rested: true }) },
  { id: 'rest where you stand', cost: 1, isApplicable: (s: PlanWorldState) => !s.rested, apply: (s: PlanWorldState) => ({ ...s, rested: true }) },
  { id: 'work at job', cost: 1, isApplicable: (s: PlanWorldState) => !s.worked, apply: (s: PlanWorldState) => ({ ...s, worked: true }) },
  { id: 'visit friends', cost: 1, isApplicable: (s: PlanWorldState) => !s.socialized, apply: (s: PlanWorldState) => ({ ...s, socialized: true }) },
  { id: TAVERN_ACTION, cost: 1, isApplicable: (s: PlanWorldState) => !s.merry, apply: (s: PlanWorldState) => ({ ...s, merry: true }) },
  // Purpose comes from a job and safety from a home: the labour market and the
  // homes rebalance hand those out, so the villager waits on them where it is.
  { id: 'look for work', cost: 1, isApplicable: (s: PlanWorldState) => !s.purposeful, apply: (s: PlanWorldState) => ({ ...s, purposeful: true }) },
  { id: 'seek a home', cost: 1, isApplicable: (s: PlanWorldState) => !s.safe, apply: (s: PlanWorldState) => ({ ...s, safe: true }) },
  { id: 'recover', cost: 1, isApplicable: (s: PlanWorldState) => !s.healthy, apply: (s: PlanWorldState) => ({ ...s, healthy: true }) },
  // Leisure: stand where you are. The renderer draws it (and an empty plan) idle.
  { id: 'idle', cost: 1, isApplicable: (s: PlanWorldState) => !s.idled, apply: (s: PlanWorldState) => ({ ...s, idled: true }) },
]);
/** Every plan action id a villager can carry (getVillagers().currentPlan):
 *  the renderer must map each one to an animation (game-id ACTION_ANIMATION). */
export const MIND_ACTION_IDS: readonly string[] = Object.freeze(mindActions.map((a) => a.id));

/** Goal for each motive. A goal is satisfied when its done fact is true or
 *  the underlying need has recovered above the satisfaction threshold. */
const mindGoals: Record<string, Goal> = {
  eat: { id: 'eat', facts: { fed: true }, isSatisfied: (s: PlanWorldState) => s.fed === true || ((s.hunger ?? 1) as number) > NEED_SATISFIED },
  drink: { id: 'drink', facts: { drunk: true }, isSatisfied: (s: PlanWorldState) => s.drunk === true || ((s.thirst ?? 1) as number) > NEED_SATISFIED },
  warmth: { id: 'warmth', facts: { warm: true }, isSatisfied: (s: PlanWorldState) => s.warm === true || ((s.warmth ?? 1) as number) > WARMED_THROUGH },
  rest: { id: 'rest', facts: { rested: true }, isSatisfied: (s: PlanWorldState) => s.rested === true || ((s.rest ?? 1) as number) > NEED_SATISFIED },
  // Night sleep is a routine, not a need gone low: rest never falls far by
  // day, and a villager who slept on its job tile never walked anywhere. Met
  // only by sleeping at home, so the plan from away is [go home, sleep at home].
  sleep: { id: 'sleep', facts: { rested: true, at: 'home' }, isSatisfied: (s: PlanWorldState) => s.rested === true && s.at === 'home' },
  socialize: { id: 'socialize', facts: { socialized: true }, isSatisfied: (s: PlanWorldState) => s.socialized === true || ((s.social ?? 1) as number) > NEED_SATISFIED },
  [TAVERN_GOAL]: { id: TAVERN_GOAL, facts: { merry: true }, isSatisfied: (s: PlanWorldState) => s.merry === true },
  work: { id: 'work', facts: { worked: true }, isSatisfied: (s: PlanWorldState) => s.worked === true },
  purpose: { id: 'purpose', facts: { purposeful: true }, isSatisfied: (s: PlanWorldState) => s.purposeful === true || ((s.purpose ?? 1) as number) > NEED_SATISFIED },
  safety: { id: 'safety', facts: { safe: true }, isSatisfied: (s: PlanWorldState) => s.safe === true || ((s.safety ?? 1) as number) > NEED_SATISFIED },
  health: { id: 'health', facts: { healthy: true }, isSatisfied: (s: PlanWorldState) => s.healthy === true || ((s.health ?? 1) as number) > NEED_SATISFIED },
  leisure: { id: 'leisure', facts: { idled: true }, isSatisfied: (s: PlanWorldState) => s.idled === true },
};
/** The villager GOAP actions and goals, for tests that check `planMind`. */
export const MIND_ACTIONS: readonly Action[] = mindActions;
export const MIND_GOALS: Readonly<Record<string, Goal>> = mindGoals;

/** How a done-flag reads to the actions (`!s.fed`) and the goals (`=== true`). */
function flagKey(v: unknown): string {
  return v === true ? 't' : v ? 'y' : 'n';
}
const needKey = (v: unknown, enough = NEED_SATISFIED): string => (((v ?? 1) as number) > enough ? '1' : '0');
const stockKey = (v: unknown): string => (((v ?? 0) as number) > 0 ? '1' : '0');

/** Memo key for a mindGoals plan from `s`: every fact mindActions and
 *  mindGoals read. Each action only sets done-flags, `at`, or takes one off a
 *  positive stock (always a new state), so two starts that agree on these give
 *  the same search graph and the same plan. Keep in step with the tables. */
function mindPlanKey(s: PlanWorldState, goal: Goal): string {
  return [
    goal.id, s.at === 'home' ? 'h' : 'a',
    flagKey(s.fed), flagKey(s.drunk), flagKey(s.warm), flagKey(s.rested), flagKey(s.worked), flagKey(s.socialized),
    flagKey(s.purposeful), flagKey(s.safe), flagKey(s.healthy), flagKey(s.idled),
    stockKey(s.foodStock), stockKey(s.firewoodStock),
    needKey(s.hunger), needKey(s.thirst), needKey(s.warmth, WARMED_THROUGH),needKey(s.rest), needKey(s.social),
    needKey(s.purpose), needKey(s.safety), needKey(s.health),
  ].join('');
}
const mindPlanCache = new Map<string, PlanResult | null>();

/**
 * `plan()` for villagers, memoised. Every villager plans from the same small
 * fact space many times a day; searching it afresh was most of a headless
 * year. Returns exactly what `plan()` returns (tests/sim/mind-plan-memo.test.ts);
 * any goal or action set other than the villager tables takes the full search.
 */
export function planMind(state: PlanWorldState, goal: Goal, actions: readonly Action[]): PlanResult | null {
  if (actions !== mindActions || mindGoals[goal.id] !== goal) return plan(state, goal, actions);
  const key = mindPlanKey(state, goal);
  let result = mindPlanCache.get(key);
  if (result === undefined) {
    result = plan(state, goal, actions);
    mindPlanCache.set(key, result);
  }
  return result === null ? null : { steps: [...result.steps], cost: result.cost };
}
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

/** Return a zeroed deaths-by-cause record covering every death cause, so no
 *  disaster death is silently folded into 'other'. */
function emptyDeathsByCause(): Record<DeathCause, number> {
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
};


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

/** This year's deaths by cause, adding up to `deaths`. Older saves lack the
 *  causes: those deaths count as 'other', or the year's record would hold more
 *  deaths than causes and every later save of the town would be rejected. */
function readDeathsThisYear(state: WorldState, deaths: number): Record<DeathCause, number> {
  const causes = emptyDeathsByCause();
  const value = readStateField(state, 'deathsByCause') ?? {};
  if (typeof value !== 'object') throw new RangeError('settlement.setState: deathsByCause must be an object');
  let known = 0;
  for (const cause of Object.keys(causes) as DeathCause[]) {
    const n = readRecordField(value, cause) ?? 0;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw new RangeError(`settlement.setState: deathsByCause.${cause} must be a non-negative integer, got ${safeString(n)}`);
    }
    causes[cause] = n;
    known += n;
  }
  if (known > deaths) throw new RangeError(`settlement.setState: deathsByCause holds ${known} deaths but the year has ${deaths}`);
  causes.other += deaths - known;
  return causes;
}

/** The saved per-villager blocked-wait ticks: absent (older saves) means nobody
 *  waits; otherwise one non-negative integer per genealogy villager. */
function readBlockedWaits(value: unknown, villagers: number): number[] {
  if (value === undefined) return new Array<number>(villagers).fill(0);
  if (!Array.isArray(value) || value.length !== villagers) {
    throw new RangeError(`settlement.setState: blockedWaits must be an array of ${villagers} entries, got ${safeString(value)}`);
  }
  return value.map((ticks: unknown, i) => {
    if (typeof ticks !== 'number' || !Number.isInteger(ticks) || ticks < 0) {
      throw new RangeError(`settlement.setState: blockedWaits entry ${i} must be a non-negative integer, got ${safeString(ticks)}`);
    }
    return ticks;
  });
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
/** Read whether the town went hungry since the last harvest (HarvestSystem's
 *  starving-hands flag). Absent (an older save) defaults to false; a present
 *  value must be a boolean. Every read happens before any mutation. */
function readStarvedSinceHarvest(state: WorldState): boolean {
  const value = readStateField(state, 'starvedSinceHarvest');
  if (value === undefined) return false;
  if (typeof value !== 'boolean') {
    throw new RangeError(`settlement: starvedSinceHarvest must be a boolean, got ${safeString(value)}`);
  }
  return value;
}
/** Read the townsfolk's body reserve (FoodSystem). Absent (an older save)
 *  defaults to full; a present value must be a finite number >= 0. */
function readBodyReserveDays(state: WorldState): number {
  const value = readStateField(state, 'bodyReserveDays');
  if (value === undefined) return tuning.starvationGraceDays;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`settlement: bodyReserveDays must be a finite number >= 0, got ${safeString(value)}`);
  }
  return Math.min(tuning.starvationGraceDays, value);
}
/** Read the infant-death roll day from the restore state. Absent (an older
 *  save written before the field existed) defaults to -1, which makes the
 *  next tick roll as a fresh world would; a present value must be a finite
  *  integer in -1..currentDay so the restored town rolls infant deaths on the
  *  same day a continuous run would. Every read happens before any mutation. */
function readInfantDeathRollDay(state: WorldState, currentDay: number): number {
  const value = readStateField(state, 'lastInfantDeathDay');
  if (value === undefined) {
    return -1;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.floor(value) !== value
  ) {
    throw new RangeError(
      `settlement: lastInfantDeathDay must be a finite integer, got ${safeString(value)}`,
    );
  }
  if (value < -1 || value > currentDay) {
    throw new RangeError(
      `settlement: lastInfantDeathDay must be -1..${currentDay}, got ${safeString(value)}`,
    );
  }
  return value;
}

/** Read the cached construction weather from the restore state. Absent (an older
 *  save) means no day is cached yet, as in a fresh world. A present value must
 *  hold a finite temperature and precipitation and a day in -1..currentDay. Every
 *  read happens before any mutation. */
function readConstructionWeather(
  state: WorldState,
  currentDay: number,
): { day: number; temperature: number; precipitation: number } {
  const value = readStateField(state, 'constructionWeather');
  if (value === undefined) {
    return { day: -1, temperature: 6, precipitation: 0 };
  }
  if (typeof value !== 'object' || value === null) {
    throw new RangeError('settlement: constructionWeather must be an object');
  }
  let day: unknown;
  let temperature: unknown;
  let precipitation: unknown;
  try {
    ({ day, temperature, precipitation } = value as Record<string, unknown>);
  } catch {
    throw new RangeError('settlement: constructionWeather could not be read');
  }
  if (
    typeof day !== 'number' ||
    !Number.isInteger(day) ||
    day < -1 ||
    day > currentDay ||
    typeof temperature !== 'number' ||
    !Number.isFinite(temperature) ||
    typeof precipitation !== 'number' ||
    !Number.isFinite(precipitation)
  ) {
    throw new RangeError(
      `settlement: constructionWeather must hold a day in -1..${currentDay} and finite values`,
    );
  }
  return { day, temperature, precipitation };
}


/** Mutable simulation state exposed to registered systems through the
 * context. Scalar fields live here so systems can read and write them by
 * reference; arrays and objects are shared by reference too. */
interface SimState {
  population: number;
  food: number;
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
  readonly hasRiver: boolean;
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
type ContextHooks = Pick<SimContext, 'applyKill' | 'markGenealogyDeath' | 'recordDisasterEvent' | 'applyDisasterEffects'>;

/** A simulation system plugs into the settlement tick. Implement the hooks you
 * need and register with {@link Settlement.registerSystem}. Hooks run in
 * registration order: `onDay` systems (when the day changes), then `onYear`
 * systems (when the year changes), then `onTick` systems (every tick).
 *
 * The nine integration steps each provide one system and register it -- they
 * never need to edit this file. */
export interface SimSystem {
  readonly name: string;
  onInit?(ctx: SimContext): void;
  onTick?(ctx: SimContext): void;
  onDay?(ctx: SimContext): void;
  onYear?(ctx: SimContext): void;
}

// ------ built-in systems (existing behaviour moved onto the registry) ------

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

/** Stored food rots a little every day, by season, slower with a cellar
 *  (EconomySystem.foodPoolSpoilageKg). Runs just before FoodSystem. */
export class FoodSpoilageSystem implements SimSystem {
  readonly name = 'food-spoilage';
  onDay(ctx: SimContext): void {
    ctx.state.food -= ctx.economy.foodPoolSpoilageKg(ctx.state.food, ctx.clock.season);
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
    // more starve nobody. A context without an economy has no granary.
    const granaryKg = ctx.economy?.famineFoodKg() ?? 0;
    // The ration is set by all the food there is, larders included. Each home
    // then eats its share from its own larder (home-stock.ts), and only the
    // rest of the town eats at the store.
    const larderKg = ctx.households?.foodKg() ?? 0;
    const { ration } = eatFromStores(ctx.state.food + larderKg, granaryKg, need, daysToHarvest(ctx.clock.dayOfYear));
    const atStoreKg = ctx.households?.eatDay(ctx.state.population, ration) ?? need * ration;
    const fromPoolKg = Math.min(Math.max(0, ctx.state.food), atStoreKg);
    const fromGranaryKg = Math.min(granaryKg, atStoreKg - fromPoolKg);
    ctx.state.food = Math.max(0, ctx.state.food - fromPoolKg);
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

/** Advance the disaster system one game day and apply its effects to the settlement. */
class DisastersDaySystem implements SimSystem {
  readonly name = 'disasters-day';
  onDay(ctx: SimContext): void {
    if (ctx.state.population === 0) {
      // A collapsed town has no one to be affected; keep the clock ticking.
      return;
    }
    const dayOfYear = ctx.clock.dayOfYear;
    const season = ctx.clock.season;

    // Seasonal temperature with daily noise, clamped to seasonal bounds.
    const phase = (2 * Math.PI * (dayOfYear - 135)) / 360;
    const baseTemp = 6 + 12 * Math.cos(phase);
    let temperature = baseTemp + (ctx.weatherRng.nextFloat() - 0.5) * 8;
    // Cold snap: an occasional sharp winter temperature drop (climate data) that
    // can push the temperature below the cold-disaster threshold.
    if (season === 3 && ctx.weatherRng.nextFloat() < simData.climate.coldSnapProbability) {
      temperature -= simData.climate.coldSnapDrop;
    }
    const tMin = [-20, -5, -5, -20][season] ?? -20;
    const tMax = [24, 34, 34, 24][season] ?? 24;
    temperature = Math.min(tMax, Math.max(tMin, temperature));

    // Precipitation (mm) with a seasonal chance.
    const precipChance = [0.4, 0.3, 0.4, 0.5][season] ?? 0;
    const precipitation =
      ctx.weatherRng.nextFloat() < precipChance ? ctx.weatherRng.nextFloat() * 6 : 0;

    // Wind vector driving fire spread.
    const wind = {
      dx: ctx.weatherRng.nextFloat() * 2 - 1,
      dy: ctx.weatherRng.nextFloat() * 2 - 1,
    };

    const need = ctx.state.population * ctx.tuning.foodPerPersonPerDay;
    // What the town eats today, not whether its store is bare: a rationing
    // town is malnourished with grain still in the granary. The granary
    // counts too: FoodSystem eats it once the pool is bare.
    const stores = Math.max(0, ctx.state.food) + (ctx.households?.foodKg() ?? 0) + ctx.economy.famineFoodKg();
    const malnutrition = malnutritionShare(stores, need, daysToHarvest(dayOfYear));
    const capacity = ctx.state.houses * ctx.tuning.houseCapacity;
    const crowding = capacity > 0 ? Math.min(1, ctx.state.population / capacity) : 0;

    const inputs = {
      tick: ctx.clock.ticks,
      dayOfYear,
      season,
      temperature,
      precipitation,
      wind,
      foodStockKg: ctx.state.food,
      population: ctx.state.population,
      herdSize: ctx.economy.getTotalAnimals(),
      cropAcres: ctx.state.farms,
      wolfPop: ctx.state.wolfPop,
      hasHealer: ctx.economy.hasBuilding('herbalist'),
      hasQuarantine: ctx.economy.hasBuilding('herbalist'),
      hasTrader: ctx.economy.hasBuilding('tradingPost'),
      hasMigrant: false,
      hasRiver: ctx.hasRiver,
      malnutrition,
      crowding,
    };

    const outcome = ctx.disasters.advanceDay(inputs);
    ctx.applyDisasterEffects(outcome, malnutrition);
    for (const event of outcome.events) {
      ctx.recordDisasterEvent(event);
    }

    // Wolf population: breed in warm seasons, thin in winter.
    if (season === 3) {
      ctx.state.wolfPop = Math.max(0, ctx.state.wolfPop - 1);
    } else if (ctx.weatherRng.nextFloat() < 0.1) {
      ctx.state.wolfPop = Math.min(30, ctx.state.wolfPop + 1);
    }
  }
}

/** Flush the just-completed year's record and reset the per-year counters. */
class YearFlushSystem implements SimSystem {
  readonly name = 'year-flush';
  onYear(ctx: SimContext): void {
    const recordYear = ctx.state.completedYears + 1;
    ctx.state.records.push({
      year: recordYear,
      population: ctx.state.population,
      births: ctx.state.birthsThisYear,
      deaths: ctx.state.deathsThisYear,
      food: Math.max(0, ctx.state.food),
      deathsByCause: { ...ctx.state.deathsByCause },
    });
    const elapsedYear = Math.floor(ctx.clock.ticks / TICKS_PER_YEAR);
    ctx.state.completedYears = elapsedYear;
    ctx.state.birthsThisYear = 0;
    ctx.state.deathsThisYear = 0;
    ctx.state.deathsByCause = emptyDeathsByCause();
  }
}

const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;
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
function daysToHarvest(dayOfYear: number): number {
  return ((HARVEST_DAY_OF_YEAR - dayOfYear + DAYS_PER_YEAR) % DAYS_PER_YEAR) + 1;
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
    // Only the fields the town has hands for are brought in, and starving hands
    // do less: a famine that thins and weakens the town shrinks the next harvest.
    const labour = ctx.tuning.harvestLabour;
    const hands = harvestHands(ctx.genealogy.byStage(), ctx.state.starvedSinceHarvest, labour);
    ctx.state.starvedSinceHarvest = false;
    const kgPerField = ctx.tuning.farmYieldPerYear * harvest.factor;
    // And only what the store wants: a full store leaves the surplus in the field.
    const wanted = fieldsWanted({
      fields: ctx.state.farms,
      storeKg: ctx.state.food,
      population: ctx.state.population,
      foodPerPersonPerDay: ctx.tuning.foodPerPersonPerDay,
      kgPerField,
      targetDays: ctx.tuning.foodStoreTargetDays,
      yearMargin: simData.council.foodFieldMargin,
    });
    const fields = Math.min(wanted, fieldsBroughtIn(ctx.state.farms, hands, labour.workersPerField));
    ctx.state.food += fields * kgPerField;
  }
}


/** Drive the town economy every tick; its daily activity runs on day boundaries. */
class EconomyTickSystem implements SimSystem {
  readonly name = 'economy-tick';
  onTick(ctx: SimContext): void {
    const { households, clock, state } = ctx;
    // Each home burns its own wood; only campers burn the store's.
    let hearthKg: number | undefined;
    if (ctx.dayChanged && households) {
      if (EconomySystem.heatingSeason(clock.season)) hearthKg = households.burnDay(state.population);
      else households.hearthsOut();
    }
    ctx.economy.tick(clock.ticks, clock.season, state.population, ctx.dayChanged, hearthKg);
  }
}
class TradeAndMigrationSystem implements SimSystem {
  readonly name = 'trade-and-migration';
  /** Last calendar month processed, so month-boundary logic runs once per month. */
  private lastMonth = -1;
  /** Earliest month a new migrant group may be considered (cooldown between groups). */
  private nextMigrantMonth = 0;
  /** Migrant groups admitted this calendar year (capped by migrant.groupsPerYear). */
  private migrantsThisYear = 0;
  /** Trade and migrant decisions logged this run, drained by the settlement layer. */
  private readonly events: string[] = [];

  /** @param admit brings an admitted group into the town as villagers (Settlement.admitSettlers). */
  constructor(private readonly admit: (count: number, tick: number) => void) {}

  onInit(ctx: SimContext): void {
    this.lastMonth = ctx.clock.month;
  }

  onYear(ctx: SimContext): void {
    this.migrantsThisYear = 0;
    // Reset the intake cooldown relative to the new year's first month so
    // council consideration runs in every year, not only the first.
    this.nextMigrantMonth = ctx.clock.month;
  }

  onTick(ctx: SimContext): void {
    const month = ctx.clock.month;
    if (month === this.lastMonth) return;
    this.lastMonth = month;
    this.handleMonthChange(ctx);
  }

  private handleMonthChange(ctx: SimContext): void {
    const month = ctx.clock.month;
    const season = ctx.clock.season;
    const arrived = ctx.economy.traderVisit(season);
    if (arrived) {
      const seasonName = ['Spring', 'Summer', 'Autumn', 'Winter'][season] ?? 'Spring';
      this.events.push(`economy: trader arrived in ${seasonName} and bartered at the trading post`);
    }

    if (month >= this.nextMigrantMonth) {
      this.nextMigrantMonth = month + 2; // consider a new group every other month
      this.considerMigrants(ctx);
    }
  }

  private considerMigrants(ctx: SimContext): void {
    const groupSize = migrantTuning.groupSize;
    const { accept, reasons } = migrantIntake(
      {
        everSettled: ctx.genealogy.getVillagers().length > 0,
        population: ctx.state.population,
        housingCapacity: ctx.state.houses * ctx.tuning.houseCapacity,
        food: ctx.state.food,
        foodPerPersonPerDay: ctx.tuning.foodPerPersonPerDay,
        admittedThisYear: this.migrantsThisYear,
      },
      migrantTuning,
    );
    if (accept) {
      this.migrantsThisYear += 1;
      this.admit(groupSize, ctx.clock.ticks);
      const disease = ctx.economy.admitMigrants(groupSize);
      this.events.push(`economy: admitted ${groupSize} migrant(s); disease=${disease}`);
      if (disease) {
        ctx.disasters.seedDisease(1);
        this.events.push('economy: migrants introduced disease');
      }
    } else {
      this.events.push(`economy: refused ${groupSize} migrant(s) — ${reasons.join('; ')}`);
    }
  }

  /** Drain the trade/migrant decision log. */
  drainEvents(): string[] {
    const out = [...this.events];
    this.events.length = 0;
    return out;
  }
  /** Snapshot the trade-and-migration system state for save/load. */
  getState(): { lastMonth: number; nextMigrantMonth: number; migrantsThisYear: number } {
    return {
      lastMonth: this.lastMonth,
      nextMigrantMonth: this.nextMigrantMonth,
      migrantsThisYear: this.migrantsThisYear,
    };
  }

  /** Restore trade-and-migration system state from a validated save. */
  setState(value: { lastMonth: number; nextMigrantMonth: number; migrantsThisYear: number }): void {
    this.lastMonth = value.lastMonth;
    this.nextMigrantMonth = value.nextMigrantMonth;
    this.migrantsThisYear = value.migrantsThisYear;
  }
}

/** Which houses stand, as a key (Settlement.homesStanding). */
const standingKey = (standing: readonly boolean[]): string => standing.map((s) => (s ? '1' : '0')).join('');

export class Settlement {
  private readonly clock: GameClock;
  private readonly rng: Xoshiro128StarStar;
  private readonly genealogy: Genealogy;
  /** Previous game day, used to advance genealogy once per day. */
  private previousDay = -1;
  /** Mutable state exposed to registered systems. */
  private readonly state: SimState;
  /** The town economy: production chains, stocks, agriculture, livestock, trade. */
  private readonly economy: EconomySystem;
  /** The disaster system: fire, disease, famine, cold, storms, wildlife. */
  private readonly disasters: Disasters;
  /** Cumulative disaster census: one entry per naturally-occurring disaster event. */
  private readonly disasterEvents: DisasterEvent[] = [];
  /** Whether this world has a river (flood risk). Fixed at worldgen from the seed. */
  private readonly hasRiver: boolean;
  /** Dedicated weather stream for disaster inputs (temperature noise, precipitation,
   *  wind). Kept separate from the main sim rng so disaster draws do not perturb
   *  births, deaths or harvests. */
  private readonly weatherRng: Xoshiro128StarStar;
  /** Registered simulation systems, in registration order. Append-only. */
  private readonly systems: SimSystem[] = [];
  /** ECS world holding the settlers as Villager entities with Needs components. */
  private world!: World;
  /** Population and houses at the last home rebalance; NaN forces one (fresh
   *  or restored world). Two numbers, not a string key: compared every tick. */
  private homesPopulation = NaN;
  private homesHouses = NaN;
  /** Standing houses at the last home rebalance: when one is finished (or
   *  ruined) the town re-spreads its homes on the next game hour. */
  private homesStanding = '';
  /** Cached grief/joy mood offsets and the key they were computed for (lifeEventMoodNow). */
  private lifeMood: Float64Array | null = null;
  private readonly lifeMoodKey = { day: -1, records: -1, population: -1 };
  /** Each villager's home/family/work/food mood offset, refreshed hourly (situationMoodNow). */
  private situationMood: Map<Entity, number> | null = null;
  /** Steps every villager's needs each tick and reports needs-driven deaths. */
  private readonly needsSystem: NeedsSystem;
  /** The lifecycle system: aging, courtship, conception, birth, death, burial, grief. */
  private readonly lifecycle: LifecycleSystem;
  /** genealogy record id -> world entity id, kept in sync by rebuildWorldFromGenealogy/reconcileLifecycle. */
  private readonly genealogyToEntity = new Map<number, Entity>();
  /** world entity id -> genealogy record id, inverse of genealogyToEntity. */
  private readonly entityToGenealogy = new Map<Entity, number>();
  /** Needs-driven deaths this tick, filled by the needs system and drained by reconcileLifecycle. */
  private readonly needsDeathsThisTick: Array<{ entity: Entity; cause: DeathCause }> = [];
  /** Each home's own food and firewood, filled by residents' hauls (home-stock.ts). */
  private readonly households = new Households({
    tents: tuning.startingHouses,
    standing: () => this.homesStanding,
    genealogyOf: (entity) => this.entityToGenealogy.get(entity) ?? Infinity,
  });
  /** Cached once per tick: whether the town store can feed those who eat at it. */
  private storeHasFood = false;
  /** Cached once per tick: whether the store has wood for the camp fire. */
  private storeHasFirewood = false;
  /** Cached once per tick: a famine, when FoodSystem alone decides who starves. */
  private famine = false;
  /** Cached once per tick: winter, when hearths burn and the open is cold. */
  private hearthsBurn = false;
  /** Cached once per tick: an hour when villagers eat. */
  private mealtime = false;
  /** Cached once per tick: living villagers per home (index == home id). */
  private homeOccupancy: number[] = [];
  /** Movement cost grid built from the world terrain (null when no world is bound). */
  private readonly moveGrid: CostGrid | null = null;
  /** Moves villagers toward their destination each tick (null when no world is bound). */
  private readonly movement: MovementSystem | null = null;
  /** Each working villager's job (workplace, skill, tile), reassigned hourly. */
  private jobs = new Map<Entity, Job>();
  /** The game hour `jobs` was assigned in; -1 forces an assignment. */
  private jobsHour = -1;
  /** Whether `jobs` was assigned with building stopped by frost. */
  private jobsFrozen = false;
  /** Hauls items between stockpiles and item piles each tick (no-op until haul
   *  jobs and item piles exist in the world; construction creates those later). */
  private readonly haulSystem = new HaulSystem({
    withdraw: (good, kg) => this.withdrawFromStore(good, kg),
    deposit: (home, good, kg, carrier) => this.depositAtHome(home, good, kg, carrier),
  });
  /** Workers carry their workplace's output to the town stockpile (haul.ts). */
  private workLoads = new WorkLoadSystem();
  /** Applies spoilage to stored stocks each tick, keyed to the current season
   *  (no-op until stockpile entities exist in the world). */
  private readonly storageSystem = new StorageSystem();
  /** The construction state machine: advances each `Building` through its state machine each tick. */
  private readonly construction = new ConstructionSystem();
  /** Skills, relationships, mood and gossip for every villager, stepped each tick. */
  private readonly skills = new SkillSocialSystem();
  /** What the civic buildings do once standing (town board, burial ground,
   *  school, chapel, bridge), stepped once a day. A bridge opens its water tile. */
  private readonly civic = new CivicSystem(this.skills, (x, y, open) =>
    this.movement?.setTile(x, y, open ? { walkable: true, cost: civicTuning.bridgeMoveCost } : { walkable: false, cost: 0 }),
  );
  /** Evenings at the tavern: who comes, where they stand, what they drink. */
  private readonly tavern = new TavernSystem(this.skills, {
    genealogyOf: (entity) => this.entityToGenealogy.get(entity),
    walkable: (x, y) => this.moveGrid === null || this.moveGrid.cost(x, y).walkable,
    aleInStore: () => this.economy.getStock('ale'),
    drawAle: (amount) => this.economy.withdraw('ale', amount),
    noTravel: () => this.movement === null,
  });
  /** The nearest one-tile water crossing to the camp (null without a map). */
  private readonly bridgeSite: { x: number; y: number } | null;
  /** Monthly trader visits and council migrant intake (trading post, migration). */
  private readonly tradeMigration = new TradeAndMigrationSystem((count, tick) => this.admitSettlers(count, tick));
  /** The town stockpile ECS entity that supplies construction materials (created lazily). */
  private townStockpile: Entity | null = null;
  /** Where the founders camp: settlers spawn around it and the council treats
   *  it as home until the town has homes. (0,0) when no world is bound. */
  private readonly camp: CampOrigin;
  /** The founders' camp around a fire on `camp`: tents, stockpile and a spot
   *  by the fire per founder. Null for a world founded with no settlers. */
  private readonly campPlan: CampLayout | null;
  /** Where a founder with no job chops or gathers while the camp stands
   *  (camp.ts campChoreSites); empty without a map. */
  private readonly choreSites: ReadonlyArray<CampChoreSite> = [];

  /** Construction weather for the current game day, computed once per day. */
  private constructionTemperature = 6;
  private constructionPrecipitation = 0;
  private constructionWeatherDay = -1;

  /**
   * @param options.settlers founding settlers; defaults to the tuned
   *   `startingPopulation`. 0 starts an empty world (BRIEF M1: "20 simulated
   *   years with no settlers"). Must be a finite non-negative integer.
   */
  constructor(seed: number, world?: GameWorld, options?: { settlers?: number }) {
    this.camp = world ? campOrigin(world) : { x: 0, y: 0 };
    this.bridgeSite = world ? findBridgeSite(world, this.camp, civicTuning.bridgeMaxDistance) : null;
    let rawSettlers: unknown;
    try {
      rawSettlers = options?.settlers ?? tuning.startingPopulation;
    } catch {
      throw new RangeError('settlement: options.settlers could not be read');
    }
    if (
      typeof rawSettlers !== 'number' ||
      !Number.isFinite(rawSettlers) ||
      rawSettlers < 0 ||
      Math.floor(rawSettlers) !== rawSettlers
    ) {
      throw new RangeError(
        `settlement: settlers must be a finite non-negative integer, got ${typeof rawSettlers === 'number' ? String(rawSettlers) : `<${typeof rawSettlers}>`}`,
      );
    }
    const settlers: number = rawSettlers;
    this.campPlan =
      settlers > 0
        ? campLayout(this.camp, {
            tents: tuning.startingHouses,
            settlers,
            campable: world ? (x, y) => isCampable(world, x, y) : (x, y) => x >= 0 && y >= 0,
          })
        : null;
    // Camp chores need a map to walk out on; without one everyone is at work anyway.
    if (world && this.campPlan) {
      const clearing = campClearing(world);
      this.choreSites = campChoreSites(this.camp, {
        count: settlers,
        campable: (x, y) => isCampable(world, x, y),
        grove: (x, y) => inTreelineGrove(clearing, x, y),
      });
    }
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
    this.state = {
      population: settlers,
      food: tuning.startingFood,
      farms: tuning.startingFarms,
      houses: tuning.startingHouses,
      birthsThisYear: 0,
      deathsThisYear: 0,
      completedYears: 0,
      lastHarvestYear: -1,
      starvedSinceHarvest: false,
      bodyReserveDays: tuning.starvationGraceDays,
      deathsByCause: emptyDeathsByCause(),
      records: [],
      /** Road tiles ("x,y") laid by the council to connect construction sites. */
      roadTiles: new Set<string>(),
      /** Construction sites the council has placed (tile + building type). */
      buildings: [],
      wolfPop: 4,
    };
    this.genealogy = new Genealogy(seed, () => this.clock.ticks);
    this.genealogy.init(settlers);
    this.needsSystem = new NeedsSystem();
    this.lifecycle = new LifecycleSystem(seed);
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
    // The settlers' herd (data/sim.json livestock.startingHerd) is the only
    // source of wool, milk and leather until a trader brings more.
    this.economy.addPasture();
    for (const [species, count] of Object.entries(simData.livestock.startingHerd)) {
      this.economy.addAnimals(species, count);
    }
    // Disaster geography: a small fixed grid representing the town layout.
    // Wooden structures are flammable so fire can ignite and spread naturally;
    // the well lets bucket lines extinguish flames. The river flag enables
    // flood risk on seeded worlds.
    this.hasRiver = this.rng.nextBoolean(0.4);
    this.weatherRng = new Xoshiro128StarStar((seed * 2654435761) | 0);
    const dWidth = 12;
    const dHeight = 12;
    this.disasters = new Disasters(seed, dWidth, dHeight);
    // The well at the grid centre stands on the camp tile: disaster grid
    // (gx, gy) is world tile camp + (gx, gy) - DISASTER_GRID_CENTRE.
    const wellIndex = DISASTER_GRID_CENTRE * dWidth + DISASTER_GRID_CENTRE; // (6, 6)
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
    if (world) {
      this.moveGrid = buildCostGrid(world);
      this.movement = new MovementSystem(this.moveGrid, (entity) => this.jobs.get(entity)?.tile ?? null, (entity) =>
        this.tavern.seatOf(this.world, entity, this.clock.ticks),
      );
    }
    // Register the built-in behaviour as systems, in tick order. Integration
    // steps register additional systems via registerSystem(); none of them
    // edit this file.
    this.registerSystem(new GenealogyAgeingSystem());
    this.registerSystem(new FoodSpoilageSystem());
    this.registerSystem(new FoodSystem());
    this.registerSystem({ name: 'fire-map', onDay: () => this.layFireMap() });
    this.registerSystem(new DisastersDaySystem());
    this.registerSystem(new YearFlushSystem());
    this.registerSystem(new HarvestSystem());
    this.registerSystem(new EconomyTickSystem());
    this.registerSystem(this.tradeMigration);

    // Wire per-villager needs into the tick. Runs after the built-in onTick
    // systems so it sees the day's economy stocks; unmet needs deal health
    // damage and can kill, folding deaths into the settlement counts.
    this.registerSystem({
      name: 'needs',
      onTick: (ctx: SimContext): void => {
        // In a famine the town rations and forages, and FoodSystem decides who
        // starves (starvationDeathsToday: an unfed villager survives about
        // starvationGraceDays). The survivors eat scraps, so the needs engine
        // must not also starve every villager two days after the store empties.
        // An empty pool beside a stocked granary is not hunger: FoodSystem
        // feeds the town from the granary.
        this.famine = ctx.disasters.isFamine();
        this.storeHasFood = this.inStore('food');
        this.storeHasFirewood = this.inStore('firewood');
        this.countHomeOccupancy(this.homeOccupancy);
        // Purpose reads each villager's workplace. A fresh world (init or a
        // load) has none until the jobs system runs later this tick, so assign
        // them first; otherwise a loaded town would feel idle for one tick and
        // diverge from the continuous run.
        if (this.jobsHour === -1) this.refreshJobs(ctx.clock.ticks, true);
        if (ctx.clock.timeOfDay === COAT_WEAR_MINUTE) wearCoats(this.world);
        this.needsDeathsThisTick.length = 0;
        this.setSharedNeedsInput();
        for (const { cause, entity } of this.needsSystem.tick(
          this.world,
          1,
          (entity, villager, needs, clothing) =>
            this.makeNeedsInput(entity, villager, needs, clothing),
        )) {
          if (ctx.state.population <= 0) break;
          this.needsDeathsThisTick.push({ entity, cause });
        }
        // Needs-driven deaths are reconciled by the lifecycle system (registered
        // just below) so population and genealogy stay in sync in one place.
      },
    });

    this.registerSystem({
      name: 'lifecycle',
      onInit: (_ctx: SimContext): void => {
        this.rebuildLifecycleMap(this.world);
      },
      onTick: (_ctx: SimContext): void => {
        // A mother conceives and gives birth only with a free slot in her own home,
        // so homes must be spread evenly over the living whenever anyone was born or
        // died (by any cause) or a house was added. Only the lifecycle reads homes.
        if (_ctx.state.population !== this.homesPopulation || _ctx.state.houses !== this.homesHouses) {
          this.rebalanceHomes();
        }
        const { births, deaths } = this.lifecycle.tick(this.world, _ctx.tick, {
          totalHouses: _ctx.state.houses,
          houseCapacity: _ctx.tuning.houseCapacity,
          population: _ctx.state.population,
          famine: _ctx.disasters.isFamine(),
          // Fewer conceptions on a thin store (lifecycle fertilityFoodFactor).
          foodReserveDays:
            Math.max(0, _ctx.state.food) / (Math.max(1, _ctx.state.population) * _ctx.tuning.foodPerPersonPerDay),
        });
        this.reconcileLifecycle(_ctx, births, deaths);
        if (births.length > 0 || deaths.length > 0) this.rebalanceHomes();
      },
    });

    // The labour market: once per game hour every working-age villager takes
    // a job (a site to build, a workshop, a field), so 'work at job' leads
    // somewhere once the founding sites are finished.
    this.registerSystem({
      name: 'jobs',
      onTick: (ctx: SimContext): void => this.refreshJobs(ctx.clock.ticks),
    });

    // Wire utility AI and the GOAP planner into the tick. Every thinking
    // villager scores goals from needs, job duties, time of day, weather and
    // personality, then the planner produces an action plan for the chosen
    // goal. Runs after the needs system so it sees the day's updated needs.
    this.registerSystem({
      name: 'mind',
      onTick: (ctx: SimContext): void => {
        const tick = ctx.clock.ticks;
        // Thinking is staggered: on most ticks nobody is due, so skip building
        // the per-tick context (a stocks copy and a closure set) entirely.
        // Dawn wakes the sleepers. Waiting for each one's think slot kept the
        // whole town in bed until nearly 07:00 (villager ids are small, so the
        // slots bunch at the end of the hour).
        const dawn = !isNightTime(ctx.clock.timeOfDay) && isNightTime((ctx.clock.timeOfDay + TICKS_PER_DAY - 1) % TICKS_PER_DAY);
        if (dawn) {
          for (const [, villager, mind] of this.world.query(Villager, MindComponent)) {
            if (!villager.dead && mind.currentGoalId === 'sleep') interrupt(mind);
          }
        }
        // A worker thinks as its break starts and ends (jobs.ts onWorkBreak).
        // Only around noon: scanning the town on every tick cost real time.
        if (breaksMayTurn(ctx.clock.timeOfDay)) {
          for (const [entity, villager, mind] of this.world.query(Villager, MindComponent)) {
            if (villager.dead || !this.jobs.has(entity)) continue;
            const minutes = minutesIntoBreak(ctx.clock.timeOfDay, this.entityToGenealogy.get(entity) ?? 0);
            if (minutes === 0 || minutes === 60) interrupt(mind);
          }
        }
        this.tavern.callTime(this.world, tick);
        if (!this.anyMindDue(tick)) return;
        const campFood = ctx.state.food + ctx.economy.famineFoodKg();
        const campFirewood = ctx.economy.getStock('firewood');
        const timeOfDay = ctx.clock.timeOfDay;
        const night = isNightTime(timeOfDay);
        const season = ctx.clock.season;
        const temperature = this.outdoorTemperature();
        const weather = 'clear';
        const self = this;
        const builder: MindContextBuilder = {
          motives: (entity: number): readonly Motive[] => {
            const needsC = self.world.getComponent(entity, NeedsComponent);
            if (!needsC) return [];
            const m: Motive[] = [];
            const consider = (id: string, type: MotiveType, need: string | undefined, basePriority: number, enough = NEED_SATISFIED): void => {
              if (need !== undefined) {
                const value = (needsC as unknown as Record<string, number>)[need];
                if (value !== undefined && value > enough) return;
              }
              m.push({ id, type, basePriority, need: need ?? undefined, facts: {}, isSatisfied: () => false });
            };
            consider('eat', 'survival', 'hunger', 0.5);
            consider('drink', 'survival', 'thirst', 0.5);
            // Cold sends a villager home; once by its fire it warms right
            // through before it goes out again, not back out at the first
            // degree.
            consider('warmth', 'survival', 'warmth', 0.5, !night && self.warmingAtHome(entity) ? WARMED_THROUGH : NEED_SATISFIED);
            // At night everyone goes home to sleep; a tired villager by day
            // rests where it stands. Sleep scores a flat SLEEP_PRIORITY: above
            // work at night (base plus diligence, no day boost), level with or
            // below any need gone under the threshold, so a hungry or sick
            // villager sees to that first.
            if (night) consider('sleep', 'personal', undefined, SLEEP_PRIORITY);
            else consider('rest', 'personal', 'rest', 0.5);
            // Company, purpose and safety wait for the morning: their urgency
            // grows past SLEEP_PRIORITY as the need falls, and a jobless
            // villager low on purpose stood 'looking for work' in the street
            // all night instead of going to bed. At home asleep it is sheltered.
            // One with a job works by day and leaves it for company or a home
            // only on its break (jobs.ts onWorkBreak); its purpose is its job.
            const employed = self.jobs.has(entity);
            const free = !night && (!employed || onWorkBreak(timeOfDay, self.entityToGenealogy.get(entity) ?? 0));
            if (free) consider('socialize', 'social', 'social', 0.3);
            // Work is a duty only for a villager with a job: one with none
            // used to keep the 'work' goal for days with nowhere to go.
            if (employed) consider('work', 'duty', undefined, 0.4);
            if (!night && !employed) consider('purpose', 'personal', 'purpose', 0.3);
            if (free) consider('safety', 'personal', 'safety', 0.3);
            consider('health', 'survival', 'health', 0.8);
            // An evening at the tavern beats work, never hunger, cold or illness.
            if (!m.some((motive) => motive.type === 'survival') && self.tavern.seatOf(self.world, entity, tick) !== null) {
              consider(TAVERN_GOAL, 'personal', undefined, TAVERN_PRIORITY);
            }
            // Lowest of all and need-free, so it wins only when nothing else
            // is on the list: a villager with no job and no pressing need
            // takes leisure instead of thinking up no goal at all.
            consider('leisure', 'personal', undefined, 0.1);
            return m;
          },
          build: (entity: number, _tick: number, knowledge: KnowledgeComponent): ScoreContext => {
            const needsC = self.world.getComponent(entity, NeedsComponent)!;
            const villager = self.world.getComponent(entity, Villager)!;
            // The fact copy is built on first read: a villager knows ever more
            // facts as gossip spreads, and the scorer does not read them, so
            // copying them on every think was a steady share of the tick.
            let knownFacts: Record<string, unknown> | null = null;
            return {
              get knownFacts(): Record<string, unknown> {
                if (knownFacts === null) {
                  knownFacts = {};
                  for (const [key, entry] of Object.entries(knowledge.knownFacts)) {
                    knownFacts[key] = entry.value;
                  }
                }
                return knownFacts;
              },
              needs: {
                hunger: needsC.hunger, thirst: needsC.thirst, warmth: needsC.warmth, rest: needsC.rest,
                health: needsC.health, social: needsC.social, safety: needsC.safety, purpose: needsC.purpose, mood: needsC.mood,
              },
              traits: villager.traits,
              timeOfDay,
              season,
              temperature,
              weather,
              jobDuty: null,
              familyObligations: [],
            };
          },
          worldState: (entity: number): PlanWorldState => {
            const needsC = self.world.getComponent(entity, NeedsComponent)!;
            // It eats and warms itself from its own home's stock; a camper,
            // from the store beside the camp fire.
            const home = self.households.stockOf(self.world.getComponent(entity, Villager)!.home);
            const foodStock = home ? home.foodKg : campFood;
            const firewoodStock = home ? home.firewoodKg : campFirewood;
            return {
              // Where the villager really stands: a plan that needs home
              // (sleep, the hearth, the larder) walks there first.
              at: self.isAtHome(entity) ? 'home' : 'away',
              fed: false, drunk: false, warm: false, rested: false, worked: false, socialized: false,
              purposeful: false, safe: false, healthy: false, idled: false, merry: false,
              hunger: needsC.hunger, thirst: needsC.thirst, warmth: needsC.warmth, rest: needsC.rest,
              // Every need a goal reads: without purpose and safety here those
              // goals read as met (?? 1) and a villager in want of them idled.
              health: needsC.health, social: needsC.social, purpose: needsC.purpose, safety: needsC.safety,
              foodStock, firewoodStock, timeOfDay, season, temperature, weather,
            };
          },
          goalFor: (motiveId: string): Goal | null => mindGoals[motiveId] ?? null,
          actions: (): readonly Action[] => mindActions,
          plan: planMind,
        };
        for (const [entity, villager, _needs, mind] of self.world.query(
          Villager,
          NeedsComponent,
          MindComponent,
        )) {
          if (villager.dead) continue;
          const knowledge = self.world.getComponent(entity, KnowledgeComponent);
          if (!knowledge) continue;
          think(entity, tick, mind, knowledge, builder);
        }
      },
    });
    // Wire pathfinding and movement into the tick. Runs after the mind
    // system so a villager whose plan says "go home" walks toward its home
    // tile, one tile per tick, along an HPA* path. Null when no world is
    // bound (tests that construct Settlement without a world get no movement).
    if (this.movement) {
      this.registerSystem({
        name: 'movement',
        onTick: (_ctx: SimContext): void => {
          this.movement!.tick(this.world);
        },
      });
    }
    // Wire hauling and storage into the tick. Runs after the built-in systems.
    // Both are no-ops until stockpile/item-pile/haul-job entities exist in the
    // world (construction and economy create those in later steps), so ticking
    // a world with no such entities is safe.
    this.registerSystem({
      name: 'storage',
      onTick: (ctx: SimContext): void => {
        this.storageSystem.tick(this.world, ctx.clock.season);
      },
    });
    this.registerSystem({
      name: 'haul',
      onTick: (ctx: SimContext): void => {
        // Workers due a load pick it up at their job and carry it to the
        // town stockpile (once construction has made one).
        if (this.townStockpile) {
          const loaded = this.workLoads.tick(this.world, ctx.clock.ticks, this.workersDueLoad(ctx.clock.ticks), this.townStockpile);
          // Its 'work at job' step ended on arrival; re-plan so it walks
          // straight back to work once the load is in.
          for (const entity of loaded) {
            const mind = this.world.getComponent(entity, MindComponent);
            if (mind) interrupt(mind);
          }
          if (ctx.dayChanged) {
            this.workLoads.useYardGoods(this.world, this.townStockpile);
            this.workLoads.pruneJobs(this.world);
          }
        }
        this.haulSystem.tick(this.world);
        // Finished jobs are done: drop them once a day so every haul and
        // construction scan stays proportional to live work, not to the
        // whole history of the settlement. Workers' load jobs are kept for
        // their next load (WorkLoadSystem).
        if (ctx.dayChanged) {
          const delivered: Entity[] = [];
          for (const [job, comp] of this.world.query(HaulJob)) {
            if (comp.state === 'delivered' && !this.workLoads.ownsJob(job)) delivered.push(job);
          }
          for (const job of delivered) this.world.destroyEntity(job);
        }
      },
    });
    // Homes: by day, on the hour, each home running low sends someone to
    // storage for more (home-stock.ts), and whoever wears a worn-out coat
    // goes there for a new one (coats.ts). After movement and hauling, so whoever
    // sets off takes its first step next tick, not a second one this tick.
    this.registerSystem({
      name: 'home-stocks',
      onDay: (ctx: SimContext): void => {
        const left = this.households.clearEmptyHomes();
        ctx.state.food += left.food;
        ctx.economy.putBack('firewood', left.firewood);
      },
      onTick: (ctx: SimContext): void => {
        if (ctx.clock.ticks % 60 !== 0 || isNightTime(ctx.clock.timeOfDay)) return;
        const yard = (): Entity => this.ensureTownStockpile();
        const sent = this.households.sendForGoods((good) => this.inStore(good), yard);
        const takeCoat = (): boolean => this.withdrawFromStore('clothing', 1) > 0;
        sent.push(...sendForCoats(this.world, ctx.economy.getStock('clothing'), takeCoat, yard));
        for (const entity of sent) {
          // Its old route starts where it no longer is once the trip is done,
          // and a worker's 'work at job' step ended on arrival: drop the route
          // and think again, so it walks back to work from its door.
          const move = this.world.getComponent(entity, Movement);
          if (move) Object.assign(move, new Movement());
          const mind = this.world.getComponent(entity, MindComponent);
          if (mind) mind.interrupted = true;
        }
      },
    });
    this.registerSystem({
      name: 'construction',
      onTick: (ctx: SimContext): void => {
        const weather = this.constructionWeather(ctx);
        this.construction.tick(this.world, weather);
        // The day's weather is drawn after midnight's job round: when frost
        // sets in or lifts, the next tick assigns jobs again, just as the
        // first tick of a town loaded here does.
        if (buildingFrozen(weather) !== this.jobsFrozen) this.jobsHour = -1;
        // Once a day the economy learns which workshops stand (active or
        // damaged), so a finished smithy smiths and a burned one stops.
        if (ctx.dayChanged) this.economy.setBuildingCounts(this.workingBuildingCounts());
      },
    });
    // Civic buildings act once a day, before skills reads the gathering place
    // and the burial mood penalty they set.
    this.registerSystem({
      name: 'civic',
      onTick: (ctx: SimContext): void => {
        if (!ctx.dayChanged) return;
        const stocks = new Map<string, number>([['food', ctx.state.food]]);
        for (const [id, qty] of this.economy.getStocks()) stocks.set(id, qty);
        this.civic.onDay(this.world, {
          tick: ctx.clock.ticks,
          day: Math.floor(ctx.clock.ticks / TICKS_PER_DAY),
          stocks,
          dead: this.deadCount(),
        });
      },
    });
    // The tavern serves whoever has arrived (tavern.ts), before skills reads
    // the mood it lifts.
    this.registerSystem({ name: 'tavern', onTick: (ctx: SimContext): void => this.tavern.tick(this.world, ctx.clock.ticks) });
    // Wire skills, relationships, mood and gossip into the tick. Runs after the
    // mind system so it sees each villager's chosen goal, and after the needs
    // system so it can write the computed mood into needs.mood.
    this.registerSystem({
      name: 'skills',
      onTick: (ctx: SimContext): void => {
        const tick = ctx.clock.ticks;
        // Skills practiced this tick are spared; everything else decays slowly.
        this.skills.decay(this.world, tick);
        const lifeMood = this.lifeEventMoodNow(ctx);
        const situation = this.situationMoodNow(tick);
        const mourning = this.civic.burialMoodPenalty();

        const socializers: Entity[] = [];
        // Once a game hour, villagers at work at the same workplace bond as a crew.
        const crews = tick % 60 === 0 ? new Map<Entity, Entity[]>() : null;
        for (const [entity, villager, needs, mind] of this.world.query(
          Villager,
          NeedsComponent,
          MindComponent,
          KnowledgeComponent,
        )) {
          if (villager.dead) continue;

          // A villager standing at their job practices that job's skill.
          if (this.isAtWork(entity, mind)) {
            const job = this.jobs.get(entity)!;
            this.skills.practice(this.world, entity, job.skill, tick);
            if (crews !== null) {
              const crew = crews.get(job.workplace);
              if (crew) crew.push(entity);
              else crews.set(job.workplace, [entity]);
            }
          }
          // Villagers seeking company meet and exchange gossip.
          if (mind.currentGoalId === 'socialize') {
            socializers.push(entity);
          }

          // Mood: felt needs, moved by their own lot (home, family, work,
          // food), grief/joy and recorded mood events.
          const gid = this.entityToGenealogy.get(entity);
          needs.mood = villagerMood(
            needs,
            (gid === undefined ? 0 : (lifeMood[gid] ?? 0)) + (situation.get(entity) ?? 0) - mourning,
            this.skills.moodScore(this.world, entity, tick),
          );
        }

        // Pair socializers in entity-id order; each pair meets and gossips.
        for (let i = 0; i + 1 < socializers.length; i += 2) {
          const a = socializers[i];
          const b = socializers[i + 1];
          const knowA = this.world.getComponent(a, KnowledgeComponent)!;
          const knowB = this.world.getComponent(b, KnowledgeComponent)!;
          this.skills.meet(this.world, a, b, tick, this.civic.atGatheringPlace());
          this.skills.exchangeGossip(knowA, knowB, tick);
        }
        if (crews !== null) this.skills.workTogether(this.world, [...crews.values()], tick);
      },
    });
  }

  /** True when some living villager thinks on `tick` (its staggered slot, or
   *  an interrupted plan): the same test `think()` makes before doing work. */
  private anyMindDue(tick: number): boolean {
    for (const [entity, villager, , mind] of this.world.query(Villager, NeedsComponent, MindComponent)) {
      if (villager.dead) continue;
      if (mind.interrupted || shouldThink(tick, entity, mind.thinkInterval)) return true;
    }
    return false;
  }

  /**
   * Register a simulation system. Systems are ticked in registration order and
   * the registry is append-only, so the nine integration steps can plug in
   * their own systems without editing this file. `onInit` is invoked once with
   * the current context when the system is registered.
   */
  registerSystem(system: SimSystem): void {
    this.systems.push(system);
    system.onInit?.(this.buildContext());
  }

  /** Advance the simulation by exactly one game minute. Never skips a tick. */
  tick(): void {
    this.clock.step();
    const day = Math.floor(this.clock.ticks / TICKS_PER_DAY);
    const dayChanged = day !== this.previousDay;
    const elapsedYear = Math.floor(this.clock.ticks / TICKS_PER_YEAR); // 0-indexed
    const yearChanged = elapsedYear > this.state.completedYears;

    const ctx = this.buildContext(dayChanged, yearChanged);

    if (dayChanged) {
      this.previousDay = day;
      for (const sys of this.systems) {
        sys.onDay?.(ctx);
      }
    }
    if (yearChanged) {
      for (const sys of this.systems) {
        sys.onYear?.(ctx);
      }
    }
    for (const sys of this.systems) {
      sys.onTick?.(ctx);
    }
  }
  /** Drain the trade-and-migration decision log (trader visits, admissions, refusals with reasons). */
  drainTradeEvents(): string[] {
    return this.tradeMigration.drainEvents();
  }
  private buildContext(dayChanged = false, yearChanged = false): SimContext {
    const hooks = (this.contextHooks ??= this.makeContextHooks());
    return {
      clock: this.clock,
      tick: this.clock.ticks,
      dayChanged,
      yearChanged,
      rng: this.rng,
      tuning,
      state: this.state,
      genealogy: this.genealogy,
      economy: this.economy,
      households: this.households,
      disasters: this.disasters,
      hasRiver: this.hasRiver,
      weatherRng: this.weatherRng,
      applyKill: hooks.applyKill,
      markGenealogyDeath: hooks.markGenealogyDeath,
      recordDisasterEvent: hooks.recordDisasterEvent,
      applyDisasterEffects: hooks.applyDisasterEffects,
    };
  }

  /** The context's callbacks into the settlement. Made once, not per tick:
   *  a context is built every game minute and they only close over `this`. */
  private contextHooks: ContextHooks | null = null;
  private makeContextHooks(): ContextHooks {
    const self = this;
    return {
      applyKill(count: number, cause: DeathCause = 'health'): void {
        self.applyKill(count, cause);
      },
      /** Mark the ECS villager behind a genealogy record dead, keeping the
       *  genealogy and the ECS `dead` flag in sync. Needed by FoodSystem so a
       *  starvation victim is not treated as alive by courtship, conception
       *  and birth attribution (recordChild throws on a dead mother). */
      markGenealogyDeath(genealogyId: number, cause: DeathCause): void {
        const entity = self.genealogyToEntity.get(genealogyId);
        if (entity === undefined || self.world === null) return;
        const v = self.world.getComponent(entity, Villager);
        if (v && !v.dead) {
          v.dead = true;
          v.causeOfDeath = cause;
        }
      },
      recordDisasterEvent(event: DisasterEvent): void {
        // The disaster system speaks in fire-grid tiles; the record in world tiles.
        const at = event.x === null || event.y === null ? null : self.disasterToWorld(event.x, event.y);
        self.disasterEvents.push(at ? { ...event, x: at.x, y: at.y } : event);
      },
      applyDisasterEffects(outcome: DisasterOutcome, malnutrition: number): void {
        self.applyDisasterEffects(outcome, malnutrition);
      },
    };
  }

  /** Kill `count` villagers, attributing each death to `genealogyCause` so the
   *  deaths-by-cause buckets reflect the real cause instead of lumping every
   *  disaster death into 'other'. */
  private applyKill(
    count: number,
    genealogyCause: DeathCause = 'health',
  ): void {
    const actual = Math.min(count, this.state.population);
    this.state.population -= actual;
    this.state.deathsThisYear += actual;
    this.state.deathsByCause[genealogyCause] += actual;
    for (let i = 0; i < actual; i++) {
      const victimId = this.genealogy.recordDeath(genealogyCause);
      if (victimId === null) break; // nobody left to kill
      // Keep the ECS villager in sync with the genealogy: a disaster death
      // must mark the settler dead so lifecycle processing (courtship,
      // conception, birth attribution) does not treat them as alive.
      const entity = this.genealogyToEntity.get(victimId);
      if (entity !== undefined && this.world) {
        const v = this.world.getComponent(entity, Villager);
        if (v && !v.dead) {
          v.dead = true;
          v.causeOfDeath = genealogyCause;
        }
      }
    }
  }

  /** Apply one day's disaster effects to population, food, livestock and buildings. */
  private applyDisasterEffects(outcome: DisasterOutcome, malnutrition = 0): void {
    let diseaseDeaths = 0;
    for (const event of outcome.events) {
      if (event.type === 'disease') {
        // Severity is the infected share of the town (disasters.ts processDisease).
        const infected = event.severity * Math.max(1, this.state.population);
        diseaseDeaths += diseaseDeathsToday(infected, diseaseCaseFatalityPerDay(malnutrition), this.rng.nextFloat());
      }
    }
    this.applyKill(diseaseDeaths, 'disease');

    for (const effect of outcome.effects) {
      switch (effect.kind) {
        case 'kill':
          if (effect.target === 'villager') {
            const kills =
              Math.floor(effect.amount * 0.4) +
              (this.weatherRng.nextFloat() < (effect.amount * 0.4) % 1 ? 1 : 0);
            this.applyKill(Math.max(0, kills), effect.cause ?? 'other');
          }
          break;
        case 'foodLoss':
          this.state.food = Math.max(0, this.state.food - effect.amount);
          break;
        case 'cropLoss':
          // The share of the standing crop lost; it comes out of the next
          // harvest (Disasters.harvest), not out of the stored food.
          break;
        case 'animalLoss':
          this.economy.removeAnimals(Math.max(0, Math.round(effect.amount)));
          break;
        case 'damageBuilding':
          // Storms and floods strike the whole town: every standing building
          // loses condition, and one pushed past the damage line is damaged
          // until the council orders it repaired.
          for (const [, b] of this.world.query(Building)) {
            b.applyDisasterEffect('damageBuilding', effect.amount);
          }
          break;
        case 'burnBuilding':
          this.burnBuildingAt(this.disasterToWorld(effect.x, effect.y));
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

  /** Fire reaches the standing building on world tile `at`, if there is one:
   *  it is wrecked until repaired, and what it held burns: a household's food
   *  and firewood, or a storehouse's share of the town's food. */
  private burnBuildingAt(at: { x: number; y: number }): void {
    const site = this.standingBuildingAt(at);
    if (!site) return;
    const building = this.world.getComponent(site.entity, Building)!;
    // A fire crossing a building's tiles takes the storehouse share only once.
    const unburnt = building.state === 'active' || building.condition > BURNT_CONDITION;
    building.applyDisasterEffect('burnBuilding', 1);
    const home = this.world.getComponent(site.entity, HomeStock);
    if (home) {
      home.foodKg = 0;
      home.firewoodKg = 0;
    }
    if (unburnt && buildingType(site.typeId).category === 'storage') this.state.food *= 1 - STORE_FIRE_LOSS;
  }

  /** The finished building, damaged or not, covering world tile `at`. */
  private standingBuildingAt(at: { x: number; y: number }) {
    return this.getBuildingSites().find(
      (b) => isStandingSite(b.state) && b.footprint.some((f) => b.x + f.dx === at.x && b.y + f.dy === at.y),
    );
  }

  /** Lay the disaster system's fire grid over the buildings standing now. */
  private layFireMap(): void {
    const sites = this.getBuildingSites().flatMap((b) =>
      b.footprint.map((f) => ({ ...this.worldToDisaster(b.x + f.dx, b.y + f.dy), typeId: b.typeId, state: b.state })),
    );
    layFireMap(this.disasters, DISASTER_GRID_CENTRE * this.disasters.gridWidth + DISASTER_GRID_CENTRE, sites);
  }

  /** The skill `entity` works at: their job's (src/sim/jobs.ts), or null
   *  while unemployed (drawn idle, not in some trade's pose). */
  private skillForVillager(entity: Entity): SkillId | null {
    return this.jobs.get(entity)?.skill ?? null;
  }

  /** The tile `entity` stands on at its job (src/sim/jobs.ts), or null while
   *  it has none. */
  jobTileOf(entity: Entity): readonly [number, number] | null {
    return this.jobs.get(entity)?.tile ?? null;
  }

  /** True while `entity` stands on its home tile. With no map bound there is
   *  no travel: everyone is at home. */
  private isAtHome(entity: Entity): boolean {
    if (this.movement === null) return true;
    const villager = this.world.getComponent(entity, Villager);
    const pos = this.world.getComponent(entity, Position);
    return villager !== undefined && pos !== undefined && pos.x === villager.homeTile[0] && pos.y === villager.homeTile[1];
  }

  /** True while `entity` walks the map away from its home and the fire there. */
  private isAwayFromHome(entity: Entity): boolean {
    return this.world.hasComponent(entity, Position) && !this.isAtHome(entity);
  }

  /** Whether the hearth `villager` sits at has a fire: its own home's, or for
   *  a camper (no home, or one still being built) the camp fire. */
  private hasHearth(villager: Villager): boolean {
    const home = this.households.stockOf(villager.home);
    return home ? home.lit || home.firewoodKg > 0 : this.storeHasFirewood;
  }

  /** Winter, or a cold snap out of season. */
  private isColdOut(): boolean {
    return EconomySystem.heatingSeason(this.clock.season) || this.coldSnapC() !== null;
  }

  /** The air temperature of the forced cold snap now on, or null. Pure read. */
  coldSnapC(): number | null {
    return this.disasters.coldSnapC(this.clock.ticks);
  }

  /** True while `entity` is at home by a burning fire in the cold. */
  private warmingAtHome(entity: Entity): boolean {
    return this.isColdOut() &&this.isAtHome(entity) && this.hasHearth(this.world.getComponent(entity, Villager)!);
  }

  /** True while `entity` works its job: goal 'work', with a job, standing on
   *  the job's tile. With no map bound there is no travel: a worker is at
   *  their job. */
  private isAtWork(entity: Entity, mind: MindComponent): boolean {
    if (mind.currentGoalId !== 'work') return false;
    const job = this.jobs.get(entity);
    if (!job) return false;
    if (this.movement === null) return true;
    const pos = this.world.getComponent(entity, Position);
    return pos !== undefined && pos.x === job.tile[0] && pos.y === job.tile[1];
  }

  /** How far `entity`'s work is (0..1): a builder's site (building.ts
   *  siteProgress), anyone else's next load (haul.ts loadProgress). Null while
   *  it is not at work. */
  workProgress(entity: Entity): number | null {
    const mind = this.world.getComponent(entity, MindComponent);
    if (!mind || !this.isAtWork(entity, mind)) return null;
    const workplace = this.jobs.get(entity)!.workplace;
    return this.world.getComponent(workplace, Building)?.siteProgress() ?? loadProgress(this.clock.ticks, entity);
  }

  /** The load `entity` is making at its job: `made` whole units so far of the
   *  `of` it will carry off (haul.ts workLoadOf). Null while it is not at work
   *  or its work makes no goods. */
  loadInHand(entity: Entity): { type: string; made: number; of: number } | null {
    const progress = this.workProgress(entity);
    if (progress === null) return null;
    const { workplace, good } = this.jobs.get(entity)!;
    const load = workLoadOf(this.world, { entity, workplace, good });
    return load && { type: load.type, made: Math.floor(load.quantity * progress), of: load.quantity };
  }

  /** Villagers standing at their job whose next work load is due this tick. */
  private *workersDueLoad(tick: number): Generator<WorkerAtWork> {
    for (const [entity, job] of this.jobs) {
      if (!isLoadDue(tick, entity)) continue;
      const mind = this.world.getComponent(entity, MindComponent);
      if (mind && this.isAtWork(entity, mind)) yield { entity, workplace: job.workplace, good: job.good };
    }
  }

  /** Goods lying in the town stockpile, by item type (empty before it exists). */
  getStockpileGoods(): ReadonlyMap<string, number> {
    const yard = this.townStockpile ? this.world.getComponent(this.townStockpile, Stockpile) : undefined;
    return new Map([...(yard?.stacks ?? [])].map(([id, s]) => [id, s.quantity]));
  }

  /** Whether the town store has any of `good`. The granary counts as food: the
   *  town eats it once the food pool is bare (FoodSystem). */
  private inStore(good: HouseholdGood): boolean {
    if (good === 'food') return this.state.food > 0 || this.economy.famineFoodKg() > 0;
    return this.economy.getStock('firewood') > 0;
  }

  /** Take up to `kg` of `good` out of the town store (food: the pool, then
   *  the granary) for a villager to carry home. */
  private withdrawFromStore(good: TripGood, kg: number): number {
    // Coats go out whole: half a coat in the books (a trade) dresses nobody.
    if (good === 'clothing') return this.economy.getStock('clothing') >= 1 ? this.economy.withdraw('clothing', 1) : 0;
    if (good === 'firewood') return this.economy.withdraw('firewood', kg);
    const fromPool = Math.min(this.state.food, kg);
    this.state.food -= fromPool;
    return fromPool + this.economy.drawFamineFood(kg - fromPool, this.clock.season);
  }

  /** Put a carried load in the home at `entity`; back in the store when no
   *  one can live there any more (a house ruined on the way). A coat goes on
   *  its `carrier`'s back instead. */
  private depositAtHome(entity: Entity, good: TripGood, kg: number, carrier: Entity): void {
    if (good === 'clothing') return putOnCoat(this.world, carrier);
    const stock = this.households.stockIn(entity);
    if (good === 'food') {
      if (stock) stock.foodKg += kg;
      else this.state.food += kg;
    } else if (stock) stock.firewoodKg += kg;
    else this.economy.putBack('firewood', kg);
  }

  /** Every home someone can live in, by home index (tents first, then the
   *  houses as jobs.ts assignHomeTiles numbers them): its residents and its
   *  own food and firewood. Pure read. */
  getHomeStocks(): HomeStockView[] {
    return this.households.view();
  }

  /** The day's outdoor temperature as villagers feel it. Only the heating
   *  season is cold: hearths burn in winter alone (economy heatingSeason), so
   *  the rest of the year stays mild, but for a forced cold snap. */
  private outdoorTemperature(): number {
    const winter = EconomySystem.heatingSeason(this.clock.season);
    const usual = winter ? this.constructionTemperature : simData.climate.temperatureAnnualMean;
    return Math.min(usual, this.coldSnapC() ?? usual);
  }

  /** True while `entity` serves a haul job that is past pickup (carrying). */
  private isCarrying(entity: Entity): boolean {
    const job = this.world.getComponent(entity, Hauling)?.jobEntity;
    if (job === null || job === undefined) return false;
    return this.world.getComponent(job, HaulJob)?.state === 'carrying';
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
      population: this.state.population,
      wolfPop: this.state.wolfPop,
      food: this.state.food,
      farms: this.state.farms,
      houses: this.state.houses,
      birthsThisYear: this.state.birthsThisYear,
      deathsThisYear: this.state.deathsThisYear,
      completedYears: this.state.completedYears,
      lastHarvestYear: this.state.lastHarvestYear,
      starvedSinceHarvest: this.state.starvedSinceHarvest,
      bodyReserveDays: this.state.bodyReserveDays,
      records: [...this.state.records],
      rng: this.rng.getState(),
      weatherRng: this.weatherRng.getState(),
      lifecycleRng: this.lifecycle.getRngState(),
      lastInfantDeathDay: this.lifecycle.lastInfantDeathDay,
      constructionWeather: {
        day: this.constructionWeatherDay,
        temperature: this.constructionTemperature,
        precipitation: this.constructionPrecipitation,
      },
      pregnancies: this.genealogy.getVillagers().map((_, index) => {
        const entity = this.genealogyToEntity.get(index);
        const pregnancy =
          entity === undefined
            ? undefined
            : this.world.getComponent(entity, PregnancyComponent);
        return { dueTick: pregnancy?.dueTick ?? null };
      }),
      genealogy: this.genealogy.getState(),
      needs: this.genealogy.getVillagers().map((_, index) => {
        // Entity ids are not index + 1 once construction sites, stockpiles and
        // haul jobs interleave with villager ids; use the lifecycle map.
        const entity = this.genealogyToEntity.get(index);
        const needs =
          entity === undefined
            ? undefined
            : this.world.getComponent(entity, NeedsComponent);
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
      skills: this.genealogy.getVillagers().map((_, index) => snapshotSkills(this.world, this.genealogyToEntity.get(index))),
      blockedWaits: this.genealogy.getVillagers().map((_, index) => {
        const entity = this.genealogyToEntity.get(index);
        return entity === undefined || this.movement === null ? 0 : this.movement.waitedTicks(entity);
      }),
      homes: {
        of: this.genealogy.getVillagers().map((_, index) => {
          const entity = this.genealogyToEntity.get(index);
          return entity === undefined ? null : (this.world.getComponent(entity, Villager)?.home ?? null);
        }),
        population: saveKey(this.homesPopulation),
        houses: saveKey(this.homesHouses),
        standing: this.homesStanding,
      },
      homeStocks: this.households.snapshot(),
      clothing: this.genealogy.getVillagers().map((_, id) => {
        const entity = this.genealogyToEntity.get(id);
        const coat = entity === undefined ? undefined : this.world.getComponent(entity, Clothing);
        return coat?.condition ?? startingCoat(id);
      }),
      construction: snapshotConstruction(this.world, this.townStockpile, (e) => this.entityToGenealogy.get(e), this.households.tents()),
      economy: this.economy.getState(),
      disasters: this.disasters.getState(),
      tradeMigration: this.tradeMigration.getState(),
      deathsByCause: this.getDeathsByCause(),
    };
  }

  /** getState() plus the running town itself: what a save file holds, so the
   *  loaded town goes on exactly as this one would. Costs a copy of the whole
   *  ECS world, so readers of the state use getState(). */
  saveState(): WorldState & { live: LiveSave } {
    return {
      ...this.getState(),
      live: {
        world: snapshotWorld(this.world),
        villagers: this.genealogy.getVillagers().map((v) => this.genealogyToEntity.get(v.id) ?? null),
        tents: [...this.households.tents()],
        stockpile: this.townStockpile,
        jobs: { hour: this.jobsHour, frozen: this.jobsFrozen, of: [...this.jobs] },
        loadJobs: this.workLoads.getState(),
        lifeMood: this.lifeMood && { ...this.lifeMoodKey, offsets: [...this.lifeMood] },
        situationMood: this.situationMood && [...this.situationMood],
        genealogyRng: this.genealogy.getRngState(),
        civic: this.civic.getState(),
        roadTiles: [...this.state.roadTiles],
        buildings: this.state.buildings.map((b) => ({ ...b })),
        disasterEvents: this.disasterEvents.map((e) => ({ ...e })),
      },
    };
  }

  /** Take over the town of a save's live part (readLiveSave), in place of
   *  the one rebuildWorldFromGenealogy makes from summaries. */
  private adoptLiveTown(live: LiveTown): void {
    this.world = live.world;
    this.genealogyToEntity.clear();
    this.entityToGenealogy.clear();
    live.villagers.forEach((entity, id) => {
      if (entity === null) return;
      this.genealogyToEntity.set(id, entity);
      this.entityToGenealogy.set(entity, id);
    });
    this.households.adopt(live.world, live.tents);
    this.townStockpile = live.stockpile;
    this.jobs = new Map(live.jobs.of);
    this.jobsHour = live.jobs.hour;
    this.jobsFrozen = live.jobs.frozen;
    this.workLoads.setState(live.loadJobs);
    this.lifeMood = live.lifeMood && Float64Array.from(live.lifeMood.offsets);
    const { day, records, population } = live.lifeMood ?? { day: -1, records: -1, population: -1 };
    Object.assign(this.lifeMoodKey, { day, records, population });
    this.situationMood = live.situationMood && new Map(live.situationMood);
    this.genealogy.setRngState(live.genealogyRng);
    this.civic.setState(live.civic);
    this.state.roadTiles = new Set(live.roadTiles);
    this.state.buildings = [...live.buildings];
    this.disasterEvents.length = 0;
    for (const event of live.disasterEvents) this.disasterEvents.push(event);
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
    const currentDay = Math.floor(ticks / TICKS_PER_DAY);
    const lastInfantDeathDay = readInfantDeathRollDay(state, currentDay);
    const constructionWeather = readConstructionWeather(state, currentDay);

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

    const wolfPop = readNumberField(state, 'wolfPop');
    if (
      !Number.isFinite(wolfPop) ||
      wolfPop < 0 ||
      Math.floor(wolfPop) !== wolfPop
    ) {
      throw new RangeError(
        `settlement.setState: wolfPop must be a non-negative integer, got ${safeString(wolfPop)}`,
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
    const starvedSinceHarvest = readStarvedSinceHarvest(state);
    const bodyReserveDays = readBodyReserveDays(state);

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
      const causes: Record<DeathCause, number> = {} as Record<DeathCause, number>;
      for (const cause of [
        'starvation',
        'cold',
        'thirst',
        'health',
        'oldAge',
        'infant',
        'fire',
        'disease',
        'famine',
        'storm',
        'flood',
        'wolf',
        'blight',
        'livestock',
        'accident',
        'other',
      ] as const) {
        // Old saves only wrote the three legacy buckets (starvation, cold,
        // other); every newer bucket is absent and counts as 0. A present but
        // malformed bucket is still rejected as RangeError before any mutation.
        const raw = readRecordField(deathsByCause, cause);
        if (raw === undefined) {
          causes[cause] = 0;
          continue;
        }
        if (
          typeof raw !== 'number' ||
          !Number.isFinite(raw) ||
          Math.floor(raw) !== raw ||
          raw < 0
        ) {
          throw new RangeError(
            `settlement.setState: invalid record ${safeRecord(record)}`,
          );
        }
        causes[cause] = raw;
      }
      // A yearly record's total deaths must equal the sum of its cause buckets;
      // every death source increments exactly one cause bucket and the total,
      // so a well-formed record always satisfies this. Reject a hostile or
      // corrupted record that breaks the invariant before any mutation.
      const total = Object.values(causes).reduce((a, b) => a + b, 0);
      if (deaths !== total) {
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
        deathsByCause: { ...causes },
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
    const needs: Needs[] = [];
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
    const skills = readSkillsSave(readStateField(state, 'skills'), genealogy.getVillagers().length);
    const blockedWaits = readBlockedWaits(readStateField(state, 'blockedWaits'), genealogy.getVillagers().length);
    const homes = readHomesSave(readStateField(state, 'homes'), genealogy.getVillagers().length);
    const constructionValue = readStateField(state, 'construction');
    const construction =
      constructionValue === undefined
        ? NO_CONSTRUCTION
        : readConstructionSave(constructionValue, genealogy.getVillagers().length, this.households.tents().length);
    const homeStocks = readHomeStocks(readStateField(state, 'homeStocks'));
    const coats = readCoats(readStateField(state, 'clothing'), genealogy.getVillagers().length);
    const deathsByCause = readDeathsThisYear(state, deathsThisYear);
    const live = readLiveSave(readStateField(state, 'live'), genealogy.getVillagers().length);
    // Restore in-progress pregnancies so a conception made before the save
    // still produces its birth on the same tick a continuous run would.
    // Validated before any mutation so a corrupt pregnancies payload leaves
    // the world untouched.
    const pregnanciesValue = readStateField(state, 'pregnancies');
    if (!Array.isArray(pregnanciesValue)) {
      throw new RangeError('settlement.setState: pregnancies must be an array');
    }
    if (pregnanciesValue.length !== genealogy.getVillagers().length) {
      throw new RangeError(
        `settlement.setState: pregnancies has ${pregnanciesValue.length} entries but the genealogy has ${genealogy.getVillagers().length} villagers`,
      );
    }
    const pregnancies: Array<{ dueTick: number | null }> = [];
    for (let i = 0; i < pregnanciesValue.length; i++) {
      const entry = pregnanciesValue[i];
      if (typeof entry !== 'object' || entry === null) {
        throw new RangeError(`settlement.setState: invalid pregnancies entry ${i}`);
      }
      const dueTick = readRecordField(entry, 'dueTick');
      if (
        dueTick !== null &&
        (typeof dueTick !== 'number' || !Number.isFinite(dueTick) || Math.floor(dueTick) !== dueTick || dueTick < 0)
      ) {
        throw new RangeError(`settlement.setState: invalid pregnancies entry ${i}`);
      }
      pregnancies.push({ dueTick: dueTick === null ? null : dueTick });
    }

    // Validate the rng streams before touching any sub-system: a corrupt
    // weatherRng (or rng) must reject the whole restore without leaving
    // disasters/economy/rng half-mutated. Reads and validation happen before
    // any mutation. validateState reads the hostile vector defensively and
    // reports RangeError, never a raw Error, and returns a fresh validated
    // vector so the caller never re-reads the hostile input.
    const rngState = Xoshiro128StarStar.validateState(
      readStateField(state, 'rng') as [number, number, number, number],
    );
    const weatherRngState = Xoshiro128StarStar.validateState(
      readStateField(state, 'weatherRng') as [number, number, number, number],
    );
    const lifecycleRngRaw = readStateField(state, 'lifecycleRng');
    const lifecycleRngState =
      lifecycleRngRaw === undefined
        ? null
        : Xoshiro128StarStar.validateState(lifecycleRngRaw as [number, number, number, number]);

    // Restore the disasters state before the economy so a rejected disasters
    // restore (e.g. an out-of-bounds burning index) leaves the economy — and
    // the rest of the world — untouched. Reads and validation happen before
    // any mutation.
    const disastersValue = readStateField(state, 'disasters');
    if (typeof disastersValue !== 'object' || disastersValue === null) {
      throw new RangeError('settlement.setState: disasters state is unreadable');
    }
    this.disasters.setState(disastersValue as Parameters<Disasters['setState']>[0]);

    // Restore the trade-and-migration system state (month cooldown and annual
    // intake cap) so a restored town keeps the same intake budget a continuous
    // run would have. Every read and validation happens before any mutation.
    const tradeMigrationValue = readStateField(state, 'tradeMigration');
    if (typeof tradeMigrationValue !== 'object' || tradeMigrationValue === null) {
      throw new RangeError('settlement.setState: tradeMigration state is unreadable');
    }
    const tradeLastMonth = readNumberField(tradeMigrationValue as unknown as WorldState, 'lastMonth');
    if (!Number.isFinite(tradeLastMonth) || Math.floor(tradeLastMonth) !== tradeLastMonth) {
      throw new RangeError(
        `settlement.setState: tradeMigration.lastMonth must be a finite integer, got ${safeString(tradeLastMonth)}`,
      );
    }
    const tradeNextMigrantMonth = readNumberField(tradeMigrationValue as unknown as WorldState, 'nextMigrantMonth');
    if (!Number.isFinite(tradeNextMigrantMonth) || Math.floor(tradeNextMigrantMonth) !== tradeNextMigrantMonth) {
      throw new RangeError(
        `settlement.setState: tradeMigration.nextMigrantMonth must be a finite integer, got ${safeString(tradeNextMigrantMonth)}`,
      );
    }
    const tradeMigrantsThisYear = readNumberField(tradeMigrationValue as unknown as WorldState, 'migrantsThisYear');
    if (
      !Number.isFinite(tradeMigrantsThisYear) ||
      Math.floor(tradeMigrantsThisYear) !== tradeMigrantsThisYear ||
      tradeMigrantsThisYear < 0
    ) {
      throw new RangeError(
        `settlement.setState: tradeMigration.migrantsThisYear must be a non-negative integer, got ${safeString(tradeMigrantsThisYear)}`,
      );
    }
    this.tradeMigration.setState({
      lastMonth: tradeLastMonth,
      nextMigrantMonth: tradeNextMigrantMonth,
      migrantsThisYear: tradeMigrantsThisYear,
    });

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

    this.rng.setState(rngState);
    this.weatherRng.setState(weatherRngState);
    if (lifecycleRngState !== null) this.lifecycle.setRngState(lifecycleRngState);
    this.clock.ticks = ticks;
    // The day block (ageing + daily food consumption) ran at the first tick of
    // the current day, so at end of tick T that day is already processed.
    // Restoring previousDay to -1 would make the first tick after a mid-day
    // load re-process the day: villagers age twice, food is consumed twice, and
    // spurious old-age or starvation deaths occur. A state saved at tick 0 has
    // processed no day yet, so -1 is correct there.
    this.previousDay = ticks === 0 ? -1 : Math.floor(ticks / TICKS_PER_DAY);
    this.lifecycle.lastInfantDeathDay = lastInfantDeathDay;
    this.constructionWeatherDay = constructionWeather.day;
    this.constructionTemperature = constructionWeather.temperature;
    this.constructionPrecipitation = constructionWeather.precipitation;
    this.state.population = population;
    this.state.wolfPop = wolfPop;
    this.state.food = food;
    this.state.farms = farms;
    this.state.houses = houses;
    this.state.birthsThisYear = birthsThisYear;
    this.state.deathsThisYear = deathsThisYear;
    this.state.deathsByCause = deathsByCause;
    this.state.completedYears = completedYears;
    this.state.lastHarvestYear = lastHarvestYear;
    this.state.starvedSinceHarvest = starvedSinceHarvest;
    this.state.bodyReserveDays = bodyReserveDays;
    this.state.records.length = 0;
    this.state.records.push(...records);
    // Restore genealogy from the payload already read and validated above
    // (line ~1452). Re-reading the field here would let a mutating accessor
    // hand a different payload to the restore than the one validated, silently
    // desyncing population from the genealogy. Read once, restore once.
    this.genealogy.setState(genealogyValue as unknown[]);
    if (live !== undefined) this.adoptLiveTown(live);
    else this.rebuildWorldFromGenealogy(needs, skills, coats);
    if (homes !== undefined) {
      homes.of.forEach((home, gid) => {
        const villager = this.world.getComponent(this.genealogyToEntity.get(gid) ?? -1, Villager);
        if (villager !== undefined) villager.home = home;
      });
      this.homesPopulation = loadKey(homes.population);
      this.homesHouses = loadKey(homes.houses);
      this.homesStanding = homes.standing;
    }
    this.movement?.restoreWaited(
      blockedWaits.flatMap((ticks, gid) => {
        const entity = this.genealogyToEntity.get(gid);
        return entity === undefined ? [] : [[entity, ticks] as const];
      }),
    );
    if (live !== undefined) return; // its world already holds everything below
    this.townStockpile = restoreConstruction(this.world, construction, (gid) => this.genealogyToEntity.get(gid), this.households.tents());
    this.civic.syncBridges(this.world);
    this.households.restore(homeStocks);
    // Restore in-progress pregnancies so a conception made before the save
    // still produces its birth on the same tick a continuous run would. The
    // father is the mother's spouse (conception requires a spouse).
    for (let i = 0; i < pregnancies.length; i++) {
      const dueTick = pregnancies[i].dueTick;
      if (dueTick === null) continue;
      const entity = this.genealogyToEntity.get(i);
      if (entity === undefined) continue;
      const villager = this.world.getComponent(entity, Villager);
      if (!villager || villager.dead) continue;
      this.world.addComponent(entity, PregnancyComponent, {
        mother: entity,
        father: villager.spouse,
        dueTick,
      });
    }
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
      records: [...this.state.records],
    };
  }

  getPopulation(): number {
    return this.state.population;
  }

  getFood(): number {
    return this.state.food;
  }

  /** Active fields; each produces farmYieldPerYear food per year. */
  getFarms(): number {
    return this.state.farms;
  }

  /** Houses built; each provides houseCapacity housing slots. */
  getHouses(): number {
    return this.state.houses;
  }

  /** Total housing slots (houses * houseCapacity). */
  getHousingCapacity(): number {
    return this.state.houses * tuning.houseCapacity;
  }
  /** Road tiles ("x,y") laid by the council, for the worker to build site context. */
  /** Living villagers per home slot (index == home id); unhoused villagers are not counted. */
  getHomeOccupancy(): number[] {
    return this.countHomeOccupancy([]);
  }

  /** Fill `occupancy` (resized to one slot per house) with living villagers
   *  per home and return it. The needs system reuses one array: it runs every
   *  game minute. */
  private countHomeOccupancy(occupancy: number[]): number[] {
    const houses = this.state.houses;
    if (occupancy.length !== houses) {
      occupancy.length = 0;
      for (let i = 0; i < houses; i++) occupancy.push(0);
    } else {
      for (let i = 0; i < houses; i++) occupancy[i] = 0;
    }
    for (const [, v] of this.world.query(Villager)) {
      if (!v.dead && v.home !== null && v.home < houses) occupancy[v.home] += 1;
    }
    return occupancy;
  }

  getRoadTiles(): ReadonlySet<string> {
    return this.state.roadTiles;
  }

  /** Council-placed construction sites (tile + building type), for site context. */
  getBuildings(): ReadonlyArray<{ readonly x: number; readonly y: number; readonly typeId: string }> {
    return this.state.buildings;
  }

  /** The founders' camp tile (settlers spawn around it). */
  getCamp(): CampOrigin {
    return this.camp;
  }

  /** The founders' camp (fire, stockpile, settler spots and the tents still
   *  lived in: camp.ts pitchedTents strikes an emptied tent), or null for a
   *  world founded with no settlers. */
  getCampLayout(): CampLayout | null {
    return this.campPlan ? pitchedTents(this.campPlan, this.livingHomes()) : null;
  }

  /** Where the living live: in a tent, in a standing house, and how many
   *  tents are still lived in. The rest wait on an unfinished house or have
   *  no home, and sleep at the camp. */
  getHousing(): { living: number; inTents: number; inHouses: number; tentsLivedIn: number } {
    const tents = tuning.startingHouses;
    const standing = this.houseStanding();
    const homes = this.livingHomes();
    const inTents = homes.filter((h) => h !== null && h < tents).length;
    const inHouses = homes.filter((h) => h !== null && h >= tents && standing[h - tents] === true).length;
    const tentsLivedIn = new Set(homes.filter((h) => h !== null && h < tents)).size;
    return { living: homes.length, inTents, inHouses, tentsLivedIn };
  }

  /** Each living villager's home index (null: no home), in entity order. */
  private livingHomes(): Array<number | null> {
    const out: Array<number | null> = [];
    for (const [, v] of this.world.query(Villager)) if (!v.dead) out.push(v.home);
    return out;
  }

  /** Whether each house (home tents + k: the k-th housing building in entity
   *  order, as jobs.ts assignHomeTiles indexes them) stands and is lived in;
   *  one flag per house the council ordered. */
  private houseStanding(): boolean[] {
    const flags: boolean[] = [];
    for (const [, b] of this.world.query(Building)) {
      if (buildingType(b.typeId).category === 'housing') flags.push(b.state === 'active' || b.state === 'damaged');
    }
    const ordered = Math.max(0, this.state.houses - tuning.startingHouses);
    while (flags.length < ordered) flags.push(false);
    flags.length = ordered;
    return flags;
  }

  /** The camp ground (camp.ts campGround); the council keeps its building
   *  sites off it. Empty without a camp. */
  getCampTiles(): ReadonlyArray<CampTile> {
    return this.campPlan ? campGround(this.campPlan) : [];
  }

  /** The camp spot of the `n`th settler to arrive, where it spawns and idles;
   *  without a camp, a 16-wide block beside the camp origin. */
  private campSpot(n: number): CampTile {
    const spots = this.campPlan?.spots ?? [];
    if (spots.length > 0) return spots[n % spots.length];
    return { x: this.camp.x + (n % 16), y: this.camp.y + Math.floor(n / 16) };
  }

  /** Deaths this year, by cause (one bucket per DeathCause). Reset at each
   *  year boundary. */
  getDeathsByCause(): Readonly<Record<DeathCause, number>> {
    return { ...this.state.deathsByCause };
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
    skills: Record<SkillId, number>;
    /** The villager's current mood score (0..1), computed from needs, recent
     *  events and relationships. */
    mood: number;
    /** The villager's current goal id, or null when idle. */
    currentGoalId: string | null;
    /** The ids of the actions in the villager's current plan. */
    currentPlan: string[];
    /** The skill the villager practises at 'work at job' (what its work
     *  looks like); null while unemployed. */
    workSkill: SkillId | null;
    /** True while the villager works its job right now: goal 'work' and
     *  standing on its job tile. Only then is it drawn in its work pose. */
    atWork: boolean;
    /** True while the villager carries a haul load to its destination. */
    carrying: boolean;
    /** The good it carries (e.g. 'log'), or null while it carries nothing. */
    carryingItem: string | null;
    /** True while the villager sleeps at home: goal 'sleep' and standing on
     *  its home tile. It is indoors (its house or tent), so the renderer does
     *  not draw it standing outside. */
    asleep: boolean;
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
      skills: Record<SkillId, number>;
      /** The villager's current mood score (0..1). */
      mood: number;
      currentGoalId: string | null;
      currentPlan: string[];
      workSkill: SkillId | null;
      atWork: boolean;
      carrying: boolean;
      carryingItem: string | null;
      asleep: boolean;
    }> = [];
    for (const [entity, villager, needs, mind] of this.world.query(
      Villager,
      NeedsComponent,
      MindComponent,
    )) {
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
        skills: villager.skills,
        /** The villager's current mood score (0..1), computed this tick. */
        mood: needs.mood,
        currentGoalId: mind.currentGoalId,
        currentPlan: mind.currentPlan.map((step) => step.actionId),
        workSkill: this.skillForVillager(entity),
        atWork: this.isAtWork(entity, mind),
        carrying: this.isCarrying(entity),
        carryingItem: carriedItem(this.world, entity),
        asleep: !villager.dead && mind.currentGoalId === 'sleep' && this.isAtHome(entity),
      });
    }
    return out;
  }
  /** Villagers with their current tile position, for the renderer/worker feed.
   *  Entity ids are stable (never reused) so the renderer can track a villager
   *  across ticks.
   */
  getVillagerPositions(): ReadonlyArray<{ entity: number; x: number; y: number }> {
    const out: Array<{ entity: number; x: number; y: number }> = [];
    for (const [entity, , pos] of this.world.query(Villager, Position)) {
      out.push({ entity, x: pos.x, y: pos.y });
    }
    return out;
  }

  /** Building entities (construction sites and finished buildings) with their
   *  live state-machine stage and footprint, for the renderer feed. Pure read. */
  getBuildingSites(): ReadonlyArray<{
    readonly entity: number;
    readonly typeId: string;
    readonly x: number;
    readonly y: number;
    readonly state: string;
    readonly footprint: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
  }> {
    const out = [];
    for (const [entity, b, pos] of this.world.query(Building, Position)) {
      out.push({
        entity,
        typeId: b.typeId,
        x: pos.x,
        y: pos.y,
        state: b.state,
        footprint: b.footprint.map((f) => ({ dx: f.dx, dy: f.dy })),
      });
    }
    return out;
  }

  /** Whether the hearth of building `entity` burns today: a standing (active)
   *  house in the heating season whose household has wood of its own
   *  (home-stock.ts). Each house lights and goes out by itself. Pure read. */
  hearthBurning(entity: Entity): boolean {
    if (!EconomySystem.heatingSeason(this.clock.season)) return false;
    const building = this.world.getComponent(entity, Building);
    if (!building || !STANDING_STATES.has(building.state)) return false;
    const home = this.households.stockIn(entity);
    return home !== null && (home.lit || home.firewoodKg > 0);
  }

  /** Livestock in the town's pastures. Pure read. */
  herdSize(): number {
    return this.economy.getTotalAnimals();
  }

  /** World tile of disaster grid tile (gx, gy). */
  private disasterToWorld(gx: number, gy: number): { x: number; y: number } {
    return { x: this.camp.x + gx - DISASTER_GRID_CENTRE, y: this.camp.y + gy - DISASTER_GRID_CENTRE };
  }

  /** Disaster grid tile of world tile (x, y); may lie outside the grid. */
  private worldToDisaster(x: number, y: number): { gx: number; gy: number } {
    return { gx: x - this.camp.x + DISASTER_GRID_CENTRE, gy: y - this.camp.y + DISASTER_GRID_CENTRE };
  }

  /**
   * Force a disaster on the town now (observer debug menu): the disaster
   * system strikes and its effects land as a natural day's do. A fire picks
   * its own tile (fireTarget); any other is logged at world tile `at`.
   * Returns the event, in world tiles and dated now, for the caller to log:
   * it is not part of the natural census.
   */
  strikeDisaster(type: DisasterType, at: { x: number; y: number }): DisasterEvent {
    this.layFireMap();
    const target = type === 'fire' ? this.fireTarget() : at;
    const { gx, gy } = this.worldToDisaster(target.x, target.y);
    const effects = this.disasters.trigger(type, {
      x: gx,
      y: gy,
      severity: DEBUG_SEVERITY,
      town: {
        tick: this.clock.ticks,
        season: this.clock.season,
        population: this.state.population,
        herdSize: this.herdSize(),
        foodStockKg: this.state.food,
      },
    });
    const event = this.disasters.takeLastEvent()!;
    const campBurns = effects.some((e) => e.kind === 'burnBuilding') && this.standingBuildingAt(target) === undefined;
    if (campBurns) effects.push({ kind: 'foodLoss', target: 'camp stores', x: gx, y: gy, amount: this.state.food * STORE_FIRE_LOSS });
    this.applyDisasterEffects({ events: [], effects, burning: new Map(), burnt: new Set() });
    return { ...event, ...target, tick: this.clock.ticks, dayOfYear: this.clock.dayOfYear, season: this.clock.season };
  }

  /** Where a forced fire breaks out: a standing building that can burn, is
   *  inside the fire grid and has not caught yet, else a camp tile not burnt yet, nearest the
   *  north-west of the well, else the camp itself. */
  private fireTarget(): { x: number; y: number } {
    const canBurn = (x: number, y: number): boolean => {
      const { gx, gy } = this.worldToDisaster(x, y);
      if (gx < 0 || gy < 0 || gx >= this.disasters.gridWidth || gy >= this.disasters.gridHeight) return false;
      return this.disasters.canIgnite(gy * this.disasters.gridWidth + gx);
    };
    const caught = (x: number, y: number): boolean => {
      const { gx, gy } = this.worldToDisaster(x, y);
      if (gx < 0 || gy < 0 || gx >= this.disasters.gridWidth || gy >= this.disasters.gridHeight) return false;
      const index = gy * this.disasters.gridWidth + gx;
      return this.disasters.isBurning(index) || this.disasters.isBurnt(index);
    };
    for (const b of this.getBuildingSites()) {
      if (!isStandingSite(b.state) || fireMaterial(b.typeId) === null) continue;
      const tiles = b.footprint.map((f) => ({ x: b.x + f.dx, y: b.y + f.dy }));
      if (tiles.some((t) => caught(t.x, t.y))) continue;
      const tile = tiles.find((t) => canBurn(t.x, t.y));
      if (tile) return tile;
    }
    const camp: Array<{ x: number; y: number }> = [{ x: this.camp.x - 1, y: this.camp.y - 1 }];
    for (let y = -2; y < 2; y++) for (let x = -2; x < 2; x++) camp.push({ x: this.camp.x + x, y: this.camp.y + y });
    return camp.find((t) => canBurn(t.x, t.y)) ?? { x: this.camp.x, y: this.camp.y };
  }

  /** Today's wind in world tiles per unit (the vector fire spreads along).
   *  Pure read. */
  getWind(): { dx: number; dy: number } {
    return this.disasters.wind;
  }

  /** Every burning tile of the disaster system, as world tiles. Pure read. */
  getBurningTiles(): Array<{ x: number; y: number }> {
    return this.disasters.burningTiles().map((t) => this.disasterToWorld(t.x, t.y));
  }

  /**
   * Every economy field, in creation order, with the world tiles it covers:
   * field i lies on the i-th 'field' building (in entity order). A field with
   * no field building has no tiles. `crop` null means fallow; `sown` is
   * false while the ground is bare (fallow, or waiting for the sowing month,
   * economy fieldSown). Pure read.
   */
  getFields(): Array<{ crop: string | null; sown: boolean; growth: number; fertility: number; tiles: Array<{ x: number; y: number }> }> {
    const plots = this.getBuildingSites().filter((b) => b.typeId === 'field');
    return this.economy.getFields().map((f, i) => {
      const plot = plots[i];
      const tiles = plot ? plot.footprint.map((t) => ({ x: plot.x + t.dx, y: plot.y + t.dy })) : [];
      return { crop: f.crop, sown: fieldSown(f), growth: f.growth, fertility: f.fertility, tiles };
    });
  }

  /** Read-only view of the ECS world for the observer inspector: the world
   *  plus the genealogy id <-> entity id maps. Callers must not mutate it. */
  agentView(): {
    readonly world: World;
    entityOf(genealogyId: number): Entity | null;
    genealogyOf(entity: Entity): number | null;
  } {
    return {
      world: this.world,
      entityOf: (id) => this.genealogyToEntity.get(id) ?? null,
      genealogyOf: (e) => this.entityToGenealogy.get(e) ?? null,
    };
  }

  /** Grief/joy mood offset per genealogy id (mood.ts lifeEventMood). It only
   *  changes with the day, a birth or a death, so it is recomputed when
   *  (day, record count, population) changes; a pure function of saved state,
   *  so a loaded game gets the same values. */
  private lifeEventMoodNow(ctx: SimContext): Float64Array {
    const records = this.genealogy.getVillagers();
    // Compared field by field, not as a string: this runs every game minute.
    const key = this.lifeMoodKey;
    const day = Math.floor(ctx.clock.ticks / TICKS_PER_DAY);
    if (this.lifeMood === null || key.day !== day || key.records !== records.length || key.population !== ctx.state.population) {
      this.lifeMood = lifeEventMood(records, ctx.clock.ticks);
      key.day = day;
      key.records = records.length;
      key.population = ctx.state.population;
    }
    return this.lifeMood;
  }

  /** Situation mood offsets per villager entity (mood-situation.ts), once a
   *  game hour: homes, jobs and families change on that scale, and this runs
   *  every game minute. */
  private situationMoodNow(tick: number): Map<Entity, number> {
    if (this.situationMood === null || tick % 60 === 0) {
      this.situationMood = situationMoods({
        world: this.world,
        tents: tuning.startingHouses,
        jobs: this.jobs,
        genealogyOf: this.entityToGenealogy,
        records: this.genealogy.getVillagers(),
        stocks: this.economy.getStocks(),
      });
    }
    return this.situationMood;
  }

  /**
   * The field plots in their farming year, which each take a farmer first
   * (jobs.ts assignJobs): a crop in the ground, or a crop chosen in spring
   * or summer (readied for the spring sowing). A field cut for the year or
   * resting fallow needs no hands. Field i lies on the i-th field plot
   * (getFields).
   */
  private tendedFieldPlots(): Set<Entity> {
    const plots = this.getBuildingSites().filter((b) => b.typeId === 'field');
    const farmingYear = this.clock.season <= 1;
    const tended = new Set<Entity>();
    this.economy.getFields().forEach((f, i) => {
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
  private lonelyVillagers(ticks: number, beforeNeeds: boolean): Set<Entity> {
    // The hour's start is just after its first needs update. Assigning before
    // this minute's update (a loaded or thawed town, needs system), the need
    // has moved a minute less than the clock: on the hour, a minute short.
    const minutes = (ticks % 60) - (beforeNeeds ? 1 : 0);
    const drift = (simData.needs.decayPerDay.social / TICKS_PER_DAY) * minutes;
    const lonely = new Set<Entity>();
    for (const [entity, villager, needs] of this.world.query(Villager, NeedsComponent)) {
      if (villager.dead) continue;
      const atHourStart = needs.social + (this.hasCompany(villager) ? -drift : drift);
      if (atHourStart < LONELY_BELOW) lonely.add(entity);
    }
    return lonely;
  }

  /** Whether `villager` has company now: housemates, home for the evening and
   *  night. Constant within an hour, bar a move, a birth or a death. */
  private hasCompany(villager: Villager): boolean {
    const night = this.clock.timeOfDay >= 1080 || this.clock.timeOfDay < 360;
    return night && villager.home !== null && (this.homeOccupancy[villager.home] ?? 0) > 1;
  }

  /** Reassign every working-age villager's job once per game hour. */
  private refreshJobs(ticks: number, beforeNeeds = false): void {
    const hour = Math.floor(ticks / 60);
    if (hour === this.jobsHour) return;
    this.jobsHour = hour;
    const lonely = this.lonelyVillagers(ticks, beforeNeeds);// before homes move: it reads who lived together this hour
    const grid = this.moveGrid;
    const before = this.jobs;
    const walkable = (x: number, y: number): boolean => grid === null || grid.cost(x, y).walkable;
    // Homes first: a villager whose house now stands sleeps there, and jobs
    // weigh the walk from home. A house just finished takes people out of
    // the tents (rebalanceHomes).
    if (standingKey(this.houseStanding()) !== this.homesStanding) this.rebalanceHomes();
    if (this.campPlan !== null) {
      assignHomeTiles(this.world, { tents: tuning.startingHouses, spots: this.campPlan.spots.map((s) => [s.x, s.y] as [number, number]) }, walkable);
    }
    this.jobsFrozen = buildingFrozen(this.lastConstructionWeather());
    this.jobs = assignJobs(this.world, walkable, this.campChores(), this.tendedFieldPlots(), this.jobsFrozen, lonely);
    // Work is a motive only with a job: a villager who just gained or lost
    // one re-thinks now, instead of idling (or heading for a job it no longer
    // has) until its staggered think slot comes round.
    for (const [entity, , , mind] of this.world.query(Villager, NeedsComponent, MindComponent)) {
      if (before.has(entity) !== this.jobs.has(entity)) interrupt(mind);
    }
  }

  /** Camp chores for villagers with no job, while the camp stands (a tent
   *  still lived in) and its stockpile exists to gather into; else none. */
  private campChores(): CampChores | undefined {
    if (this.townStockpile === null || this.choreSites.length === 0) return undefined;
    if ((this.getCampLayout()?.tents.length ?? 0) === 0) return undefined;
    return { workplace: this.townStockpile, sites: this.choreSites };
  }

  /** One inputs record, refilled for each villager: the needs engine reads it
   *  and keeps nothing, and this runs for every villager every game minute. */
  private readonly needsInput: NeedsInputs = {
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

  /** The inputs every villager shares this minute, worked out once per tick
   *  before makeNeedsInput fills in each villager's own. */
  private setSharedNeedsInput(): void {
    const minute = this.clock.timeOfDay;
    this.hearthsBurn = this.isColdOut();
    this.mealtime = isMealtime(minute);
    this.needsInput.temperature = this.outdoorTemperature();
    this.needsInput.drank = isDrinkTime(minute);
    this.needsInput.slept = minute >= 1080 || minute < 360;
  }

  private makeNeedsInput(
    entity: Entity,
    villager: Villager,
    _needs: Needs,
    clothing: Clothing | null | undefined,
  ): NeedsInputs {
    // BRIEF "Social and family", "Safety and comfort", "Purpose and mood":
    // company comes from housemates; safety from a home of one's own; purpose
    // from work (children have play and chores). These were hard-coded true,
    // which pinned mood at 100% in a town with no deaths (devlog 29, item 5).
    // Read off homes and workplaces, not the current goal: a save from before
    // the live town was in it (live-save.ts) loads with no goals.
    const child = villager.ageYears < simData.lifecycle.childMaxYears;
    const input = this.needsInput;
    // Its own home's hearth and larder; a camper (no home, or one still being
    // built) shares the camp fire and eats at the store.
    const home = this.households.stockOf(villager.home);
    // Out in the winter cold there is no roof and no hearth, only the coat;
    // the tavern's guests share its fire.
    const out = this.hearthsBurn && this.isAwayFromHome(entity) && !this.tavern.isGuest(this.world, entity, this.clock.ticks);
    input.sheltered = !out && this.state.houses > 0;
    input.homeFirewood = !out && (home ? home.lit || home.firewoodKg > 0 : this.storeHasFirewood);
    input.clothingCondition = clothing?.condition ?? 1;
    // Meals and drinks come at their hours (needs.mealHours / drinkHours),
    // and company is the family at home in the evening and night: inputs true
    // every minute pinned hunger, thirst and social at 100% for everyone.
    const hasFood = home ? home.fed || home.foodKg > 0 : this.storeHasFood;
    input.ate = this.mealtime && (hasFood || this.famine);
    input.socialized = this.hasCompany(villager);
    input.feltSafe = villager.home !== null;
    input.feltPurposeful = child || villager.workplace !== null;
    input.ageYears = villager.ageYears;
    return input;
  }


  /**
   * Map genealogy record ids to their world entities in creation order. The
   * two are kept positionally in sync: the i-th living/recorded villager maps
   * to the i-th world entity with a Villager component. Non-villager entities
   * (construction sites, stockpiles, haul jobs) interleave with entity ids, so
   * entity - 1 is never a valid genealogy index.
   */
  private rebuildLifecycleMap(world: World): void {
    this.genealogyToEntity.clear();
    this.entityToGenealogy.clear();
    let i = 0;
    for (const [e] of world.query(Villager)) {
      this.genealogyToEntity.set(i, e);
      this.entityToGenealogy.set(e, i);
      i += 1;
    }
  }

  /**
   * Reconcile the lifecycle system's ECS mutations (births and deaths) with
   * the settlement's population count and the genealogy. Runs after
   * lifecycle.tick() each tick. `births`/`deaths` come from lifecycle.tick();
   * `needsDeathsThisTick` is filled by the needs system just before lifecycle
   * runs. Processing events directly avoids re-scanning the whole world.
   */
  private reconcileLifecycle(
    ctx: SimContext,
    births: Entity[],
    deaths: Array<{ entity: Entity; cause: DeathCause }>,
  ): void {
    const world = this.world;
    if (world === null) return;

    const processed = new Set<Entity>();

    // Needs-driven deaths (from the needs system, ran just before lifecycle).
    for (const { entity, cause } of this.needsDeathsThisTick) {
      if (processed.has(entity)) continue;
      processed.add(entity);
      this.applyVillagerDeath(ctx, entity, cause);
    }

    // Lifecycle deaths (old age, infant mortality).
    for (const { entity, cause } of deaths) {
      if (processed.has(entity)) continue;
      processed.add(entity);
      this.applyVillagerDeath(ctx, entity, cause);
    }

    // Lifecycle births: mirror each newborn into the genealogy with its real
    // parents, then count it in the population.
    for (const entity of births) {
      if (processed.has(entity)) continue;
      processed.add(entity);
      const v = world.getComponent(entity, Villager);
      if (!v || v.dead) continue; // stillborn: not counted
      const motherGenealogyId =
        v.mother === null ? null : (this.entityToGenealogy.get(v.mother) ?? null);
      // A father who died during gestation keeps his link: the genealogy
      // records a posthumous child with both parents.
      const fatherGenealogyId =
        v.father === null ? null : (this.entityToGenealogy.get(v.father) ?? null);
      if (motherGenealogyId === null) continue; // cannot attribute: skip
      const genealogyId = ctx.genealogy.recordChild(
        motherGenealogyId,
        fatherGenealogyId,
        ctx.tick,
        v.sex,
      );
      this.genealogyToEntity.set(genealogyId, entity);
      this.entityToGenealogy.set(entity, genealogyId);
      world.addComponent(entity, Clothing, { condition: startingCoat(genealogyId) }); // a hand-me-down
      ctx.state.population += 1;
      ctx.state.birthsThisYear += 1;
    }
  }

  /**
   * Record one villager death in the genealogy and fold it into the
   * settlement's population and deaths-by-cause counts.
   */
  private applyVillagerDeath(
    ctx: SimContext,
    entity: Entity,
    cause: DeathCause,
  ): void {
    const genealogyId = this.entityToGenealogy.get(entity);
    if (genealogyId === undefined) return; // not a tracked villager
    const record = ctx.genealogy.getVillagers()[genealogyId];
    if (record === undefined) return;
    // The genealogy record may already be marked dead by genealogy.ageDay()
    // (old-age); recordDeathById is idempotent (returns false) but we still
    // fold the population count once, guarded by the `processed` set in the
    // caller so an entity is never counted twice.
    ctx.genealogy.recordDeathById(genealogyId, cause);
    ctx.state.population = Math.max(0, ctx.state.population - 1);
    ctx.state.deathsThisYear += 1;
    ctx.state.deathsByCause[cause] += 1;
  }

  /** The components every villager entity carries beyond Villager, Position
   *  and Needs, with a coat of condition `coat`. */
  private addSettlerComponents(entity: Entity, coat: number): void {
    this.world.addComponent(entity, Clothing, { condition: coat });
    this.world.addComponent(entity, KnowledgeComponent);
    this.world.addComponent(entity, Hauling);
    this.world.addComponent(entity, MindComponent, MIND_THINK_INTERVAL);
    // Without it the movement system never walks the villager anywhere:
    // not home, not to work (devlog 24 bug 2).
    this.world.addComponent(entity, Movement);
  }

  /**
   * Bring an admitted migrant group into the town as `count` adults: one man
   * and one woman in turn, aged like the founders, arriving at the camp. Each
   * gets a genealogy record (no parents, `bornTick` = arrival) and a villager
   * entity built as a founder's is, so it eats, works, marries, has children
   * and dies like everyone else, and a save restores it as a founder-like
   * record (rebuildWorldFromGenealogy). Until docs/devlog/30 an admitted group
   * only added grain, so no newcomer ever lived in the town (M3).
   */
  private admitSettlers(count: number, tick: number): void {
    const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
    const minAge = simData.villager.startingAgeMinYears;
    const maxAge = simData.villager.startingAgeMaxYears;
    for (let i = 0; i < count; i++) {
      const sex: 'male' | 'female' = i % 2 === 0 ? 'male' : 'female';
      const ageDays = this.rng.nextInt(minAge * daysPerYear, maxAge * daysPerYear);
      const genealogyId = this.genealogy.recordMigrant(sex, ageDays, tick);
      const record = this.genealogy.getVillagers()[genealogyId]!;
      // Its camp spot by order of arrival, as a restore gives it (rebuildWorldFromGenealogy).
      const spot = this.campSpot(this.genealogy.getVillagers().filter((r) => r.mother === null).length - 1);
      const entity = this.world.createEntity();
      this.world.addComponent(entity, Villager, {
        name: record.name,
        sex,
        ageYears: record.ageDays / daysPerYear,
        mother: null,
        father: null,
        spouse: null,
        children: [],
        traits: defaultTraits,
        skills: defaultSkills,
        weightLimitKg: simData.villager.weightLimitKg,
        home: null, // the lifecycle re-spreads homes on the next tick (population changed)
        workplace: null,
        homeTile: [spot.x, spot.y],
      });
      this.world.addComponent(entity, Position, { x: spot.x, y: spot.y });
      this.world.addComponent(entity, NeedsComponent);
      this.addSettlerComponents(entity, startingCoat(genealogyId));
      this.genealogyToEntity.set(genealogyId, entity);
      this.entityToGenealogy.set(entity, genealogyId);
      this.state.population += 1;
    }
  }

  /**
   * (Re)build the ECS world from the genealogy's villager records, so the
   * settlers that own needs and can die are kept in sync with the restored
   * aggregate population. Used at init and after setState().
   */
  private rebuildWorldFromGenealogy(savedNeeds?: Needs[], savedSkills?: SavedSkills[], savedCoats?: readonly number[]): void {
    this.world = new World();
    this.townStockpile = null; // its entity belonged to the old world
    this.homesPopulation = NaN; // the first lifecycle tick re-spreads homes, as a continuous run has
    this.jobs = new Map(); // entities are new: the next tick reassigns jobs
    this.jobsHour = -1;
    this.workLoads = new WorkLoadSystem(); // its kept load jobs were old-world entities
    this.lifeMood = null; // recomputed from the restored genealogy on the next tick
    this.situationMood = null; // keyed by old-world entities

    const weightLimitKg = simData.villager.weightLimitKg;
    const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
    const houseCapacity = tuning.houseCapacity;
    const numHouses = this.state.houses;
    const homeOccupants = new Array(numHouses > 0 ? numHouses : 1).fill(0);
    let nextHomeIndex = 0;
    let needIndex = 0;
    /** genealogy record id -> world entity id, built as villagers are created. */
    const genealogyIdToEntity = new Map<number, Entity>();
    /** Settlers who arrived (founders, migrants: no mother) so far. */
    let arrivals = 0;
    for (const record of this.genealogy.getVillagers()) {
      const entity = this.world.createEntity();
      // An arrival spawns on its camp spot; a child's home tile is its
      // mother's, as LifecycleSystem.births gives it in a continuous run.
      const motherTile =
        record.mother === null ? undefined : this.world.getComponent(genealogyIdToEntity.get(record.mother) ?? -1, Villager)?.homeTile;
      const spot = record.mother === null ? this.campSpot(arrivals++) : { x: motherTile?.[0] ?? 0, y: motherTile?.[1] ?? 0 };
      const spawnX = spot.x;
      const spawnY = spot.y;
      // Assign a home matching the continuous run: founders are placed
      // round-robin at construction; a child is born into its mother's home
      // (LifecycleSystem.births sets home: mother.home). Genealogy records are
      // founders first then children in birth order, so a child's mother was
      // created earlier in this loop and her entity/home already exist.
      // Restoring must reproduce this placement, otherwise a child lands in a
      // different home than in a continuous run, homeHasSpace changes, and
      // conception (hence population) diverges after save/load.
      let homeId: number | null = null;
      if (numHouses > 0) {
        if (record.mother !== null) {
          const motherEntity = genealogyIdToEntity.get(record.mother);
          const mother =
            motherEntity === undefined
              ? undefined
              : this.world.getComponent(motherEntity, Villager);
          homeId = mother?.home ?? null;
        } else {
          for (let k = 0; k < numHouses; k++) {
            const idx = (nextHomeIndex + k) % numHouses;
            if (homeOccupants[idx] < houseCapacity) {
              homeId = idx;
              homeOccupants[idx] += 1;
              nextHomeIndex = (idx + 1) % numHouses;
              break;
            }
          }
        }
      }
      this.world.addComponent(entity, Villager, {
        name: record.name,
        sex: record.sex,
        ageYears: record.ageDays / daysPerYear,
        // Family links (mother, father, spouse, children) are genealogy ids;
        // translate them to entity ids after every villager exists.
        mother: null,
        father: null,
        spouse: null,
        children: [],
        traits: defaultTraits,
        skills: defaultSkills,
        weightLimitKg,
        home: homeId,
        workplace: null,
        homeTile: [spawnX, spawnY],
      });
      // A child born during the run has no Position in a continuous run either
      // (LifecycleSystem.births adds only Villager and LifeStage); giving it one on
      // load would put it in the saved construction positions and diverge.
      if (record.mother === null) {
        this.world.addComponent(entity, Position, { x: spawnX, y: spawnY });
      }
      // Needs and skills are parallel to the genealogy, so the index advances for every record.
      const recordSkills = savedSkills?.[needIndex];
      if (recordSkills) restoreSkills(this.world, entity, recordSkills);
      const recordNeeds = savedNeeds?.[needIndex++];
      // A child born during the run (it has a recorded mother; founders do not) has
      // no NeedsComponent in a continuous run (LifecycleSystem.births adds only
      // Villager and LifeStage). Giving it needs on load would let the needs and mind
      // systems tick it, so a loaded town would diverge from a continuous run.
      if (record.mother === null) {
        this.world.addComponent(entity, NeedsComponent, recordNeeds);
      }
      this.addSettlerComponents(entity, savedCoats?.[record.id] ?? startingCoat(record.id));
      if (record.dead) {
        const villager = this.world.getComponent(entity, Villager);
        if (villager) {
          villager.dead = true;
          villager.causeOfDeath = record.causeOfDeath ?? 'other';
        }
      }
      genealogyIdToEntity.set(record.id, entity);
    }
    // Translate genealogy ids into entity ids for every family link.
    for (const record of this.genealogy.getVillagers()) {
      const entity = genealogyIdToEntity.get(record.id)!;
      const villager = this.world.getComponent(entity, Villager)!;
      villager.mother = record.mother === null ? null : genealogyIdToEntity.get(record.mother)!;
      villager.father = record.father === null ? null : genealogyIdToEntity.get(record.father)!;
      villager.spouse = record.spouse === null ? null : genealogyIdToEntity.get(record.spouse)!;
      villager.children = record.children.map((c) => genealogyIdToEntity.get(c)!);
    }
    // Rebuild the genealogy-to-entity map: villagers were created in genealogy
    // order, so the i-th record maps to the i-th world entity.
    this.rebuildLifecycleMap(this.world);
    const tents = this.campPlan?.tents ?? new Array<CampTile>(tuning.startingHouses).fill(this.camp);
    this.households.reset(this.world, tents);
  }

  /**
   * Everything the town board knows: the council's only information source.
   * Production is the farm output, consumption is population demand, and housing
   * is the current capacity versus occupied population.
   */
  getBoardKnowledge(): TownBoardKnowledge {
    const population = this.state.population;
    const food = this.state.food;
    // What the town eats. Not what rots in store (FoodSpoilageSystem): rot
    // scales with the store, so counting it made a full granary forecast a
    // shortfall, the council built farms without end and famine could never
    // happen. The council plans fields for mouths.
    const consumptionPerMonth = population * tuning.foodPerPersonPerDay * 30;
    const productionPerMonth = (this.state.farms * tuning.farmYieldPerYear) / 12;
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
    // An empty stock the town still uses is on the board as 0, so the council
    // can forecast it (the economy drops empty stacks from its stock map).
    for (const id of fullConsumption.keys()) {
      if (!stocks.has(id)) stocks.set(id, 0);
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
      // Houses only: the founders' tents are a camp to move out of, not
      // housing to plan with, so the council builds a house for everyone.
      housingCapacity: Math.max(0, this.state.houses - tuning.startingHouses) * tuning.houseCapacity,
      housingOccupied: population,
      underway: this.unfinishedBuildingCounts(),
      damagedBuildings: this.damagedBuildings(),
      standing: this.workingBuildingCounts(),
      children: this.childCount(),
      dead: this.deadCount(),
      bridgeSite: this.bridgeSite,
    };
  }

  /** Living villagers younger than adulthood. */
  private childCount(): number {
    let n = 0;
    for (const [, v] of this.world.query(Villager)) {
      if (!v.dead && v.ageYears < simData.lifecycle.childMaxYears) n++;
    }
    return n;
  }

  /** Villagers who have died in this town (genealogy: survives save/load). */
  private deadCount(): number {
    let n = 0;
    for (const r of this.genealogy.getVillagers()) if (r.dead) n++;
    return n;
  }

  /** Every damaged building, in entity order, for the council's repair orders. */
  private damagedBuildings(): DamagedBuildingKnowledge[] {
    const out: DamagedBuildingKnowledge[] = [];
    for (const [, b, pos] of this.world.query(Building, Position)) {
      if (b.state !== 'damaged') continue;
      out.push({ x: pos.x, y: pos.y, typeId: b.typeId, condition: b.condition, repairOrdered: b.repair !== null });
    }
    return out;
  }

  /** Buildings by type that are ordered but not finished yet (planned up to under construction). */
  private unfinishedBuildingCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [, b] of this.world.query(Building)) {
      if (UNFINISHED_STATES.has(b.state)) counts.set(b.typeId, (counts.get(b.typeId) ?? 0) + 1);
    }
    return counts;
  }
  /** Spread the living round-robin over the houses; dead villagers lose their home. */
  private rebalanceHomes(): void {
    this.homesPopulation = this.state.population;
    this.homesHouses = this.state.houses;
    const standing = this.houseStanding();
    this.homesStanding = standingKey(standing);
    // Standing houses first, then the founders' tents, then houses still
    // being built (camp.ts spreadHomes): the town moves out of the camp as
    // its houses go up, and an emptied tent is struck (getCampLayout).
    const living = Array.from(this.world.query(Villager)).filter(([, v]) => !v.dead);
    const homes = spreadHomes({
      tents: Math.min(tuning.startingHouses, this.state.houses),
      houses: standing,
      capacity: tuning.houseCapacity,
      residents: living.length,
      current: living.map(([, v]) => v.home),
    });
    for (const [, v] of this.world.query(Villager)) if (v.dead) v.home = null;
    living.forEach(([, v], i) => (v.home = homes[i]));
  }

  /**
   * Apply one council project to the settlement. Returns true when the project
   * was recognised and applied, false for an unknown project id.
   */
  /**
   * Apply one council decision to the settlement. Returns true when the
   * decision was recognised and applied, false for an unknown project id.
   *
   * Build decisions create a scored construction site (planned building) and
   * lay road tiles to connect it to the existing road network. Demolish
   * removes the building at the scored site. Aggregate projects such as
   * expand-farming have no site and change only the aggregate count.
   */
  applyProject(decision: CouncilDecision): boolean {
    if (!decision.projectId) return false;
    if (decision.projectId === 'expand-farming') {
      this.state.farms += 1;
      // The new farm is also a grain field in the economy: its harvest feeds
      // the mill (grain → flour → bread) and winter fodder.
      this.economy.addField('grain');
      if (decision.site) this.placeBuilding('field', decision.site, decision.roadTiles);
      return true;
    }
    if (decision.projectId === 'sow-grain') {
      // Grain for the economy (mill, winter fodder) only: the town's food
      // pool grows with farms, which the council orders for food.
      this.economy.addField('grain');
      // Its plot on the map, where its farmers work (getFields: field i lies
      // on the i-th field plot).
      if (decision.site) this.placeBuilding('field', decision.site, decision.roadTiles);
      return true;
    }
    if (decision.projectId === 'repair') {
      return decision.site !== undefined && this.startRepair(decision.site, decision.buildingTypeId);
    }
    if (decision.projectId === 'demolish' && decision.site) {
      const idx = this.state.buildings.findIndex(
        (b) => b.x === decision.site!.x && b.y === decision.site!.y,
      );
      if (idx >= 0) {
        this.state.buildings.splice(idx, 1);
      }
      return true;
    }
    const buildingTypeId =
      decision.buildingTypeId ??
      (decision.projectId.startsWith('build-')
        ? decision.projectId.slice('build-'.length)
        : null);
    if (buildingTypeId && decision.site) {
      this.state.houses +=
        buildingType(buildingTypeId).category === 'housing' ? 1 : 0;
      if (buildingTypeId === 'woodenHouse') {
        this.rebalanceHomes();
      }
      this.placeBuilding(buildingTypeId, decision.site, decision.roadTiles);
      return true;
    }
    return false;
  }

  /** Put an ordered building on the map: its construction site, its entry in
   *  the town's building list and the road the council laid to it. */
  private placeBuilding(
    typeId: string,
    site: { x: number; y: number },
    roadTiles: ReadonlyArray<string> = [],
  ): void {
    this.startConstruction(typeId, site);
    this.state.buildings.push({ x: site.x, y: site.y, typeId, state: 'planned' });
    // A road runs up to a field, never onto it: the council's road path ends
    // on the site tile, which under a house is its door but on a field is
    // the ground the crop grows on (the floor there would draw a cart track,
    // not soil).
    const fieldGround = this.fieldGround();
    for (const road of roadTiles) {
      if (!fieldGround.has(road)) this.state.roadTiles.add(road);
    }
  }

  /** Every field plot's tiles as "x,y" (planned plots included). */
  private fieldGround(): Set<string> {
    const tiles = new Set<string>();
    const { footprint } = buildingType('field');
    for (const b of this.state.buildings) {
      if (b.typeId !== 'field') continue;
      for (const f of footprint) tiles.add(`${b.x + f.dx},${b.y + f.dy}`);
    }
    return tiles;
  }

  /**
   * Create a construction site for `typeId` at `site`, stock the town
   * stockpile with its required materials and post haul jobs that move them
   * to the site. Builders then haul and build through the registered
   * ConstructionSystem each tick. Haul jobs are split into chunks a single
   * settler can carry, so no job is stranded by the weight limit.
   */
  private startConstruction(
    typeId: string,
    site: { x: number; y: number },
  ): void {
    // The stockpile predates the site, as it always has (stable entity ids).
    this.ensureTownStockpile();
    // Create the construction site: a Position, an (empty) site pile and a
    // Building. The site is placed at the council-scored tile.
    const siteEntity = this.world.createEntity();
    this.world.addComponent(siteEntity, Position, { x: site.x, y: site.y });
    this.world.addComponent(siteEntity, ItemPile);
    this.world.addComponent(siteEntity, Building, { typeId });
    this.supplySite(siteEntity, buildingType(typeId).materials);
    if (typeId === 'bridge') this.civic.syncBridges(this.world);
  }

  /**
   * Open a repair order on the damaged building standing at `site` (of
   * `typeId`, when given: two buildings can share a tile): post haul jobs for
   * its repair materials, which builders bring and then work on site
   * (ConstructionSystem). False when no such damaged building stands there or
   * its repair is already under way.
   */
  private startRepair(site: { x: number; y: number }, typeId?: string): boolean {
    for (const [entity, building, pos] of this.world.query(Building, Position)) {
      if (pos.x !== site.x || pos.y !== site.y) continue;
      if (typeId !== undefined && building.typeId !== typeId) continue;
      const materials = building.orderRepair();
      if (!materials) continue;
      if (!this.world.hasComponent(entity, ItemPile)) this.world.addComponent(entity, ItemPile);
      this.supplySite(entity, materials);
      return true;
    }
    return false;
  }

  /** The town stockpile that supplies construction materials, created on
   *  first need at the camp's stockpile (haulers fetch from it, so at the map corner
   *  every build sent the whole town on a trek). */
  private ensureTownStockpile(): Entity {
    if (!this.townStockpile) {
      this.townStockpile = this.world.createEntity();
      const at = this.campPlan?.stockpile ?? this.camp;
      this.world.addComponent(this.townStockpile, Position, { x: at.x, y: at.y });
      this.world.addComponent(this.townStockpile, Stockpile, {
        type: 'stockpileYard',
        capacityKg: 20000,
        coldStorage: false,
      });
      // Camp chores gather into it (campChores): assign jobs again, as a town
      // loaded from here does, rather than at the next hour.
      this.jobsHour = -1;
    }
    return this.townStockpile;
  }

  /**
   * Stock `materials` at the town stockpile and post haul jobs that move them
   * to `siteEntity`'s pile, split into chunks a single settler can carry.
   */
  private supplySite(siteEntity: Entity, materials: ReadonlyMap<string, number>): void {
    const weightLimitKg = simData.villager.weightLimitKg;
    const source = this.ensureTownStockpile();
    const stockpile = this.world.getComponent(source, Stockpile)!;

    // Stock the required materials at the town stockpile so haulers can fetch
    // them.
    for (const [matId, qty] of materials) {
      const cur = stockpile.stacks.get(matId)?.quantity ?? 0;
      // Stock this project's materials on top of what is already stored, so
      // concurrent build projects each get their own haulable quantity.
      stockpile.stacks.set(matId, { quantity: cur + qty, spoilageTicks: 0 });
    }

    // Post one haul job per material, split into carryable chunks.
    for (const [matId, qty] of materials) {
      const weightKg = itemType(matId).weightKg;
      const chunk = Math.max(1, Math.floor(weightLimitKg / weightKg));
      let remaining = qty;
      while (remaining > 0) {
        const jobQty = Math.min(remaining, chunk);
        const job = this.world.createEntity();
        this.world.addComponent(job, HaulJob, {
          sourceEntity: this.townStockpile,
          destEntity: siteEntity,
          typeId: matId,
          quantity: jobQty,
        });
        remaining -= jobQty;
      }
    }
  }


  /** Weather snapshot for the construction system, computed once per game day. */
  private constructionWeather(ctx: SimContext): Weather {
    const day = Math.floor(ctx.clock.ticks / TICKS_PER_DAY);
    if (day !== this.constructionWeatherDay) {
      this.constructionWeatherDay = day;
      const season = ctx.clock.season;
      const phase = (2 * Math.PI * (day % 360 - 135)) / 360;
      let temperature =
        6 + 12 * Math.cos(phase) + (this.weatherRng.nextFloat() - 0.5) * 8;
      const tMin = [-20, -5, -5, -20][season] ?? -20;
      const tMax = [24, 34, 34, 24][season] ?? 24;
      temperature = Math.min(tMax, Math.max(tMin, temperature));
      let precipitation = 0;
      const precipChance = [0.4, 0.3, 0.4, 0.5][season] ?? 0;
      if (this.weatherRng.nextFloat() < precipChance) {
        precipitation = this.weatherRng.nextFloat() * 6;
      }
      this.constructionTemperature = temperature;
      this.constructionPrecipitation = precipitation;
    }
    return this.lastConstructionWeather();
  }

  /** The construction weather last drawn: today's, or yesterday's before the
   *  construction system has run on a new day. Pure read. */
  private lastConstructionWeather(): Weather {
    return {
      season: this.clock.season,
      temperature: this.constructionTemperature,
      precipitation: this.constructionPrecipitation,
    };
  }

  /** Disaster census: one entry per naturally-occurring disaster event, newest last. */
  getDisasterEvents(): ReadonlyArray<DisasterEvent> {
    return [...this.disasterEvents];
  }

  /** Buildings by type that can be worked: finished, possibly damaged, not ruined. */
  private workingBuildingCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [, b] of this.world.query(Building)) {
      if (WORKING_STATES.has(b.state)) counts.set(b.typeId, (counts.get(b.typeId) ?? 0) + 1);
    }
    return counts;
  }

  /** Production chains the economy has run at least once (its audit names). Pure read. */
  getExercisedChains(): string[] {
    return [...this.economy.exercised()];
  }

  /** Every villager record, living and dead, for genealogy analysis. Pure read. */
  getGenealogyRecords(): ReadonlyArray<VillagerRecord> {
    return this.genealogy.getVillagers();
  }
}
