import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import type { CouncilDecision } from '../sim/council.js';
import { foundValley, tickValley, type Valley } from '../sim/valley.js';
import { ww } from './state.js';

// ============================================================================
// Worker registry — what watches the simulation plugs in here.
//
// The simulation itself is sim/valley.ts, the same for every host: what
// changes town life belongs there or in a town system (sim/town-registry.ts),
// or a seed plays differently in the browser and in `npm run balance`.
//
// Modules register a WorkerSystem with registerSystem(); none of them edit
// this file. Hooks run in registration order once the tick is complete:
// onTick every tick, onCouncilDecision for each council decision, onDay when
// the game day turns and onMonth when the month does. onInit runs once at
// init().
// ============================================================================

/** The worker's world as handed to every hook. The valley's parts are the live
 *  instances; read them on each call so a re-init() always sees the current
 *  world. */
export interface WorkerContext extends Valley {
  readonly tick: number;
  /** Game day index (0-based) for the current tick. */
  readonly day: number;
}

/** Something that watches the simulation: statistics, logs, overlays. Implement
 *  the hooks you need and register with {@link registerSystem}. */
export interface WorkerSystem {
  readonly name: string;
  onInit?(ctx: WorkerContext): void;
  /** `ctx.tick` is the game minute just lived, so the first is 0. */
  onTick?(ctx: WorkerContext): void;
  onDay?(ctx: WorkerContext): void;
  /** On a new world's first tick, then as each month turns. */
  onMonth?(ctx: WorkerContext): void;
  /** Called once per council decision, on the tick the decision was made. */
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

/** Register a system that watches the simulation. Modules add themselves here;
 *  adding a new piece never requires editing this file. */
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

function makeContext(tick: number): WorkerContext {
  const { settlement, climate, ecology, council, currentWorld: world } = ww;
  if (!settlement || !climate || !ecology || !council || !world) {
    throw new Error('worker: not initialized; call init() first');
  }
  return { tick, day: Math.floor(tick / TICKS_PER_DAY), settlement, climate, ecology, council, world };
}

/**
 * Headless simulation worker boundary. The same source runs in a Web Worker
 * (browser) and under Node (tests, `npm run sim`). No DOM.
 */
export function init(seed?: number, config?: unknown): { ticksPerYear: number } {
  if (seed !== undefined) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      throw new TypeError(`init: seed must be a finite non-negative integer, got ${seed}`);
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
    (typeof settlers !== 'number' || !Number.isFinite(settlers) || settlers < 0 || Math.floor(settlers) !== settlers)
  ) {
    throw new TypeError(
      `init: config.settlers must be a finite non-negative integer, got ${typeof settlers === 'number' ? String(settlers) : `<${typeof settlers}>`}`,
    );
  }
  const resolvedSeed = seed ?? 1;
  const { world, climate, ecology, settlement, council } = foundValley(resolvedSeed, { settlers });
  ww.currentWorld = world;
  ww.climate = climate;
  ww.ecology = ecology;
  ww.settlement = settlement;
  ww.council = council;
  ww.worldSeed = resolvedSeed;
  // A new world starts with a clean disaster log: old events must not leak
  // into the new world's chronicle.
  ww.disasterEventLog = [];
  ww.herd = null;
  // Let every registered system observe the fresh world, day 0's weather
  // and ecology included (the statistics' tick-0 sample reads them).
  const initCtx = makeContext(0);
  for (const system of systems) {
    system.onInit?.(initCtx);
  }
  return { ticksPerYear: TICKS_PER_YEAR };
}

export function tick(): number {
  if (!ww.settlement) {
    throw new Error('tick: settlement not initialized; call init() first');
  }
  // One context for the tick and all its watchers, not one each: this runs
  // every game minute.
  const lived = makeContext(ww.settlement.getTickCount());
  const orders = tickValley(lived);
  for (const system of tickers) system.onTick!(lived);
  const tickCount = lived.settlement.getTickCount();
  const dayTurned = tickCount % TICKS_PER_DAY === 0;
  const monthTurned = tickCount === 1 || tickCount % (TICKS_PER_DAY * DAYS_PER_MONTH) === 0;
  // Most ticks turn neither: no context is built for hooks that will not run.
  if (!dayTurned && !monthTurned && orders.length === 0) return tickCount;
  const ctx = makeContext(tickCount);
  for (const { decision } of orders) {
    for (const system of systems) system.onCouncilDecision?.(decision, ctx);
  }
  if (dayTurned) for (const system of systems) system.onDay?.(ctx);
  if (monthTurned) for (const system of systems) system.onMonth?.(ctx);
  return tickCount;
}
