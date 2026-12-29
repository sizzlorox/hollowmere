/**
 * Town council: the self-playing "player" AI.
 *
 * The council meets through the month (council-meeting.ts) on the town board's
 * knowledge (stocks, consumption, production, housing). It has three readable
 * phases:
 *
 * 1. **Assess** — forecast each tracked resource N months ahead from stock,
 *    production, consumption and season.
 * 2. **Prioritise** — rank the problems (food shortfall, housing shortage, …).
 * 3. **Act** — choose projects within the planning budget and the builders at
 *    hand, log every decision with its reasons to the chronicle, and
 *    accept/refuse migrants.
 *
 * The council is deliberately imperfect: a fixed planning budget per month,
 * only town-board knowledge (no hidden sim state), and it can err and recover.
 * Its personality comes from its elected elders' traits (elders.ts) and bends
 * its planning (council-style.ts), so different seeds play out differently.
 *
 * Deterministic: every choice derives from the seeded PRNG and the board
 * knowledge; no Math.random, no Date.now, no iteration-order dependence.
 */

import simData from '../../data/sim.json';
import type { SimCouncil, SimRecipe } from '../../data/sim.d.js';
import type { Tile } from './worldgen.js';
import { BUILDING_TYPES, buildingType, repairMaterials } from './building.js';
import { civicTuning } from './civic.js';
import { tavernTuning } from './tavern.js';
import { traderTuning } from './barter.js';
import { rotateFields } from './council-crops.js';
import { CROPS } from './crops.js';
import type { PostedField } from './field-plots.js';
import { gatheringProblems, gatheringProject, gatheringSite, isGathering } from './council-gathering.js';
import { bestSite, changedContext, distance, nearest, roadPoints, siteScore } from './council-site.js';
import { isStonework, stoneworkProblems, stoneworkProject, stoneworkSite } from './council-stone.js';
import { isStorageProblem, storageProblems, storageProject } from './council-storage.js';
import { farmsFirst, occupancyWanted, rankByStyle, reserveWanted } from './council-style.js';
import { WELL_PROBLEM, wellProblems, wellSite } from './council-well.js';
import {
  electElders,
  electionReasons,
  personalityOf,
  readElders,
  SEATS,
  type Candidate,
  type Elder,
} from './elders.js';
import { PROJECTS, type ProjectPlan } from './town-projects.js';
import {
  budgetInHand,
  freeBuilders,
  readLastMeeting,
  repairHold,
  repairsHeld,
  waitsFromMonthlyCouncil,
  type LastMeeting,
} from './council-meeting.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from './config.js';

/** A resource the town board tracks: id, current stock, monthly flow. */
export interface ResourceKnowledge {
  readonly id: string;
  readonly stockKg: number;
  readonly consumptionKgPerMonth: number;
  readonly productionKgPerMonth: number;
}

/** Everything the town board knows — the council's only information source. */
export interface TownBoardKnowledge {
  readonly tick: number;
  readonly year: number;
  readonly month: number; // 0..11
  readonly season: number; // 0..3
  readonly population: number;
  /** resource id -> stock in kg. */
  readonly stocks: Map<string, number>;
  /** resource id -> consumption kg/month. */
  readonly consumptionPerMonth: Map<string, number>;
  /** resource id -> production kg/month. */
  readonly productionPerMonth: Map<string, number>;
  readonly housingCapacity: number;
  readonly housingOccupied: number;
  /** building type id -> buildings of that type ordered but not yet finished. */
  readonly underway?: ReadonlyMap<string, number>;
  /** Every damaged building the board can see, with whether a repair is ordered. */
  readonly damagedBuildings?: ReadonlyArray<DamagedBuildingKnowledge>;
  /** True while a fire burns in the town. */
  readonly burning?: boolean;
  /** building type id -> finished buildings of that type standing (active or damaged). */
  readonly standing?: ReadonlyMap<string, number>;
  /** Living villagers younger than adulthood (school demand). */
  readonly children?: number;
  /** Villagers who have died in this town (burial demand). */
  readonly dead?: number;
  /** The nearest one-tile water crossing the board knows of, or null (bridge demand). */
  readonly bridgeSite?: { readonly x: number; readonly y: number } | null;
  /** Where a hut of this building type would stand by its fish or wild food;
   *  null when there is none in reach, or the town has the hut
   *  (systems/gathering.ts). Asked for, as finding it searches the land. */
  readonly gatheringSite?: (hut: string) => { readonly x: number; readonly y: number } | null;
  /** The stone deposit a quarry would stand on, or null when none is in reach
   *  (systems/stonework.ts). Asked for, as finding it searches the land. */
  readonly quarrySite?: () => { readonly x: number; readonly y: number } | null;
  /** The most worn wooden house, or null when there is none to replace. */
  readonly oldHouse?: () => { readonly x: number; readonly y: number } | null;
  /** What the yard, storehouses and cellars hold and could hold (systems/stores.ts). */
  readonly storage?: StorageKnowledge;
  /** The town's farms, and how many its people could bring in when fed. */
  readonly farms?: BoardCapacity;
  /** Every field, in the economy's order. */
  readonly fields?: ReadonlyArray<PostedField>;
  /** Project id -> how it is planned (town-projects.ts townProjects); without
   *  it, the projects every town knows. */
  readonly projects?: Readonly<Record<string, ProjectPlan>>;
}

/** The town's stores on the board, in kilograms. */
export interface StorageKnowledge {
  readonly storedKg: number;
  readonly capacityKg: number;
  /** Room in the stores ordered but not finished. */
  readonly orderedKg: number;
  /** The most the town expects to hold until the next harvest is in. */
  readonly expectedKg: number;
  /** What one more cellar would keep from rotting; 0 while one is being built. */
  readonly cellarSavesKgPerMonth: number;
}

/** How many of a thing the town has, and how many its people could work. */
interface BoardCapacity {
  readonly count: number;
  readonly workable: number;
}

/** The capacities the board posts. */
export type BoardCapacityId = {
  [K in keyof TownBoardKnowledge]-?: NonNullable<TownBoardKnowledge[K]> extends BoardCapacity ? K : never;
}[keyof TownBoardKnowledge];

/** A damaged building on the town board. */
export interface DamagedBuildingKnowledge {
  readonly x: number;
  readonly y: number;
  readonly typeId: string;
  /** 0..1. */
  readonly condition: number;
  /** True once a repair order is open (materials on their way or work started). */
  readonly repairOrdered: boolean;
}

export interface ResourceForecast {
  readonly resourceId: string;
  /** Months until stock hits zero at the current net flow; null when not depleting. */
  readonly monthsUntilDepletion: number | null;
  /** Projected stock at the end of the forecast horizon (negative = shortfall). */
  readonly projectedStockKg: number;
  /** Shortfall kg over the horizon (positive = deficit). */
  readonly shortfallKg: number;
  /** Net stock change per month (production − consumption); negative = declining. */
  readonly netPerMonth: number;
  readonly risk: 'none' | 'low' | 'medium' | 'high';
  /** Human-readable reasons for this forecast. */
  readonly reasons: string[];
}

