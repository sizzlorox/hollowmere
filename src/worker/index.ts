import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import { Settlement, type SettlementRecord, type WorldState } from '../sim/settlement.js';
import { generateWorld, type World, type Tile } from '../sim/worldgen.js';
import { Climate, type ClimateSnapshot } from '../sim/climate.js';
import { Ecology, type EcologyYearlyRecord, type EcologyState } from '../sim/ecology.js';
import { buildingType } from '../sim/building.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DeathCause } from '../sim/needs.js';
import { Council, type ChronicleEntry, type CouncilDecision, type SiteContext } from '../sim/council.js';
import type { DisasterType } from '../sim/disasters.js';

let settlement: Settlement | null = null;
let climate: Climate | null = null;
let ecology: Ecology | null = null;
let currentWorld: World | null = null;
let worldSeed: number = 1;
// Last game day for which climate/ecology have been advanced. -1 = not yet
// initialised; set to 0 during init() so day 0 exists before the first tick.
let lastDay = -1;
let council: Council | null = null;
/** Last (year, month) for which the council ran, so it runs once per month. */
let lastCouncilMonth: { year: number; month: number } | null = null;

/** One debug-triggered disaster event, displayed in the observer chronicle. */
export interface DisasterEvent {
  readonly type: DisasterType;
  readonly tick: number;
  readonly description: string;
  /** Stock kg destroyed, when applicable. */
  readonly foodLost: number;
  /** Villagers lost, when applicable. */
  readonly populationLost: number;
}

/** Disaster events triggered from the observer debug menu, newest last. */
let disasterEventLog: DisasterEvent[] = [];

// ============================================================================
// Worker registry — simulation systems plug in here.
//
// Integration steps register a WorkerSystem with registerSystem(); none of
// them edit this file. Hooks run in registration order: onInit once at
// init(), onTick every tick, onDay when the game day changes, onMonth when
// the game month changes, and onCouncilDecision for each council decision.
// ============================================================================

/** Snapshot of the worker's world handed to every system hook. `settlement`,
 *  `climate`, `ecology`, `council` and `world` are the live instances; read
 *  them on each call so a re-init() always sees the current world. */
export interface WorkerContext {
  readonly tick: number;
  /** Game day index (0-based) for the current tick. */
  readonly day: number;
  /** Total months elapsed since world start. */
  readonly month: number;
  /** Game year for the current tick. */
  readonly year: number;
  /** Month of year (0..DAYS_PER_MONTH-1) for the current tick. */
  readonly monthInYear: number;
  readonly dayChanged: boolean;
  readonly monthChanged: boolean;
  readonly settlement: Settlement;
  readonly climate: Climate;
  readonly ecology: Ecology;
  readonly council: Council;
  readonly world: World;
}

/** A simulation system that plugs into the worker tick. Implement the hooks
 *  you need and register with {@link registerSystem}. Hooks run in
 *  registration order. */
export interface WorkerSystem {
  readonly name: string;
  onInit?(ctx: WorkerContext): void;
  onTick?(ctx: WorkerContext): void;
  onDay?(ctx: WorkerContext): void;
  onMonth?(ctx: WorkerContext): void;
  /** Called once per council decision, in the month the decision was made.
   *  Each applier decides which `decision.type` it handles. */
  onCouncilDecision?(decision: CouncilDecision, ctx: WorkerContext): void;
}

/** Registered worker systems, in registration order. Append-only. */
const systems: WorkerSystem[] = [];

/** Register a worker system that plugs into the simulation tick. Modules add
 *  themselves here; adding a new piece never requires editing this file. */
export function registerSystem(system: WorkerSystem): void {
  systems.push(system);
}

function requireInitialized(): void {
  if (!settlement || !climate || !ecology || !council || !currentWorld) {
    throw new Error('worker: not initialized; call init() first');
  }
}

