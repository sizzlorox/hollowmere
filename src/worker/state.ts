import type { Settlement } from '../sim/settlement.js';
import type { World } from '../sim/worldgen.js';
import type { Climate } from '../sim/climate.js';
import type { Ecology } from '../sim/ecology.js';
import type { Council } from '../sim/council.js';
import type { DisasterType } from '../sim/disasters.js';
import type { HerdGrounds } from './render-livestock.js';

/** One debug-triggered disaster event, displayed in the observer chronicle. */
export interface DisasterEvent {
  readonly type: DisasterType;
  readonly tick: number;
  readonly description: string;
  /** Stock kg destroyed, when applicable. */
  readonly foodLost: number;
  /** Villagers lost, when applicable. */
  readonly populationLost: number;
  /** The world tile it struck, for click-to-jump; null while unconfirmed. */
  readonly x: number | null;
  readonly y: number | null;
}

/** The worker's live world. One shared mutable holder so the lifecycle,
 *  handlers, render-state and save modules all read the current instances;
 *  init() and load() replace its fields. */
export interface WorkerWorld {
  settlement: Settlement | null;
  climate: Climate | null;
  ecology: Ecology | null;
  currentWorld: World | null;
  worldSeed: number;
  /** Last game day for which climate/ecology have been advanced. -1 = not yet
   *  initialised; set to 0 during init() so day 0 exists before the first tick. */
  lastDay: number;
  council: Council | null;
  /** Last (year, month) the onMonth hooks ran for, so they run once per month. */
  lastCouncilMonth: { year: number; month: number } | null;
  /** Disaster events triggered from the observer debug menu, newest last. */
  disasterEventLog: DisasterEvent[];
  /** Where the herd was last drawn: `grounds` of `settlement`, chosen by the
   *  anchor tile (x, y). Null before the first herd. */
  herd: {
    readonly settlement: Settlement;
    readonly x: number;
    readonly y: number;
    readonly grounds: HerdGrounds | null;
  } | null;
}

export const ww: WorkerWorld = {
  settlement: null,
  climate: null,
  ecology: null,
  currentWorld: null,
  worldSeed: 1,
  lastDay: -1,
  council: null,
  lastCouncilMonth: null,
  disasterEventLog: [],
  herd: null,
};