export interface Problem {
  readonly id: string; // 'food-shortfall' | 'housing-shortage' | ...
  readonly severity: number; // higher = more urgent
  readonly reasons: string[];
}

export interface CouncilTuning {
  /** How many months ahead the council forecasts. */
  readonly forecastHorizonMonths: number;
  /** Project budget earned over a month, day by day. */
  readonly planningBudgetPerMonth: number;
  /** Project id -> budget cost. */
  readonly projectCost: Map<string, number>;
  /** Food shortfall ratio (shortfall / projected need) above which risk is high. */
  readonly foodShortfallRiskThreshold: number;
  /** Housing occupancy ratio above which a housing shortage is flagged. */
  readonly housingOccupancyThreshold: number;
  /** Multiplier applied to projected need for a safety margin. */
  readonly safetyMarginMultiplier: number;
  /** Fields are planned for what the town uses of their crop times this (rot
   *  and bad years); 1 plans for exactly that. */
  readonly foodFieldMargin?: number;
}

export interface CouncilPersonality {
  /** 0..1: how risk-averse the council is (refuses migrants, holds stock). */
  readonly caution: number;
  /** 0..1: how eager to build and expand. */
  readonly expansionism: number;
  /** 0..1: how strongly the council prefers farming projects. */
  readonly farmingFirst: number;
}

const DECISION_TYPES = ['project', 'deferral', 'election'] as const;
type DecisionType = (typeof DECISION_TYPES)[number];

/** One council decision returned by act(), or the election of its elders. */
export interface CouncilDecision {
  /** Short human-readable decision sentence. */
  readonly decision: string;
  readonly type: DecisionType;
  /** Genealogy id of the elder elected first, when type === 'election'. */
  readonly villagerId?: number;
  /** Set when type === 'project'. */
  readonly projectId?: string;
  /** Scored build/demolish/road site, when the project targets a tile. */
  readonly site?: { readonly x: number; readonly y: number };
  /** Building type id for build projects (e.g. 'woodenHouse'); unset for
   *  aggregate projects such as 'expand-farming'. */
  readonly buildingTypeId?: string;
  /** Road tiles ("x,y") laid to connect the site to the existing road
   *  network, when the project includes road building. */
  readonly roadTiles?: string[];
  /** What each field is to grow, when the project turns the crops
   *  (council-crops.ts). */
  readonly sowing?: ReadonlyArray<string | null>;
  /** Budget this decision takes. */
  readonly budgetSpent: number;
  /** Human-readable reasons, one or more. */
  readonly reasons: string[];
}

/** One chronicle entry: every decision, with reasons, is visible in the UI. */
export interface ChronicleEntry {
  readonly decision: string;
  readonly type: DecisionType;
  readonly reasons: string[];
  readonly tick: number;
  readonly year: number;
  readonly month: number;
  readonly projectId?: string;
  /** The tile a project was sited on; absent in saves from before it was kept. */
  readonly site?: { readonly x: number; readonly y: number };
  /** Genealogy id of the villager an election is about. */
  readonly villagerId?: number;
}

/** When something in the chronicle happened. */
type ChronicleDate = Pick<ChronicleEntry, 'tick' | 'year' | 'month'>;

/** Migrant evaluation verdict. */
export interface MigrantVerdict {
  readonly accept: boolean;
  readonly reasons: string[];
}

/** Scored candidate building site. */
export interface SiteScore {
  readonly score: number; // 0..1
  readonly reasons: string[];
}

/** Where the town already is: homes, storage, resource piles, roads, buildings. */
export interface SiteContext {
  readonly homes: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly storage: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly resources: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly roads: ReadonlySet<string>; // "x,y" keys
  readonly buildings: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly purpose: 'field' | 'house' | 'storage' | 'workshop';
  /** Candidate buildable tiles the council may score for this project. */
  readonly candidates: ReadonlyArray<Tile>;
}

const councilData = simData.council as unknown as SimCouncil;
const DEFAULT_TUNING: CouncilTuning = {
  forecastHorizonMonths: councilData.forecastHorizonMonths,
  planningBudgetPerMonth: councilData.planningBudgetPerMonth,
  projectCost: new Map(Object.entries(councilData.projectCost)),
  foodShortfallRiskThreshold: councilData.foodShortfallRiskThreshold,
  housingOccupancyThreshold: councilData.housingOccupancyThreshold,
  safetyMarginMultiplier: councilData.safetyMarginMultiplier,
  foodFieldMargin: councilData.foodFieldMargin,
};

const DEFAULT_PERSONALITY: CouncilPersonality = {
  caution: 0.5,
  expansionism: 0.5,
  farmingFirst: 0.5,
};

/** Civic demand problems are 'civic-<building type id>'. */
const CIVIC_PREFIX = 'civic-';
/** Below every resource and housing problem: the town eats and sleeps first. */
const CIVIC_SEVERITY = 0.5;

/** Survival foundations are 'foundation-<need>'. */
const FOUNDATION_PREFIX = 'foundation-';

/** True when at least one building of `typeId` stands or is being built. */
function hasBuilding(board: TownBoardKnowledge, typeId: string): boolean {
  return (board.standing?.get(typeId) ?? 0) + (board.underway?.get(typeId) ?? 0) > 0;
}

/**
 * The survival foundations a frontier camp builds first, Banished-style, in
 * order: a real house before the tents fail, a food building, a woodcutter for
 * firewood. Each is met when one of its building types stands or is being
 * built. Severity sits above every slow shortfall (2) and below a crisis (3):
 * a town that runs out of food this month still orders fields first, but
 * bread, cheese and pots wait until the camp can shelter, feed and warm itself.
 */
const FOUNDATIONS: ReadonlyArray<{
  readonly need: string;
  readonly meetsIt: ReadonlyArray<string>;
  readonly projectId: string;
  /** What a farming council orders instead, while the town has hands for it. */
  readonly farmingProjectId?: string;
  readonly severity: number;
  readonly reason: string;
}> = [
  {
    need: 'shelter',
    meetsIt: ['woodenHouse', 'stoneHouse'],
    projectId: 'build-house',
    severity: 2.9,
    reason: 'no house stands or is being built: tents will not keep the settlers through the winter',
  },
  {
    need: 'food',
    meetsIt: ['field', 'orchard', 'pasture', 'hunterLodge', 'fisherHut', 'foragerHut'],
    projectId: 'build-hunterLodge',
    farmingProjectId: 'expand-farming',
    severity: 2.8,
    reason: 'no food building stands or is being built: the cart supplies will not last',
  },
  {
    need: 'firewood',
    meetsIt: ['woodcutter'],
    projectId: 'woodcutter',
    severity: 2.7,
    reason: 'no woodcutter stands or is being built: firewood runs out with the winter',
  },
];

/** Every survival foundation not yet met. None for a board that does not post
 *  which buildings stand (it cannot say one is missing), or an empty town. */