function makeContext(tick: number, dayChanged: boolean, monthChanged: boolean): WorkerContext {
  requireInitialized();
  const day = Math.floor(tick / TICKS_PER_DAY);
  const month = Math.floor(tick / (TICKS_PER_DAY * DAYS_PER_MONTH));
  const year = Math.floor(tick / TICKS_PER_YEAR);
  return {
    tick,
    day,
    month,
    year,
    monthInYear: month % DAYS_PER_MONTH,
    dayChanged,
    monthChanged,
    settlement: settlement!,
    climate: climate!,
    ecology: ecology!,
    council: council!,
    world: currentWorld!,
  };
}

// ------ built-in behaviour moved onto the registry ------

/** Step the settlement one game minute. Runs first every tick. */
registerSystem({
  name: 'settlement',
  onTick: (ctx: WorkerContext): void => {
    ctx.settlement.tick();
  },
});

/** Advance the climate one game day when the day changes. */
registerSystem({
  name: 'climate',
  onDay: (ctx: WorkerContext): void => {
    ctx.climate.advanceDay();
  },
});

/** Advance the ecology one game day when the day changes, reading the climate
 *  that was just advanced. */
registerSystem({
  name: 'ecology',
  onDay: (ctx: WorkerContext): void => {
    ctx.ecology.advanceDay(ctx.climate.snapshot());
  },
});

/** Run the council once per game month and dispatch each of its decisions to
 *  the registered decision appliers. */
registerSystem({
  name: 'council',
  onMonth: (ctx: WorkerContext): void => {
    runCouncil(ctx.tick, ctx);
  },
});

/** Built-in council decision applier: applies 'project' decisions to the
 *  settlement. Integration steps add appliers for 'build'/'demolish'/'road'
 *  by registering their own WorkerSystem with onCouncilDecision; they never
 *  edit this file. */
registerSystem({
  name: 'council-projects',
  onCouncilDecision: (decision: CouncilDecision, ctx: WorkerContext): void => {
    if (decision.type === 'project' && decision.projectId) {
      ctx.settlement.applyProject(decision);
    }
  },
});

/**
 * Headless simulation worker boundary. The same source runs in a Web Worker
 * (browser) and under Node (tests, `npm run sim`, `npm run balance`). No DOM.
 */
