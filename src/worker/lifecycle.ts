import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import { Settlement } from '../sim/settlement.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import type { Climate } from '../sim/climate.js';
import type { Ecology } from '../sim/ecology.js';
import { foundLand } from '../sim/land.js';
import { Council, type CouncilDecision } from '../sim/council.js';
import { holdCouncil, isCouncilTick } from '../sim/council-meeting.js';
import { ww } from './state.js';
import { TOWN_GROUND } from './town-ground.js';

// ============================================================================
// Worker registry — simulation systems plug in here.
//
// Integration steps register a WorkerSystem with registerSystem(); none of
// them edit this file. Hooks run in registration order: onInit once at
// init(), onTick every tick, onDay when the game day changes, onCouncilTick
// when the council may meet, onMonth when the game month changes, and
// onCouncilDecision for each council decision.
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
  /** Once on each tick of the council's schedule (council-meeting.ts
   *  isCouncilTick), in turn with the onDay hooks. */
  onCouncilTick?(ctx: WorkerContext): void;
  onMonth?(ctx: WorkerContext): void;
  /** Called once per council decision, on the tick the decision was made.
   *  Each applier decides which `decision.type` it handles. */
  onCouncilDecision?(decision: CouncilDecision, ctx: WorkerContext): void;
  /** What this system remembers that belongs in a save file: plain data,
   *  sharing nothing with the system. Keyed by `name` in the save. */
  onSave?(): unknown;
  /** The world was replaced by a load (or put back after a rejected one):
   *  take up what onSave returned, or start afresh from the live world when
   *  the save has none (undefined). Throws on malformed data. */
  onLoad?(saved: unknown): void;
}

/** Registered worker systems, in registration order. Append-only. */
const systems: WorkerSystem[] = [];
/** Those of them that run every game minute: most only watch days or decisions. */
const tickers: WorkerSystem[] = [];

/** Register a worker system that plugs into the simulation tick. Modules add
 *  themselves here; adding a new piece never requires editing this file. */
export function registerSystem(system: WorkerSystem): void {
  systems.push(system);
  if (system.onTick) tickers.push(system);
}

/** What every system with a memory of its own puts in a save, by system name. */
export function saveSystems(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const system of systems) if (system.onSave) out[system.name] = system.onSave();
  return out;
}

/** Hand each system its part of saveSystems(); `saved` may lack any of them. */
export function loadSystems(saved: Readonly<Record<string, unknown>>): void {
  for (const system of systems) system.onLoad?.(saved[system.name]);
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

/** Animals walk through the day as it passes, a step every few game minutes,
 *  rather than all their steps at once when the day changes. */
registerSystem({
  name: 'animal-movement',
  onTick: (ctx: WorkerContext): void => {
    ctx.ecology.moveAnimals(ctx.tick % TICKS_PER_DAY);
  },
});

/** Hold the council's meetings (council-meeting.ts) and dispatch each of its
 *  decisions to the registered decision appliers. */
registerSystem({ name: 'council', onCouncilTick: runCouncil });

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

/** Runs after the ecology's day, so a seedling of the day never stands on
 *  taken ground in the next frame. */
registerSystem(TOWN_GROUND);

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
  // The land comes with day 0's weather and ecology, before the first tick;
  // the town fells the trees standing on it and fishes its water.
  const { climate, ecology } = foundLand(resolvedSeed, world);
  ww.settlement = new Settlement(resolvedSeed, world, { settlers, forest: ecology.trees, waters: ecology.fish, climate });
  ww.climate = climate;
  ww.ecology = ecology;
  ww.worldSeed = resolvedSeed;
  ww.council = new Council(resolvedSeed);
  ww.lastCouncilMonth = null;
  // A new world starts with a clean disaster log: old events must not leak
  // into the new world's chronicle.
  ww.disasterEventLog = [];
  ww.herd = null;
  // Last game day for which climate/ecology have been advanced.
  ww.lastDay = 0;
  // Let every registered system observe the fresh world, day 0's weather
  // and ecology included (the statistics' tick-0 sample reads them).
  const initCtx = makeContext(0, false, false);
  for (const system of systems) {
    system.onInit?.(initCtx);
  }
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  const settlement = ww.settlement;
  if (!settlement) {
    throw new Error('tick: settlement not initialized; call init() first');
  }
  // 1. onTick systems: the settlement ticks the world first, then any
  //    registered onTick systems observe the new state.
  //    One context for all of them: it was built once per registered system,
  //    hooks or not, every game minute.
  const tickCtx = makeContext(settlement.getTickCount(), false, false);
  for (const system of tickers) system.onTick!(tickCtx);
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
  const councilTick = isCouncilTick(tickCount);
  // Most ticks turn none: no context is built for hooks that will not run.
  if (!dayChanged && !monthChanged && !councilTick) return tickCount;
  const ctx = makeContext(tickCount, dayChanged, monthChanged);
  // 3. onDay systems (climate, ecology) and the council, then onMonth.
  for (const system of systems) {
    if (dayChanged) system.onDay?.(ctx);
    if (councilTick) system.onCouncilTick?.(ctx);
  }
  if (monthChanged) {
    for (const system of systems) {
      system.onMonth?.(ctx);
    }
  }
  return tickCount;
}

function runCouncil(ctx: WorkerContext): void {
  const decisions = holdCouncil(ctx.council, ctx.settlement, ctx.world);
  // Dispatch each decision to every registered decision applier. Each applier
  // decides which decision types it handles; the built-in 'council-projects'
  // applier handles 'project', integration steps add 'build'/'demolish'/'road'.
  for (const decision of decisions) {
    for (const system of systems) {
      system.onCouncilDecision?.(decision, ctx);
    }
  }
}