function foundationProblems(board: TownBoardKnowledge): Problem[] {
  if (board.standing === undefined || board.population <= 0) return [];
  return FOUNDATIONS.filter((f) => !f.meetsIt.some((id) => hasBuilding(board, id))).map((f) => ({
    id: `${FOUNDATION_PREFIX}${f.need}`,
    severity: f.severity,
    reasons: [f.reason],
  }));
}

/**
 * Civic demand (BRIEF care and community): a town board once the town is big
 * enough to need one, a burial ground once someone has died, a school once
 * there are children, a chapel (gathering hall) for a grown town, a bridge
 * over the nearest water crossing, a trading post for passing traders, a
 * tavern. One of each, never while one stands or is
 * being built, none while food runs out within the month, and none before the
 * survival foundations are at least under way.
 */
function civicProblems(board: TownBoardKnowledge, problems: ReadonlyArray<Problem>): Problem[] {
  // A board that does not post which buildings stand cannot say a civic
  // building is missing; the council knows only what the board knows.
  if (board.standing === undefined) return [];
  const famine = problems.some((p) => p.id === 'food-shortfall' && p.severity >= 3);
  if (famine) return [];
  if (problems.some((p) => p.id.startsWith(FOUNDATION_PREFIX))) return [];
  const has = (id: string): boolean => hasBuilding(board, id);
  const pop = board.population;
  const children = board.children ?? 0;
  const dead = board.dead ?? 0;
  const demand: Array<[string, boolean, string]> = [
    [
      'townBoard',
      pop >= civicTuning.townBoardMinPopulation,
      `${pop} people need a town board to post stock levels (from ${civicTuning.townBoardMinPopulation})`,
    ],
    [
      'burialGround',
      dead >= civicTuning.burialGroundMinDead,
      `${dead} dead and no burial ground: the town mourns until they are buried`,
    ],
    [
      'school',
      children >= civicTuning.schoolMinChildren,
      `${children} children and no school (from ${civicTuning.schoolMinChildren}); educated adults work faster`,
    ],
    [
      'chapel',
      pop >= civicTuning.chapelMinPopulation,
      `${pop} people and no gathering hall (from ${civicTuning.chapelMinPopulation})`,
    ],
    [
      'bridge',
      pop >= civicTuning.bridgeMinPopulation && board.bridgeSite != null,
      board.bridgeSite
        ? `the river at ${board.bridgeSite.x},${board.bridgeSite.y} cuts the land; ${pop} people need a crossing (from ${civicTuning.bridgeMinPopulation})`
        : 'no water crossing known',
    ],
    [
      'tradingPost',
      pop >= traderTuning.minPopulation,
      `${pop} people and nowhere for travelling traders to barter (from ${traderTuning.minPopulation}): seeds, livestock and rare tools pass the town by`,
    ],
    [
      'tavern',
      pop >= tavernTuning.minPopulation,
      `${pop} people and nowhere to spend an evening (from ${tavernTuning.minPopulation})`,
    ],
  ];
  const out: Problem[] = [];
  // Listed in priority order; each next one ranks a hair lower, so the cheap,
  // early town board and the burial ground come before the costly chapel.
  demand.forEach(([id, wanted, reason], rank) => {
    if (!wanted || has(id)) return;
    out.push({ id: `${CIVIC_PREFIX}${id}`, severity: CIVIC_SEVERITY - rank * 0.01, reasons: [reason] });
  });
  return out;
}

/**
 * What a workshop needs before it can work: the input it turns into its
 * product, and the project that supplies that input. A bakery with no flour
 * and no mill bakes nothing, so the council orders the mill instead; a mill
 * with no grain grinds nothing, so it sows grain. Without this, the bakery
 * came first (bread demand appears on day one) and the mill never did (flour
 * demand appears only once a bakery stands).
 */
const PREREQUISITES: Readonly<Record<string, { readonly input: string; readonly supplier: string }>> = {
  bakery: { input: 'flour', supplier: 'mill' },
  mill: { input: 'grain', supplier: 'sow-grain' },
  brewhouse: { input: 'malt', supplier: 'malthouse' },
  malthouse: { input: 'grain', supplier: 'sow-grain' },
};

/** Goods made only for a comfort (ale and its malt): nobody lives on them. */
const COMFORT_GOODS: ReadonlySet<string> = new Set(
  (simData.economy.recipes as unknown as SimRecipe[]).filter((r) => r.comfort).map((r) => r.outputId),
);
/** Below every civic building. */
const COMFORT_SEVERITY = 0.4;

/** Shortfalls of comforts rank last, and a town in a famine or without its
 *  survival foundations forgets them (as it does civic buildings). */
function rankComforts(problems: ReadonlyArray<Problem>): Problem[] {
  const pressing = problems.some(
    (p) => (p.id === 'food-shortfall' && p.severity >= 3) || p.id.startsWith(FOUNDATION_PREFIX),
  );
  return problems.flatMap((p) => {
    if (!COMFORT_GOODS.has(p.id.slice(0, -'-shortfall'.length))) return [p];
    return pressing ? [] : [{ ...p, severity: COMFORT_SEVERITY }];
  });
}

/** Raw goods whose source site adds nothing to the forecast books: a mine's
 *  ore comes in as work loads (data/sim.json workLoads.products), so its
 *  shortfall never clears. One standing or underway site meets it, or the
 *  council would order a mine every month. */
const SOURCE_SITES: Readonly<Record<string, string>> = { ironOre: 'mine' };

/** Follow the prerequisites of `projectId` back to the first project the town
 *  can use now, naming each missing input on the way. */
function resolvePrerequisites(projectId: string, board: TownBoardKnowledge): { projectId: string; missing: string[] } {
  const missing: string[] = [];
  let current = projectId;
  for (let prereq = PREREQUISITES[current]; prereq !== undefined; prereq = PREREQUISITES[current]) {
    const supplied =
      (board.stocks.get(prereq.input) ?? 0) > 0 ||
      (board.productionPerMonth.get(prereq.input) ?? 0) > 0 ||
      hasBuilding(board, prereq.supplier);
    if (supplied) break;
    missing.push(`${prereq.input} (none in store and no ${prereq.supplier})`);
    current = prereq.supplier;
  }
  return { projectId: current, missing };
}

/** What a council remembers (Council.getState). */
export interface CouncilState {
  entries: ChronicleEntry[];
  /** projectId -> tick until which the council does not order it again. */
  activeProjects: Array<[string, number]>;
  deferredMonth: string;
  deferredThisMonth: string[];
  /** Absent in saves from when the council met once a month. */
  lastMeeting?: LastMeeting | null;
  /** Absent in saves from before the town elected them. */
  elders?: Elder[];
}

