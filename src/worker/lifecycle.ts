import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import { Settlement } from '../sim/settlement.js';
import { generateWorld, type World, type Tile } from '../sim/worldgen.js';
import { Climate } from '../sim/climate.js';
import { Ecology } from '../sim/ecology.js';
import { buildingType } from '../sim/building.js';
import { Council, type CouncilDecision, type SiteContext } from '../sim/council.js';
import { ww } from './state.js';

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
  if (!ww.settlement || !ww.climate || !ww.ecology || !ww.council || !ww.currentWorld) {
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
    settlement: ww.settlement!,
    climate: ww.climate!,
    ecology: ww.ecology!,
    council: ww.council!,
    world: ww.currentWorld!,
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
  const world = generateWorld(resolvedSeed);
  ww.currentWorld = world;
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  ww.settlement = new Settlement(resolvedSeed, world, { settlers });
  const climate = new Climate(resolvedSeed);
  const ecology = new Ecology(resolvedSeed, world);
  ww.climate = climate;
  ww.ecology = ecology;
  ww.worldSeed = resolvedSeed;
  ww.council = new Council(resolvedSeed);
  ww.lastCouncilMonth = null;
  // A new world starts with a clean disaster log: old events must not leak
  // into the new world's chronicle.
  ww.disasterEventLog = [];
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
  ww.lastDay = 0;
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  const settlement = ww.settlement;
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
  const dayChanged = day !== ww.lastDay;
  let monthChanged = false;
  const last = ww.lastCouncilMonth;
  if (!last || year !== last.year || month % DAYS_PER_MONTH !== last.month) {
    monthChanged = true;
    ww.lastCouncilMonth = { year, month: month % DAYS_PER_MONTH };
  }
  if (dayChanged) {
    ww.lastDay = day;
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
  const { settlement, council, currentWorld } = ww;
  if (!settlement || !council || !currentWorld) {
    return;
  }
  // The council's only information source is the town board's knowledge of
  // the settlement's current state.
  const knowledge = settlement.getBoardKnowledge();
  const forecasts = council.assess(knowledge);
  const problems = council.prioritise(forecasts, knowledge);
  const siteContext = buildSiteContext(settlement, currentWorld);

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

/** The council's site-scoring context: the world and the settlement's
 *  council-placed buildings and roads. Candidates are buildable tiles that are
 *  not already occupied by a building. Pure read; the monthly council and the
 *  site-scoring debug overlay both use it, so the overlay shows what the
 *  council actually weighs. */
export function buildSiteContext(settlement: Settlement, currentWorld: World): SiteContext {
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
  // Until the town has homes, the founders' camp is home: the first buildings
  // go up beside the settlers instead of at the map's (0,0) corner.
  if (homes.length === 0) homes.push({ ...settlement.getCamp() });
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

  return {
    homes,
    storage,
    resources: [],
    roads: settlement.getRoadTiles(),
    buildings,
    purpose: 'workshop',
    candidates,
  };
}