export function init(seed?: number, config?: unknown): { ticksPerYear: number } {
  if (seed !== undefined) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      throw new TypeError(
        `init: seed must be a finite non-negative integer, got ${seed}`,
      );
    }
  }
  if (config !== undefined && (config === null || typeof config !== 'object')) {
    throw new TypeError(`init: config must be an object, got ${config}`);
  }
  // `settlers`: founding settler count (default: the tuned founders). 0 runs
  // a world with no settlers (BRIEF M1 ecology acceptance).
  const settlers = (config as { settlers?: unknown } | undefined)?.settlers;
  if (
    settlers !== undefined &&
    (typeof settlers !== 'number' ||
      !Number.isFinite(settlers) ||
      settlers < 0 ||
      Math.floor(settlers) !== settlers)
  ) {
    throw new TypeError(
      `init: config.settlers must be a finite non-negative integer, got ${typeof settlers === 'number' ? String(settlers) : `<${typeof settlers}>`}`,
    );
  }
  const resolvedSeed = seed ?? 1;
  // Generate the world before the settlement so movement can read terrain.
  currentWorld = generateWorld(resolvedSeed);
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  settlement = new Settlement(resolvedSeed, currentWorld!, { settlers });
  climate = new Climate(resolvedSeed);
  ecology = new Ecology(resolvedSeed, currentWorld);
  worldSeed = resolvedSeed;
  council = new Council(resolvedSeed);
  lastCouncilMonth = null;
  // A new world starts with a clean disaster log: old events must not leak
  // into the new world's chronicle.
  disasterEventLog = [];
  // Let every registered system observe the fresh world.
  const initCtx = makeContext(0, false, false);
  for (const system of systems) {
    system.onInit?.(initCtx);
  }
  climate.advanceDay();
  // Initialise day 0 before the first tick so climate/ecology report the
  // starting day's weather and ecology state.
  climate.advanceDay();
  ecology.advanceDay(climate.snapshot());
  // Last game day for which climate/ecology have been advanced.
  lastDay = 0;
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  if (!settlement) {
    throw new Error('tick: settlement not initialized; call init() first');
  }
  // 1. onTick systems: the settlement ticks the world first, then any
  //    registered onTick systems observe the new state.
  const preTick = settlement.getTickCount();
  for (const system of systems) {
    system.onTick?.(makeContext(preTick, false, false));
  }
  const tickCount = settlement.getTickCount();
  // 2. Day / month boundaries.
  const day = Math.floor(tickCount / TICKS_PER_DAY);
  const month = Math.floor(tickCount / (TICKS_PER_DAY * DAYS_PER_MONTH));
  const year = Math.floor(tickCount / TICKS_PER_YEAR);
  const dayChanged = day !== lastDay;
  let monthChanged = false;
  if (
    !lastCouncilMonth ||
    year !== lastCouncilMonth.year ||
    month % DAYS_PER_MONTH !== lastCouncilMonth.month
  ) {
    monthChanged = true;
    lastCouncilMonth = { year, month: month % DAYS_PER_MONTH };
  }
  if (dayChanged) {
    lastDay = day;
  }
  const ctx = makeContext(tickCount, dayChanged, monthChanged);
  // 3. onDay systems (climate, ecology), then onMonth (council).
  if (dayChanged) {
    for (const system of systems) {
      system.onDay?.(ctx);
    }
  }
  if (monthChanged) {
    for (const system of systems) {
      system.onMonth?.(ctx);
    }
  }
  return tickCount;
}
function runCouncil(tickCount: number, ctx: WorkerContext): void {
  if (!settlement || !council || !currentWorld) {
    return;
  }
  // The council's only information source is the town board's knowledge of
  // the settlement's current state.
  const knowledge = settlement.getBoardKnowledge();
  const forecasts = council.assess(knowledge);
  const problems = council.prioritise(forecasts, knowledge);
  // Build the site-scoring context from the world and the settlement's
  // council-placed buildings and roads. Candidates are buildable tiles that
  // are not already occupied by a building.
  const occupied = new Set<string>();
  for (const b of settlement.getBuildings()) {
    occupied.add(`${b.x},${b.y}`);
  }
  const homes: Array<{ x: number; y: number }> = [];
  const storage: Array<{ x: number; y: number }> = [];
  const buildings: Array<{ x: number; y: number }> = [];
  for (const b of settlement.getBuildings()) {
    buildings.push({ x: b.x, y: b.y });
    const category = buildingType(b.typeId).category;
    if (category === 'housing') homes.push({ x: b.x, y: b.y });
    else if (category === 'storage') storage.push({ x: b.x, y: b.y });
  }
  const candidates: Tile[] = [];
  for (const tile of currentWorld.tiles) {
    if (
      tile.terrain === 'water' ||
      tile.river ||
      tile.lake ||
      occupied.has(`${tile.x},${tile.y}`)
    ) {
      continue;
    }
    candidates.push(tile);
  }

  const siteContext: SiteContext = {
    homes,
    storage,
    resources: [],
    roads: settlement.getRoadTiles(),
    buildings,
    purpose: 'workshop',
    candidates,
  };

  const decisions = council.act(tickCount, knowledge, problems, siteContext);
  // Dispatch each decision to every registered decision applier. Each applier
  // decides which decision types it handles; the built-in 'council-projects'
  // applier handles 'project', integration steps add 'build'/'demolish'/'road'.
  for (const decision of decisions) {
    for (const system of systems) {
      system.onCouncilDecision?.(decision, ctx);
    }
  }
}