/** Check a saved council, copying it. Throws a RangeError when malformed. */
function readCouncilState(value: unknown): CouncilState {
  const fail = (what: string): never => {
    throw new RangeError(`council.setState: ${what}`);
  };
  if (typeof value !== 'object' || value === null) return fail('state must be an object');
  const { entries, activeProjects, deferredMonth, deferredThisMonth, lastMeeting, elders } = value as Record<
    string,
    unknown
  >;
  const strings = (v: unknown, what: string): string[] =>
    Array.isArray(v) && v.every((s) => typeof s === 'string') ? [...v] : fail(`${what} must be a list of strings`);
  if (!Array.isArray(entries)) return fail('entries must be a list');
  if (!Array.isArray(activeProjects)) return fail('activeProjects must be a list');
  if (typeof deferredMonth !== 'string') return fail('deferredMonth must be a string');
  return {
    entries: entries.map((raw: unknown, i): ChronicleEntry => {
      const e = (
        typeof raw === 'object' && raw !== null ? raw : fail(`entry ${i} must be an object`)
      ) as ChronicleEntry;
      if (typeof e.decision !== 'string' || !DECISION_TYPES.includes(e.type)) return fail(`entry ${i} is malformed`);
      if (![e.tick, e.year, e.month].every(Number.isFinite)) return fail(`entry ${i} has no date`);
      if (e.site !== undefined && ![e.site?.x, e.site?.y].every(Number.isInteger))
        return fail(`entry ${i} site is no tile`);
      if (e.villagerId !== undefined && !Number.isInteger(e.villagerId)) return fail(`entry ${i} names no villager`);
      return {
        ...e,
        ...(e.site ? { site: { x: e.site.x, y: e.site.y } } : {}),
        reasons: strings(e.reasons, `entry ${i} reasons`),
      };
    }),
    activeProjects: activeProjects.map((raw: unknown, i): [string, number] => {
      const [id, left] = Array.isArray(raw) ? (raw as unknown[]) : [];
      return typeof id === 'string' && typeof left === 'number' && Number.isFinite(left)
        ? [id, left]
        : fail(`active project ${i} is malformed`);
    }),
    deferredMonth,
    deferredThisMonth: strings(deferredThisMonth, 'deferredThisMonth'),
    lastMeeting: readLastMeeting(lastMeeting),
    elders: readElders(elders),
  };
}

export class Council {
  private readonly tuning: CouncilTuning;
  /** What the council is like while no elder sits on it. */
  private readonly unled: CouncilPersonality;
  private personality: CouncilPersonality;
  private seated: readonly Elder[] = [];
  /** Entries appended each plan() call; exposed via chronicle(). */
  private readonly entries: ChronicleEntry[] = [];
  /** projectId -> tick until which the council waits to see what it brings
   *  before ordering another. */
  private activeProjects: Map<string, number> = new Map();
  /** "year-month" of the deferrals logged last, and the projects they named. */
  private deferredMonth = '';
  private readonly deferredThisMonth = new Set<string>();
  private meeting: LastMeeting | null = null;

