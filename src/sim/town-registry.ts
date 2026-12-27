/**
 * The town's systems, and how to add one without editing settlement.ts.
 *
 * To add a piece of town life (a well, a trading post, a fisher's hut):
 *  1. write `src/sim/systems/<piece>.ts` and call `registerTownSystem` in it;
 *  2. add `import './<piece>.js';` to `src/sim/systems/index.ts`.
 * Every town founded from then on runs it. What it can hook into is
 * `SimSystem` (town-types.ts): the tick, the villagers' minds and needs, where
 * they walk, the job round, the town's books, what a building is seen doing,
 * the council's projects and board, the town's log and the save.
 *
 * `order` places the piece in the tick: `TICK_ORDER.mind + 10` runs just after
 * the mind. Import order never matters, so steps built side by side cannot
 * reorder each other; systems with the same `order` run by name.
 */
import type { SimSystem, TownOptions } from './town-types.js';
import type { Town } from './town.js';

/** When each built-in system runs within a tick, first to last. */
export const TICK_ORDER = {
  genealogyAgeing: 100,
  foodSpoilage: 200,
  food: 300,
  fireMap: 400,
  disastersDay: 500,
  yearFlush: 600,
  harvest: 700,
  economy: 800,
  tradeAndMigration: 900,
  needs: 1000,
  lifecycle: 1100,
  jobs: 1200,
  mind: 1300,
  movement: 1400,
  storage: 1500,
  haul: 1600,
  homeStocks: 1700,
  construction: 1800,
  civic: 1900,
  tavern: 2000,
  skills: 2100,
} as const;

/** Whose workplaces get their first worker before whose (Staffing.urgency). */
export const STAFF_FIRST = {
  logs: 100,
  wildFood: 200,
  workshops: 250,
  fields: 300,
  stone: 400,
} as const;

/** One piece of town life, as a module registers it. */
export interface TownSystemEntry {
  /** Unique; `Settlement.system(name)` finds the running system by it. */
  readonly name: string;
  /** Place in the tick, relative to TICK_ORDER. */
  readonly order: number;
  /** Make the system for one town, or null when this town has no use for it
   *  (say, no map). Called once per town, after the town is founded with
   *  `options`. */
  create(town: Town, options?: TownOptions): SimSystem | null;
}

const entries: TownSystemEntry[] = [];

/** Add a system to every town founded from now on. Called at module scope. */
export function registerTownSystem(entry: TownSystemEntry): void {
  if (entries.some((e) => e.name === entry.name)) throw new Error(`town system '${entry.name}' is already registered`);
  if (!Number.isFinite(entry.order)) throw new RangeError(`town system '${entry.name}' needs a finite order`);
  entries.push(entry);
}

/** Every registered system, in tick order. */
export function townSystems(): TownSystemEntry[] {
  return [...entries].sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1));
}