/** Every council decision, with reasons — the explainable chronicle. */
export function chronicle(): ReadonlyArray<ChronicleEntry> {
  if (!council) {
    return [];
  }
  return council.chronicle();
}
/** Every villager ever born in this world, with family links, age, and cause of death. */
export function villagers(): ReadonlyArray<VillagerRecord> {
  if (!settlement) {
    return [];
  }
  return (getState().genealogy as unknown as VillagerRecord[]);
}

/** One villager's full record: name, sex, age, parents, spouse, children, death. */
export function villager(id: number): VillagerRecord | undefined {
  return villagers().find((v) => v.id === id);
}

/** The world tile `(x, y)` of a villager, or null when the villager has no
 *  known position (not yet initialised, dead, or off-map). Used by the
 *  Observer UI to follow the camera on a selected villager. */
export function villagerPosition(id: number): { x: number; y: number } | null {
  const v = renderState().villagers.find((villager) => villager.id === id);
  return v ? { x: v.x, y: v.y } : null;
}

/** Find the villager at world tile `(x, y)`, if any, using the worker's
 *  current villager positions. Used for click-to-inspect hit tests.
 */
export function hitVillager(x: number, y: number): number | undefined {
  return renderState().villagers.find((v) => v.x === x && v.y === y)?.id;
}

/** The tile at world coordinates, or undefined when out of bounds. */
export function tile(x: number, y: number): Tile | undefined {
  if (!currentWorld) {
    return undefined;
  }
  return currentWorld.getTile(x, y);
}

/** Current ecology state: per-tile tree stage, animal populations, fish stock. */
export function ecologyState(): EcologyState {
  if (!ecology) {
    throw new Error('ecologyState: ecology not initialized; call init() first');
  }
  return ecology.getState();
}
/** Species names for the ecology's per-species animal populations
 *  ([rabbit, deer, boar, wolf]). */
const ANIMAL_SPECIES: readonly string[] = ['rabbit', 'deer', 'boar', 'wolf'];
/** Species-level animal populations from the ecology. Animals are tracked as
 *  aggregate counts per species (no per-animal positions), so `id` is the
 *  species index. Used for click-to-inspect of animals. */
export function animals(): ReadonlyArray<{
  readonly id: number;
  readonly species: string;
  readonly count: number;
}> {
  const pop = ecologyState().animalPop;
  return pop.map((count, id) => ({
    id,
    species: ANIMAL_SPECIES[id] ?? `species-${id}`,
    count,
  }));
}

/** One species' animal population, or undefined when the id is out of range. */
export function animal(id: number): {
  readonly id: number;
  readonly species: string;
  readonly count: number;
} | undefined {
  return animals().find((a) => a.id === id);
}

/** Council-placed construction sites and completed buildings, with a stable
 *  array index as id. Used for click-to-inspect of buildings. */
export function buildings(): ReadonlyArray<{
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly typeId: string;
}> {
  return (settlement?.getBuildings() ?? []).map((b, id) => ({
    id,
    x: b.x,
    y: b.y,
    typeId: b.typeId,
  }));
}

/** One building by array index, or undefined when out of range. */
export function building(id: number): {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly typeId: string;
} | undefined {
  return buildings().find((b) => b.id === id);
}

/** The building at world tile `(x, y)`, or undefined when there is none.
 *  Used for click-to-inspect hit tests. */
export function buildingAt(x: number, y: number): {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly typeId: string;
} | undefined {
  return buildings().find((b) => b.x === x && b.y === y);
}

/** The tree at world tile `(x, y)`, or undefined when there is no tree there.
 *  Used for click-to-inspect of trees. */
export function treeAt(x: number, y: number): {
  readonly x: number;
  readonly y: number;
  readonly stage: number;
  readonly stageName: string;
} | undefined {
  const e = ecologyState();
  const w = currentWorld;
  if (!w) {
    return undefined;
  }
  if (x < 0 || x >= w.width || y < 0 || y >= w.height) {
    return undefined;
  }
  const stage = e.treeStage[y * w.width + x];
  if (stage === TREE_NONE) {
    return undefined;
  }
  return {
    x,
    y,
    stage,
    stageName: TREE_STAGE_NAMES[stage] ?? `stage-${stage}`,
  };
}