  constructor(seed: number, tuning: Partial<CouncilTuning> = {}, personality: Partial<CouncilPersonality> = {}) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      throw new RangeError(`council: seed must be a finite non-negative integer, got ${seed}`);
    }
    this.tuning = {
      ...DEFAULT_TUNING,
      ...tuning,
      projectCost: tuning.projectCost ? new Map(tuning.projectCost) : new Map(DEFAULT_TUNING.projectCost),
    };
    this.unled = { ...DEFAULT_PERSONALITY, ...personality };
    this.personality = this.unled;
  }

  /** Who sits on the council. */
  elders(): readonly Elder[] {
    return this.seated;
  }

  private seat(elders: readonly Elder[]): void {
    this.seated = elders;
    this.personality = elders.length > 0 ? personalityOf(elders) : this.unled;
  }

  /** Have `people`, the town's living grown-ups, fill the seats of the elders
   *  no longer among them. Null, with nothing logged, when nobody is elected. */
  elect(date: ChronicleDate, people: readonly Candidate[]): CouncilDecision | null {
    const alive = new Set(people.map((p) => p.id));
    const sitting = this.seated.filter((e) => alive.has(e.id));
    const gone = this.seated.filter((e) => !alive.has(e.id));
    if (gone.length === 0 && sitting.length >= SEATS) return null;
    const won = electElders(
      people,
      sitting.map((e) => e.id),
      SEATS - sitting.length,
    );
    const elected = won.map(({ candidate: { id, name, traits } }): Elder => ({ id, name, traits: { ...traits } }));
    this.seat([...sitting, ...elected]);
    if (elected.length === 0) return null;
    const names = (elders: readonly Elder[]): string => elders.map((e) => e.name).join(', ');
    const instead = gone.length > 0 ? ` in place of ${names(gone)}` : '';
    const decision: CouncilDecision = {
      decision: `The town elects ${names(elected)} to its council${instead}`,
      type: 'election',
      villagerId: elected[0].id,
      budgetSpent: 0,
      reasons: electionReasons(won, this.personality),
    };
    this.logEntry(date.tick, date, decision);
    return decision;
  }

  /** Phase 1 — assess: forecast each tracked resource from board knowledge. */
  assess(board: TownBoardKnowledge): ResourceForecast[] {
    const forecasts: ResourceForecast[] = [];
    const horizon = this.tuning.forecastHorizonMonths;
    const season = board.season;
    const isWinter = season === 3;

    for (const [resourceId, stock] of board.stocks) {
      const eaten = board.consumptionPerMonth.get(resourceId) ?? 0;
      const margin = this.marginFor(resourceId);
      const consumption = eaten * margin;
      const production = board.productionPerMonth.get(resourceId) ?? 0;
      const netPerMonth = production - consumption;

      const projected = stock + netPerMonth * horizon;
      const need = consumption * horizon * reserveWanted(this.tuning.safetyMarginMultiplier, this.personality);
      // Workshops produce every day, so what they will make over the horizon
      // counts against the need. Food keeps the stock-only forecast: fields
      // yield at harvest, and the council cannot eat next autumn's grain now.
      const expected = resourceId === 'food' ? 0 : production * horizon;
      const shortfallKg = Math.max(0, need - stock - expected);
      const ratio = need > 0 ? shortfallKg / need : 0;

      let monthsUntilDepletion: number | null = null;
      if (netPerMonth < 0 && stock > 0) {
        const deplete = stock / -netPerMonth;
        // Only report depletion within the forecast horizon; beyond it the
        // council plans on current stock plus expected replenishment.
        monthsUntilDepletion = deplete <= horizon ? deplete : null;
      }

      let risk: ResourceForecast['risk'] = 'none';
      const reasons: string[] = [];
      reasons.push(
        `stock ${stock.toFixed(0)} kg; consumption ${eaten.toFixed(0)} kg/month; production ${production.toFixed(0)} kg/month`,
      );
      if (margin !== 1) {
        reasons.push(
          `planning for ${consumption.toFixed(0)} kg/month: consumption + ${((margin - 1) * 100).toFixed(0)}% for rot and bad harvests`,
        );
      }
      if (netPerMonth < 0) {
        reasons.push(
          `net loss ${(-netPerMonth).toFixed(1)} kg/month, depletes in ${monthsUntilDepletion?.toFixed(1) ?? '∞'} months`,
        );
      } else if (netPerMonth > 0) {
        reasons.push(`net gain ${netPerMonth.toFixed(1)} kg/month`);
      } else {
        reasons.push('balanced production and consumption');
      }

      if (isWinter && resourceId === 'food') {
        reasons.push(`winter (month ${board.month}) — no field production, consumption draws on stock`);
      }

      if (ratio >= this.tuning.foodShortfallRiskThreshold) {
        risk = 'high';
        reasons.push(
          `shortfall ${shortfallKg.toFixed(0)} kg over ${horizon}-month horizon — above ${(this.tuning.foodShortfallRiskThreshold * 100).toFixed(0)}% risk threshold`,
        );
      } else if (ratio > 0.15) {
        risk = 'medium';
        reasons.push(`shortfall ${shortfallKg.toFixed(0)} kg over ${horizon}-month horizon`);
      } else if (projected < 0) {
        risk = 'low';
        reasons.push(`projected stock goes negative by month ${horizon}`);
      } else {
        reasons.push(`projected stock ${projected.toFixed(0)} kg at horizon — no shortfall`);
      }

      forecasts.push({
        resourceId,
        monthsUntilDepletion,
        projectedStockKg: projected,
        shortfallKg,
        netPerMonth,
        risk,
        reasons,
      });
    }
    forecasts.sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    return forecasts;
  }

  /** Phase 2 — prioritise: rank problems from forecasts and board state. */
  prioritise(forecasts: ReadonlyArray<ResourceForecast>, board: TownBoardKnowledge): Problem[] {
    const problems: Problem[] = [];

    // Every tracked resource with a forecast shortfall becomes a problem, so
    // the council acts on firewood, tools, clothing and grain as well as food.
    for (const forecast of forecasts) {
      if (forecast.risk === 'none') {
        if (forecast.netPerMonth < 0) {
          problems.push({
            id: `${forecast.resourceId}-shortfall`,
            severity: 1,
            reasons: [
              `${forecast.resourceId} stock declining by ${(-forecast.netPerMonth).toFixed(0)} kg/month (consumption exceeds production)`,
            ],
          });
        }
        continue;
      }
      let severity = 0;
      const reasons: string[] = [];
      if (forecast.monthsUntilDepletion !== null && forecast.monthsUntilDepletion <= 1) {
        severity = 3;
        reasons.push(
          `${forecast.resourceId} runs out in ${forecast.monthsUntilDepletion.toFixed(1)} month(s) at current consumption`,
        );
      } else if (forecast.shortfallKg > 0) {
        severity = 2;
        reasons.push(
          `${forecast.resourceId} shortfall ${forecast.shortfallKg.toFixed(0)} kg over the ${this.tuning.forecastHorizonMonths}-month forecast`,
        );
      } else {
        severity = 1;
        reasons.push(`${forecast.resourceId} stock trending down but within the horizon`);
      }
      problems.push({ id: `${forecast.resourceId}-shortfall`, severity, reasons });
    }

    // Housing is a board-level problem the council can observe directly.
    const occupancy = board.housingCapacity > 0 ? board.housingOccupied / board.housingCapacity : 0;
    const crowdedFrom = occupancyWanted(this.tuning.housingOccupancyThreshold, this.personality);
    if (occupancy >= crowdedFrom) {
      const severity = occupancy >= 1.0 ? 3 : 2;
      problems.push({
        id: 'housing-shortage',
        severity,
        reasons: [
          `housing at ${(occupancy * 100).toFixed(0)}% (${board.housingOccupied}/${board.housingCapacity})`,
          `above the ${(crowdedFrom * 100).toFixed(0)}% occupancy threshold`,
        ],
      });
    }
    problems.push(...foundationProblems(board));
    problems.push(...wellProblems(board));
    problems.push(...gatheringProblems(board, problems));
    problems.push(...civicProblems(board, problems));
    problems.push(...stoneworkProblems(board, problems));
    problems.push(...storageProblems(board));
    return rankByStyle(rankComforts(problems), this.personality).sort(
      (a, b) => b.severity - a.severity || a.id.localeCompare(b.id),
    );
  }

  /** How long the council gives a project to show what it brings before
   *  ordering another: a month or two, by personality. */
  private projectWaitTicks(): number {
    return Math.max(1, Math.round(2 - this.personality.expansionism)) * DAYS_PER_MONTH * TICKS_PER_DAY;
  }

  /** What the town plans to make of a resource, as a multiple of what it uses.
   *  Fields, the farms' and the mill's, are planned with a margin for rot and
   *  bad years: fields that only just cover the need leave nothing in store for
   *  a failed harvest. The margin follows the need, not the store. */
  private marginFor(resourceId: string): number {
    return resourceId === 'food' || CROPS.includes(resourceId) ? (this.tuning.foodFieldMargin ?? 1) : 1;
  }

  /** How `projectId` is planned; empty for one that declares nothing. */
  private planOf(projectId: string, { projects = PROJECTS }: TownBoardKnowledge): ProjectPlan {
    return Object.hasOwn(projects, projectId) ? projects[projectId] : {};
  }

  /** True when the town has as many of what the project adds as it can work. */
  private atCapacity({ capAt }: ProjectPlan, board: TownBoardKnowledge): boolean {
    const capacity = capAt && board[capAt];
    return capacity !== undefined && capacity.count >= capacity.workable;
  }

  /** True while the town, with what is already ordered, would still make less
   *  of the project's resource than it plans for: no use waiting to see it. A
   *  board that does not post the project's capacity cannot say. */
  private reorderNow({ reorderWhileShort, capAt }: ProjectPlan, board: TownBoardKnowledge): boolean {
    if (reorderWhileShort === undefined || (capAt && board[capAt] === undefined)) return false;
    const used = board.consumptionPerMonth.get(reorderWhileShort) ?? 0;
    return (board.productionPerMonth.get(reorderWhileShort) ?? 0) < used * this.marginFor(reorderWhileShort);
  }

  /** The last meeting, or null before the first. */
  lastMeeting(): LastMeeting | null {
    return this.meeting;
  }

  /** True when the order the last meeting put off can be paid for at `tick`. */
  canPayWaiting(tick: number): boolean {
    const waitingFor = this.meeting?.waitingFor ?? null;
    return waitingFor !== null && budgetInHand(this.meeting, tick, this.tuning.planningBudgetPerMonth) >= waitingFor;
  }

  /** Phase 3 — act: choose projects within the budget and builders at hand, log
   *  every decision. The most urgent goes first: once one has to wait,
   *  everything less urgent waits behind it. */
  act(
    tick: number,
    board: TownBoardKnowledge,
    problems: ReadonlyArray<Problem>,
    siteContext: SiteContext | null = null,
  ): CouncilDecision[] {
    const decisions: CouncilDecision[] = [];
    let budget = budgetInHand(this.meeting, tick, this.tuning.planningBudgetPerMonth);
    let builders = freeBuilders(board);

    // Forget projects whose time is up; a finished project frees its problem.
    this.activeProjects = new Map([...this.activeProjects].filter(([, until]) => tick < until));

    const activeProjectIds = new Set(this.activeProjects.keys());

    const rotation = rotateFields(board, problems, this.entries);
    if (rotation) {
      decisions.push(rotation);
      this.logEntry(tick, board, rotation);
    }

    // Repairs come first: a standing town is worth more than a new one, but
    // they take at most the repair share of the budget in hand.
    const { orders: repairs, waitingFor: repairWaits } = repairsHeld(this.meeting, tick)
      ? { orders: [], waitingFor: null }
      : this.orderRepairs(tick, board, budget, builders);
    /** What the first project put off costs. */
    let putOffCost: number | null = null;
    builders -= repairs.length;
    for (const repair of repairs) {
      budget -= repair.budgetSpent;
      decisions.push(repair);
    }

    const claimedSites: Array<{ x: number; y: number }> = [];
    const claimedTiles = new Set<string>();
    const deferred: Array<{ projectId: string; reason: string }> = [];
    /** What the first order put off is short of; the rest wait behind it. */
    let shortOf: 'budget' | 'builders' | null = null;
    for (const problem of problems) {
      const project = this.projectForProblem(problem, board);
      if (!project) {
        continue; // no known project for this problem; nothing to do
      }
      const plan = this.planOf(project.projectId, board);
      if (this.atCapacity(plan, board)) continue; // nobody has hands for another
      if (activeProjectIds.has(project.projectId) && !this.reorderNow(plan, board)) {
        continue; // already working on this problem; don't duplicate
      }
      const buildingTypeId = this.projectToBuildingType(project.projectId, plan);
      if (
        buildingTypeId &&
        buildingTypeId !== 'woodenHouse' &&
        !plan.countsFromOrder &&
        (board.underway?.get(buildingTypeId) ?? 0) >= councilData.maxUnfinishedPerType
      ) {
        continue; // enough of these are already being built; wait for them
      }
      const groundSite = gatheringSite(problem, board, claimedTiles) ?? stoneworkSite(problem, board, decisions);
      if ((isGathering(problem) || isStonework(problem)) && !groundSite) continue; // its place went to another order

      const cost = this.tuning.projectCost.get(project.projectId) ?? 0;
      const ahead = deferred[0]?.projectId;
      if (shortOf === null && (cost > budget || builders <= 0)) {
        shortOf = cost > budget ? 'budget' : 'builders';
        putOffCost = cost;
      }
      if (shortOf !== null) {
        const why =
          ahead !== undefined && ahead !== project.projectId
            ? `waits behind ${ahead}`
            : shortOf === 'budget'
              ? `only ${Math.floor(budget * 10 + 1e-6) / 10} remains`
              : 'every builder the town can spare is on a site';
        deferred.push({
          projectId: project.projectId,
          reason: `${project.projectId} costs ${cost} budget, ${why}: ${problem.reasons.join('; ')}`,
        });
        continue;
      }

      budget -= cost;
      builders -= 1;
      const duration = this.projectWaitTicks() / (DAYS_PER_MONTH * TICKS_PER_DAY);
      this.activeProjects.set(project.projectId, tick + this.projectWaitTicks());

      // Build projects target a scored site: pick the best candidate tile and
      // lay a road to connect it to the existing road network. Aggregate
      // projects (e.g. expand-farming) have no site.
      let site: { x: number; y: number } | null = null;
      let roadTiles: string[] = [];
      let sentence = project.sentence;
      if (buildingTypeId === 'bridge' && board.bridgeSite) {
        // A bridge spans the water crossing the board knows of (civicProblems
        // raises no bridge demand without one); no land candidate will do,
        // and no road is laid across the river.
        site = { x: board.bridgeSite.x, y: board.bridgeSite.y };
        sentence = `${project.sentence} at ${site.x},${site.y}`;
      } else if (buildingTypeId && siteContext) {
        // The site context is a snapshot from before this meeting's orders, so
        // the tiles ordered at it are claimed here, not in the context.
        const scored =
          groundSite ??
          this.selectSite(
            buildingTypeId,
            changedContext(siteContext, { buildings: [...siteContext.buildings, ...claimedSites] }),
            claimedTiles,
          );
        if (scored) {
          site = scored;
          claimedSites.push(scored);
          for (const f of buildingType(buildingTypeId).footprint)
            claimedTiles.add(`${scored.x + f.dx},${scored.y + f.dy}`);
          roadTiles = this.roadTilesBetween(scored, siteContext);
          sentence = `${project.sentence} at ${scored.x},${scored.y}`;
        }
      }

      const decision: CouncilDecision = {
        decision: sentence,
        type: 'project',
        projectId: project.projectId,
        site: site ?? undefined,
        buildingTypeId: buildingTypeId ?? undefined,
        roadTiles: roadTiles.length > 0 ? roadTiles : undefined,
        budgetSpent: cost,
        reasons: [...problem.reasons, `costs ${cost} budget; ${duration}-month build`],
      };
      decisions.push(decision);
      this.logEntry(tick, board, decision);
    }
    if (
      siteContext &&
      siteContext.buildings.length > 0 &&
      budget > 0 &&
      problems.length === 0 &&
      repairs.length === 0 &&
      !activeProjectIds.has('demolish')
    ) {
      const cost = this.tuning.projectCost.get('demolish') ?? 1;
      if (cost <= budget) {
        let target: { x: number; y: number } | null = null;
        let bestDist = -1;
        for (const building of siteContext.buildings) {
          const dist = siteContext.homes.length ? nearest(building, siteContext.homes) : 1000;
          if (dist > bestDist) {
            bestDist = dist;
            target = building;
          }
        }
        if (target) {
          budget -= cost;
          // At most one a month, however often the council meets.
          this.activeProjects.set('demolish', tick + DAYS_PER_MONTH * TICKS_PER_DAY);
          const decision: CouncilDecision = {
            decision: `Council orders demolish at ${target.x},${target.y}`,
            type: 'project',
            projectId: 'demolish',
            site: target,
            budgetSpent: cost,
            reasons: [`redeveloping the site; it is ${bestDist} tile(s) from the nearest home`],
          };
          decisions.push(decision);
          this.logEntry(tick, board, decision);
        }
      }
    }

    const deferral = this.deferralFor(
      board,
      deferred,
      shortOf === 'builders' ? 'every spare builder is on a site' : 'planning budget spent for now',
    );
    if (deferral) {
      decisions.push(deferral);
      this.logEntry(tick, board, deferral);
    }
    this.meeting = {
      tick,
      budget,
      waitingFor: putOffCost ?? repairWaits,
      repairsHeldUntil: repairHold(this.meeting, tick, putOffCost !== null),
    };
    return decisions;
  }

  /** All of a meeting's deferrals as one decision (one chronicle line), naming
   *  each project once a month: five 'Defer …' lines a month buried the
   *  orders. Null when nothing new was deferred this month. */
  private deferralFor(
    board: TownBoardKnowledge,
    deferred: ReadonlyArray<{ projectId: string; reason: string }>,
    cause: string,
  ): CouncilDecision | null {
    const monthKey = `${board.year}-${board.month}`;
    if (this.deferredMonth !== monthKey) {
      this.deferredMonth = monthKey;
      this.deferredThisMonth.clear();
    }
    const fresh = deferred.filter((d) => {
      if (this.deferredThisMonth.has(d.projectId)) return false;
      this.deferredThisMonth.add(d.projectId);
      return true;
    });
    if (fresh.length === 0) return null;
    return {
      decision: `Defer ${fresh.map((d) => d.projectId).join(', ')}: ${cause}`,
      type: 'deferral',
      budgetSpent: 0,
      reasons: fresh.map((d) => d.reason),
    };
  }

  /** A meeting's repair orders: damaged buildings with no repair under way,
   *  housing first, then the worst condition (ties by tile), while the repair
   *  share of `budget` and the free `builders` last. Each is logged to the
   *  chronicle with its reasons. `waitingFor`: the budget that pays for the
   *  next repair, null when none is left to order. */
  private orderRepairs(
    tick: number,
    board: TownBoardKnowledge,
    budget: number,
    builders: number,
  ): { orders: CouncilDecision[]; waitingFor: number | null } {
    const cost = this.tuning.projectCost.get('repair');
    // A house mended beside a fire catches again and keeps the fire going.
    if (cost === undefined || board.burning) return { orders: [], waitingFor: null };
    const isHousing = (typeId: string): number => (buildingType(typeId).category === 'housing' ? 0 : 1);
    const queue = (board.damagedBuildings ?? [])
      .filter((b) => !b.repairOrdered)
      .sort((a, b) => isHousing(a.typeId) - isHousing(b.typeId) || a.condition - b.condition || a.x - b.x || a.y - b.y);
    let repairBudget = budget * councilData.repairBudgetShare;
    const out: CouncilDecision[] = [];
    for (const target of queue) {
      if (cost > repairBudget || out.length >= builders) break;
      repairBudget -= cost;
      const materials = [...repairMaterials(target.typeId, target.condition)]
        .map(([id, qty]) => `${qty} ${id}`)
        .join(', ');
      const decision: CouncilDecision = {
        decision: `Council orders repair of ${target.typeId} at ${target.x},${target.y}`,
        type: 'project',
        projectId: 'repair',
        site: { x: target.x, y: target.y },
        buildingTypeId: target.typeId,
        budgetSpent: cost,
        reasons: [
          `${target.typeId} at ${target.x},${target.y} is damaged: condition ${Math.round(target.condition * 100)}%`,
          materials ? `repair hauls ${materials} to the site` : 'repair needs labour only, no materials',
          `costs ${cost} budget`,
        ],
      };
      out.push(decision);
      this.logEntry(tick, board, decision);
    }
    return { orders: out, waitingFor: out.length < queue.length ? cost / councilData.repairBudgetShare : null };
  }

  private projectForProblem(
    problem: Problem,
    board: TownBoardKnowledge,
  ): { projectId: string; sentence: string } | null {
    // Map each resource shortfall to the building project that produces it.
    const projectByResource: Record<string, string> = {
      food: 'expand-farming',
      // A grain field for the mill and fodder, not a farm that feeds the town:
      // ordering a food farm for grain filled the store for a decade (M6).
      grain: 'sow-grain',
      firewood: 'woodcutter',
      tool: 'smithy',
      clothing: 'tailor',
      plank: 'woodcutter',
      charcoal: 'charcoalKiln',
      flour: 'mill',
      iron: 'bloomery',
      cloth: 'tailor',
      hide: 'tanner',
      bread: 'bakery',
      cheese: 'dairy',
      remedies: 'herbalist',
      pottery: 'potter',
      ironOre: 'build-mine',
      malt: 'malthouse',
      ale: 'brewhouse',
    };

    if (problem.id.endsWith('-shortfall')) {
      const resourceId = problem.id.slice(0, -'-shortfall'.length);
      const wanted = projectByResource[resourceId];
      if (!wanted) return null;
      const site = SOURCE_SITES[resourceId];
      if (site !== undefined && hasBuilding(board, site)) return null;
      const { projectId, missing } = resolvePrerequisites(wanted, board);
      if (!this.tuning.projectCost.has(projectId)) return null;
      // One malthouse and one brewhouse supply a whole town, and a comfort
      // waits for the one ordered instead of getting a second.
      if (COMFORT_GOODS.has(resourceId) && hasBuilding(board, projectId)) return null;
      const stock = board.stocks.get(resourceId) ?? 0;
      const consumption = board.consumptionPerMonth.get(resourceId) ?? 0;
      const first = missing.length > 0 ? `, needs ${missing.join(', then ')} first` : '';
      return {
        projectId,
        sentence: `Council orders ${projectId}: ${resourceId} forecast shortfall${first} — ${stock.toFixed(0)} kg stock vs ${consumption.toFixed(0)} kg/month consumption`,
      };
    }
    if (problem.id.startsWith(FOUNDATION_PREFIX)) {
      const foundation = FOUNDATIONS.find((f) => `${FOUNDATION_PREFIX}${f.need}` === problem.id);
      if (!foundation) return null;
      const field = farmsFirst(this.personality) ? foundation.farmingProjectId : undefined;
      const sows = field !== undefined && !this.atCapacity(this.planOf(field, board), board);
      const projectId = sows ? field : foundation.projectId;
      if (!this.tuning.projectCost.has(projectId)) return null;
      const wish = sows ? ', and the elders put farming before hunting' : '';
      return { projectId, sentence: `Council orders ${projectId}: the camp needs ${foundation.need} first${wish}` };
    }
    if (problem.id === WELL_PROBLEM) {
      if (!this.tuning.projectCost.has('well')) return null;
      return { projectId: 'well', sentence: 'Council orders well: water at hand, and buckets for a fire' };
    }
    if (isGathering(problem)) return gatheringProject(problem, this.tuning.projectCost);
    if (isStonework(problem)) return stoneworkProject(problem, this.tuning.projectCost);
    if (isStorageProblem(problem)) return storageProject(problem, this.tuning.projectCost);
    if (problem.id.startsWith(CIVIC_PREFIX)) {
      const projectId = problem.id.slice(CIVIC_PREFIX.length);
      if (!this.tuning.projectCost.has(projectId)) return null;
      return { projectId, sentence: `Council orders ${projectId}: ${problem.reasons[0]}` };
    }
    if (problem.id === 'housing-shortage') {
      if (!this.tuning.projectCost.has('build-house')) return null;
      return {
        projectId: 'build-house',
        sentence: `Council orders build-house: housing at ${((board.housingOccupied / Math.max(1, board.housingCapacity)) * 100).toFixed(0)}% occupancy`,
      };
    }
    return null;
  }

  /** The building type a project puts on the map: the one it declares, else the
   *  one its id names, or null when it builds nothing. */
  private projectToBuildingType(projectId: string, { builds }: ProjectPlan): string | null {
    if (builds !== undefined) return builds;
    const id = projectId.replace(/^(build|rebuild)-/, '');
    return BUILDING_TYPES.has(id) ? id : null;
  }

  /** Scoring purpose for a building's site, from its category. */
  private sitePurpose(typeId: string): 'field' | 'house' | 'storage' | 'workshop' {
    const { category } = buildingType(typeId);
    if (category === 'housing') return 'house';
    if (category === 'storage') return 'storage';
    if (category === 'food') return 'field';
    return 'workshop';
  }

  /** Pick the highest-scoring buildable candidate tile for a building.
   *  Ties break deterministically by position (lower x, then lower y). */
  private selectSite(
    typeId: string,
    context: SiteContext,
    claimed: ReadonlySet<string> = new Set(),
  ): { x: number; y: number } | null {
    if (typeId === 'well') {
      const dug = wellSite(context, claimed);
      if (dug) return dug;
    }
    return bestSite(buildingType(typeId), changedContext(context, { purpose: this.sitePurpose(typeId) }), claimed);
  }

  /** Deterministic L-shaped road path from the nearest existing road or home
   *  to `site`. Returns "x,y" tile keys (excluding the start). */
  private roadTilesBetween(site: { x: number; y: number }, context: SiteContext): string[] {
    const starts: Array<{ x: number; y: number }> = [
      ...context.homes,
      ...[...context.roads].map((key) => {
        const [x, y] = key.split(',').map(Number);
        return { x, y };
      }),
    ];
    let start: { x: number; y: number } | null = null;
    let best = Infinity;
    for (const s of starts) {
      const d = distance(s, site);
      if (d < best) {
        best = d;
        start = s;
      }
    }
    if (!start) return [];
    const tiles: string[] = [];
    let cx = start.x;
    let cy = start.y;
    const sx = site.x > cx ? 1 : site.x < cx ? -1 : 0;
    const sy = site.y > cy ? 1 : site.y < cy ? -1 : 0;
    while (cx !== site.x) {
      cx += sx;
      tiles.push(`${cx},${cy}`);
    }
    while (cy !== site.y) {
      cy += sy;
      tiles.push(`${cx},${cy}`);
    }
    return tiles;
  }

  private logEntry(tick: number, board: Pick<ChronicleDate, 'year' | 'month'>, decision: CouncilDecision): void {
    this.entries.push({
      decision: decision.decision,
      type: decision.type,
      reasons: [...decision.reasons],
      tick,
      year: board.year,
      month: board.month,
      projectId: decision.projectId,
      ...(decision.site ? { site: { x: decision.site.x, y: decision.site.y } } : {}),
      ...(decision.villagerId === undefined ? {} : { villagerId: decision.villagerId }),
    });
  }

  /** Every decision ever made, with reasons — the explainable chronicle. */
  chronicle(): ReadonlyArray<ChronicleEntry> {
    return [...this.entries];
  }

  /** The council's memory for a save: its chronicle, the projects under way,
   *  the deferrals already logged this month, the last meeting and the elders,
   *  who make its personality. Tuning comes from the constructor. */
  getState(): CouncilState {
    return {
      entries: this.entries.map((e) => ({ ...e, reasons: [...e.reasons] })),
      activeProjects: [...this.activeProjects],
      deferredMonth: this.deferredMonth,
      deferredThisMonth: [...this.deferredThisMonth],
      lastMeeting: this.meeting === null ? null : { ...this.meeting },
      elders: this.seated.map((e) => ({ ...e, traits: { ...e.traits } })),
    };
  }

  /** Restore state produced by getState(). Rejects malformed state before
   *  changing anything. */
  setState(state: CouncilState): void {
    const { entries, activeProjects, deferredMonth, deferredThisMonth, lastMeeting, elders } = readCouncilState(state);
    this.seat(elders ?? []);
    this.entries.length = 0;
    for (const entry of entries) this.entries.push(entry);
    this.activeProjects =
      state.lastMeeting === undefined
        ? waitsFromMonthlyCouncil(activeProjects, entries, this.projectWaitTicks())
        : new Map(activeProjects);
    this.deferredMonth = deferredMonth;
    this.deferredThisMonth.clear();
    for (const id of deferredThisMonth) this.deferredThisMonth.add(id);
    this.meeting = lastMeeting ?? null;
  }

  /** Accept or refuse a migrant group, based on food and housing forecasts. */
  evaluateMigrants(count: number, board: TownBoardKnowledge): MigrantVerdict {
    const reasons: string[] = [];
    const stock = board.stocks.get('food') ?? 0;
    const consumption = board.consumptionPerMonth.get('food') ?? 0;
    const production = board.productionPerMonth.get('food') ?? 0;
    const net = production - consumption;

    let monthsUntilDepletion: number | null = null;
    if (net < 0 && stock > 0) {
      monthsUntilDepletion = stock / -net;
    }

    const occupancy = board.housingCapacity > 0 ? board.housingOccupied / board.housingCapacity : 0;
    const freeHousing = board.housingCapacity - board.housingOccupied;
    const fitsHousing = freeHousing >= count;

    let accept = true;
    const caution = this.personality.caution;

    // Food check: cautious councils need a larger surplus. When stock is
    // growing the buffer is effectively infinite; otherwise it is the months
    // until the stock runs out at the current net flow.
    let monthsOfFood: number;
    if (net > 0 && stock > 0) {
      monthsOfFood = Infinity;
    } else if (monthsUntilDepletion !== null) {
      monthsOfFood = monthsUntilDepletion;
    } else {
      monthsOfFood = 0;
    }
    const requiredBuffer = 2 + caution * 3; // 2..5 months
    if (monthsOfFood < requiredBuffer) {
      accept = false;
      reasons.push(
        `food lasts ${monthsOfFood === Infinity ? 'indefinitely' : monthsOfFood.toFixed(1)} month(s), below the ${requiredBuffer.toFixed(1)} month(s) this council requires`,
      );
    } else {
      reasons.push(
        `food stock supports ${count} newcomer(s) for ${monthsOfFood === Infinity ? 'indefinitely' : monthsOfFood.toFixed(1)} month(s)`,
      );
    }

    // Housing check: expansionist councils accept tighter housing.
    if (!fitsHousing) {
      accept = false;
      reasons.push(
        `only ${freeHousing} free house(s) for ${count} newcomer(s); expansionism ${(this.personality.expansionism * 100).toFixed(0)}%`,
      );
    } else if (occupancy > 0.9 && this.personality.expansionism < 0.5) {
      accept = false;
      reasons.push(
        `housing ${(occupancy * 100).toFixed(0)}% full and the council is not expansionist enough to crowd it`,
      );
    } else {
      reasons.push(`${freeHousing} free house(s) for ${count} newcomer(s)`);
    }

    // Personality modifier: very expansionist councils accept despite thin food.
    if (!accept && this.personality.expansionism > 0.8 && stock > count * 50) {
      accept = true;
      reasons.push(`expansionist override: stock ${stock.toFixed(0)} kg outweighs the thin buffer`);
    }

    this.entries.push({
      decision: `${accept ? 'Accept' : 'Refuse'} ${count} migrant(s)`,
      type: 'project',
      reasons,
      tick: board.tick,
      year: board.year,
      month: board.month,
    });

    return { accept, reasons };
  }

  /** Score a candidate building site. 0 = unusable, 1 = ideal. */
  scoreSite(tile: Tile, context: SiteContext): SiteScore {
    const reasons: string[] = [];
    const score = siteScore(tile, context, roadPoints(context.roads), reasons);
    return { score, reasons };
  }
}