/** Tree stage names, indexed by tree stage (0..5). */
const TREE_STAGE_NAMES: readonly string[] = [
  'seedling',
  'sapling',
  'young',
  'mature',
  'old',
  'ancient',
];

/** No tree present at a tile (ecology treeStage sentinel). */
const TREE_NONE = -1;


/** Current day's weather and climate snapshot. */
export function climateSnapshot(): ClimateSnapshot {
  if (!climate) {
    throw new Error('climateSnapshot: climate not initialized; call init() first');
  }
  return climate.snapshot();
}

/** Trigger a debug disaster (god power, observer debug menu only). Mutates sim
 *  state and records the event so it appears in the observer chronicle. */
export function triggerDisaster(type: DisasterType): DisasterEvent {
  if (!settlement) {
    throw new Error('triggerDisaster: settlement not initialized; call init() first');
  }
  const state = getState();
  const tick = state.tickCount;
  let foodLost = 0;
  let populationLost = 0;
  let description: string;
  if (type === 'fire') {
    // A fire destroys a quarter of the town's food stock.
    foodLost = Math.floor(state.food * 0.25);
    settlement.setState({ ...state, food: Math.max(0, state.food - foodLost) });
    description = `Fire: ${foodLost} kg of stock destroyed`;
  } else {
    description = `Disaster: ${type} triggered`;
  }
  const event: DisasterEvent = {
    type,
    tick,
    description,
    foodLost,
    populationLost,
  };
  disasterEventLog.push(event);
  return event;
}

/** Disaster events triggered from the observer debug menu, newest last. */
export function disasterEvents(): ReadonlyArray<DisasterEvent> {
  return disasterEventLog;
}

export function state(): { tickCount: number } {
  if (!settlement) {
    throw new Error('state: settlement not initialized; call init() first');
  }
  return { tickCount: settlement.getTickCount() };
}

/** Completed yearly records (population, births, deaths, food). */
export function yearlyRecords(): SettlementRecord[] {
  if (!settlement) {
    throw new Error('yearlyRecords: settlement not initialized; call init() first');
  }
  return settlement.snapshot().records;
}
/**
 * Deaths this year, by cause — one entry for every DeathCause
 *  (starvation, cold, thirst, health, oldAge, infant, fire, disease, famine,
 *  storm, flood, wolf, blight, livestock, accident, other). Read-only observer
 *  data; resets at each year boundary.
 */
export function getDeathsByCause(): Readonly<Record<DeathCause, number>> {
  if (!settlement) {
    throw new Error(
      'getDeathsByCause: settlement not initialized; call init() first',
    );
  }
  return settlement.getDeathsByCause();
}

/** Completed yearly ecology records (trees, animals, fish). */
export function ecologyYearlyRecords(): EcologyYearlyRecord[] {
  if (!ecology) {
    throw new Error('ecologyYearlyRecords: ecology not initialized; call init() first');
  }
  return ecology.yearlyRecords();
}

/** The procedurally generated world for the current seed. */
export function world(): World {
  if (!currentWorld) {
    throw new Error('world: world not initialized; call init() first');
  }
  return currentWorld;
}

/** Full serialisable state: everything that affects future ticks from this point. */
export function getState(): WorldState & { world: { seed: number; width: number; height: number; tileCount: number }; ecology: unknown } {
  if (!settlement) {
    throw new Error('getState: settlement not initialized; call init() first');
  }
  if (!currentWorld) {
    throw new Error('getState: world not initialized; call init() first');
  }
  if (!ecology) {
    throw new Error('getState: ecology not initialized; call init() first');
  }
  return {
    ...settlement.getState(),
    world: {
      seed: currentWorld.seed,
      width: currentWorld.width,
      height: currentWorld.height,
      tileCount: currentWorld.tiles.length,
    },
    ecology: ecology.getState(),
  };
}
  /** Renderable snapshot of the live sim. The renderer draws its own
   *  (deterministic, same-seed) world for the tiles; this supplies the moving
   *  entities — villagers and buildings — that the renderer draws each tick.
   */
  export interface SimRenderState {
    tickCount: number;
    season: number;
    year: number;
    month: number;
    dayOfMonth: number;
    timeOfDay: number;
    population: number;
    food: number;
    villagers: Array<{
      id: number;
      name: string;
      sex: string;
      ageYears: number;
      dead: boolean;
      x: number;
      y: number;
      action: string;
      direction: number;
    }>;
    buildings: Array<{ x: number; y: number; typeId: string; stage: string }>;
    /** Species-level animal herds from the ecology (aggregate counts; no
     *  per-animal positions). `id` is the species index. */
    animals: ReadonlyArray<{ id: number; species: string; count: number }>;
  }

  /** Current renderable snapshot of the live simulation, for the renderer to
   *  draw each tick. Pure read: mutates nothing. Returns empty collections
   *  until init() has been called. */
  export function renderState(): SimRenderState {
    if (!settlement) {
      return { tickCount: 0, season: 0, year: 0, month: 0, dayOfMonth: 0, timeOfDay: 0, population: 0, food: 0, villagers: [], buildings: [], animals: [] };
    }
    const state = settlement.getState();
    const villagers = settlement.getVillagers();
    const positions = new Map(settlement.getVillagerPositions().map((p) => [p.entity, p] as const));
    const vList = villagers.map((v) => {
      const pos = positions.get(v.entity);
      return {
        id: v.entity,
        name: v.name,
        sex: v.sex,
        ageYears: v.ageYears,
        dead: v.dead,
        x: pos?.x ?? 0,
        y: pos?.y ?? 0,
        action: v.currentPlan.length > 0 ? v.currentPlan[0] : 'idle',
        direction: 0,
      };
    });
    const buildings = settlement.getBuildings().map((b) => ({
      x: b.x,
      y: b.y,
      typeId: b.typeId,
      stage: 'active',
    }));
    const herds = ecology ? animals() : [];

    return {
      tickCount: state.tickCount,
      season: state.season,
      year: state.year,
      month: state.month,
      dayOfMonth: state.dayOfMonth,
      timeOfDay: state.timeOfDay,
      population: state.population,
      food: state.food,
      villagers: vList,
      buildings,
      animals: herds,
    };
  }

  /** Attach the renderer↔worker message bridge when this module runs inside a
   *  dedicated Web Worker. No-op in Node (tests, `npm run sim`), so the same
   *  source stays usable headless.
   *
   *  Every request carries an optional `id` that is echoed on its reply, so the
   *  renderer can match requests to responses. Replies:
   *    kind              request              reply fields
   *    'init'            { seed? }            'initResult' { ticksPerYear, seed, state }
   *    'tick'            {}                   'tickResult' { tickCount, state }
   *    'renderState'     {}                   'renderStateResult' { state }
   *    'getVillagers'    {}                   'villagersResult' { villagers }
   *    'getChronicle'    {}                   'chronicleResult' { chronicle }
   *    'getDisasterEvents' {}                 'disasterEventsResult' { events }
   *    'getYearlyRecords' {}                  'yearlyRecordsResult' { records }
   *    'getEcologyState' {}                   'ecologyStateResult' { state }
   *    'getClimateSnapshot' {}                'climateSnapshotResult' { snapshot }
   *    'triggerDisaster' { type }             'disasterResult' { event }
   *    'save'            {}                   'saveResult' { bytes }
   *    'load'            { bytes }            'loadResult' {}
   */
  function attachWorkerBridge(): void {
    const self = globalThis as unknown as {
      postMessage(message: unknown): void;
      addEventListener(type: string, listener: (event: MessageEvent) => void): void;
    };
    if (typeof self.postMessage !== 'function' || typeof self.addEventListener !== 'function') return;
    self.addEventListener('message', async (e: MessageEvent): Promise<void> => {
      const { kind, seed, type, id, bytes } = e.data ?? {};
      const reply = (payload: Record<string, unknown>): void => {
        self.postMessage({ ...payload, id });
      };
      try {
        switch (kind) {
          case 'init': {
            const { ticksPerYear } = init(seed as number | undefined);
            reply({ type: 'initResult', ticksPerYear, seed, state: renderState() });
            break;
          }
          case 'tick': {
            const tickCount = tick();
            reply({ type: 'tickResult', tickCount, state: renderState() });
            break;
          }
          case 'renderState':
            reply({ type: 'renderStateResult', state: renderState() });
            break;
          case 'getVillagers':
            reply({ type: 'villagersResult', villagers: villagers() });
            break;
          case 'getChronicle':
            reply({ type: 'chronicleResult', chronicle: chronicle() });
            break;
          case 'getDisasterEvents':
            reply({ type: 'disasterEventsResult', events: disasterEvents() });
            break;
          case 'getYearlyRecords':
            reply({ type: 'yearlyRecordsResult', records: yearlyRecords() });
            break;
          case 'getEcologyState':
            reply({ type: 'ecologyStateResult', state: ecologyState() });
            break;
          case 'getClimateSnapshot':
            reply({ type: 'climateSnapshotResult', snapshot: climateSnapshot() });
            break;
          case 'triggerDisaster': {
            const event = triggerDisaster(type as DisasterType);
            reply({ type: 'disasterResult', event });
            break;
          }
          case 'getDeathsByCause':
            reply({
              type: 'getDeathsByCauseResult',
              deathsByCause: getDeathsByCause(),
            });
            break;
          case 'save': {
            const bytes = await save();
            reply({ type: 'saveResult', bytes });
            break;
          }
          case 'load': {
            await load(bytes as unknown as Uint8Array | ArrayBuffer);
            reply({ type: 'loadResult' });
            break;
          }
          default:
            reply({ type: 'error', message: `worker: unknown message kind ${kind}` });
        }
      } catch (err) {
        self.postMessage({
          type: 'error',
          id,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  attachWorkerBridge();


/**
 * Increment whenever the serialised save format changes. Older saves are rejected
 * by load() so a future migration path can be added without silently corrupting
 * a world.
 */
export const SAVE_SCHEMA_VERSION = 3;

/** Read a ReadableStream<Uint8Array> to a byte array. */
async function streamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** JSON serialiser that preserves `Map` values (e.g. pasture animals) as
 *  arrays of pairs so they round-trip through `JSON.stringify` losslessly.
 */
export function jsonSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, value) => {
    if (value instanceof Map) {
      return [...value.entries()];
    }
    return value;
  });
}

/** Serialise the complete world state to versioned, gzipped JSON. */
export async function save(): Promise<Uint8Array> {
  if (!settlement) {
    throw new Error('save: settlement not initialized; call init() first');
  }
  if (!climate || !ecology) {
    throw new Error('save: climate or ecology not initialized');
  }
  const payload = {
    version: SAVE_SCHEMA_VERSION,
    state: settlement.getState(),
    climate: climate.getState(),
    ecology: ecology.getState(),
    worldSeed: worldSeed,
  };
  const body = new Response(jsonSerialize(payload)).body as ReadableStream<Uint8Array>;
  const compressed = body.pipeThrough(new CompressionStream('gzip'));
  return streamToBytes(compressed);
}

/**
 * Load a gzipped, versioned save produced by save(). Validates the schema version
 * and restores the complete world state; throws on a corrupted or unsupported file.
 */
export async function load(bytes: Uint8Array | ArrayBuffer): Promise<void> {
  if (!settlement) {
    throw new Error('load: settlement not initialized; call init() first');
  }
  if (!climate || !ecology) {
    throw new Error('load: climate or ecology not initialized');
  }
  let decompressed: Uint8Array;
  try {
    const body = new Response(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).body as ReadableStream<Uint8Array>;
    const raw = body.pipeThrough(new DecompressionStream('gzip'));
    decompressed = await streamToBytes(raw);
  } catch (err) {
    throw new Error(
      `load: corrupted save payload (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
  let file: { version: number; state: unknown; climate?: unknown; ecology?: unknown; worldSeed?: number };
  try {
    file = JSON.parse(new TextDecoder().decode(decompressed));
  } catch (err) {
    throw new Error(
      `load: save payload is not valid JSON (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
  if (!file || typeof file !== 'object' || !('version' in file)) {
    throw new Error('load: save payload is missing a schema version');
  }
  if (file.version !== SAVE_SCHEMA_VERSION) {
    throw new Error(
      `load: unsupported save schema version ${file.version}; expected ${SAVE_SCHEMA_VERSION}`,
    );
  }
  // Snapshot everything that load() mutates before applying anything so a
  // rejected restoration (settlement, climate, ecology, or the seed/world)
  // leaves the world exactly as it was.
  const settlementSnapshot = settlement.getState();
  const climateSnapshot = climate.getState();
  const ecologySnapshot = ecology.getState();
  const seedSnapshot = worldSeed;
  const worldSnapshot = currentWorld;
  try {
    settlement.setState(file.state as WorldState);
    climate.setState(file.climate as { dayOfYear: number; year: number; temperature: number; dayLengthFraction: number; daylightTicks: number; precipitation: number; snowCover: number; growingDegreeDays: number; lastFrost: number | null; firstFrost: number | null; rng: [number, number, number, number] });
    ecology.setState(file.ecology as EcologyState);

    // Restore the world seed (default to the current one for saves written
    // before the world was added) and regenerate the deterministic world from
    // it. generateWorld rejects invalid seeds, so a corrupted save fails here
    // and is rolled back like any other subsystem instead of leaving
    // worldSeed and currentWorld out of sync.
    if (typeof file.worldSeed === 'number' && Number.isFinite(file.worldSeed)) {
      worldSeed = file.worldSeed;
      currentWorld = generateWorld(worldSeed);
    }

    // Re-sync lastDay to the restored clock day so climate/ecology continue
    // from the right day on the next tick.
    lastDay = Math.floor(settlement.getTickCount() / TICKS_PER_DAY);
    // Re-sync the council's month clock to the restored month so it keeps its
    // once-per-month schedule: a save taken in month M already had its council
    // run for month M, so the next council run must wait for month M + 1. A
    // save taken at tick 0 (before the first tick) leaves it null so the
    // council runs for month 0 on the next tick, matching init().
    if (settlement.getTickCount() > 0) {
      const restoredMonth = Math.floor(
        settlement.getTickCount() / (TICKS_PER_DAY * DAYS_PER_MONTH),
      );
      const restoredYear = Math.floor(settlement.getTickCount() / TICKS_PER_YEAR);
      lastCouncilMonth = {
        year: restoredYear,
        month: restoredMonth % DAYS_PER_MONTH,
      };
    } else {
      lastCouncilMonth = null;
    }
    // A restored world starts with a clean disaster log: old debug-triggered
    // events must not leak into the restored world's chronicle.
    disasterEventLog = [];
  } catch (err) {
    // Roll back every subsystem to the pre-load snapshot. Snapshots come from
    // getState(), so they are valid and will not throw when reapplied.
    settlement.setState(settlementSnapshot);
    climate.setState(climateSnapshot);
    ecology.setState(ecologySnapshot);
    worldSeed = seedSnapshot;
    currentWorld = worldSnapshot;
    throw err;
  }
}
