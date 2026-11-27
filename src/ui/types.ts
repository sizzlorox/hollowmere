/**
 * Observer UI shared types.
 *
 * The observer UI is watch-only: it reads simulation state through the worker
 * bindings and never mutates the sim directly (except the debug menu, which is
 * the one sanctioned god-power surface for testing). All of this layer is pure
 * TypeScript with no DOM, so it runs under Node in vitest and in the browser.
 */

import type { ChronicleEntry } from '../sim/council.js';
import type { EcologyState } from '../sim/ecology.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { SettlementRecord } from '../sim/settlement.js';
import type { Tile, World } from '../sim/worldgen.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DisasterEvent } from '../worker/index.js';

export interface SimBindings {
  init: (seed?: number) => { ticksPerYear: number };
  tick: () => number;
  getState: () => { tickCount: number; food: number; genealogy: unknown[] };
  world: () => World;
  villagers: () => ReadonlyArray<VillagerRecord>;
  villager: (id: number) => VillagerRecord | undefined;
  /** World tile of a villager, for follow-camera on selection. Null until the
   *  sim has a position for the villager (or the villager is dead/off-map). */
  villagerPosition: (id: number) => { x: number; y: number } | null;
  tile: (x: number, y: number) => Tile | undefined;
  ecologyState: () => EcologyState;
  climateSnapshot: () => ClimateSnapshot;
  chronicle: () => ReadonlyArray<ChronicleEntry>;
  disasterEvents: () => ReadonlyArray<DisasterEvent>;
  yearlyRecords: () => SettlementRecord[];
  triggerDisaster: (type: 'fire') => DisasterEvent;
  save: () => Promise<Uint8Array>;
  load: (bytes: Uint8Array | ArrayBuffer) => Promise<void>;
}

/** Watch-only inspector selection. */
export type SelectionKind = 'none' | 'villager' | 'tile';

export interface Selection {
  readonly kind: SelectionKind;
  /** Villager id when kind === 'villager'. */
  readonly id: number | null;
  /** Tile coords when kind === 'tile'. */
  readonly x: number | null;
  readonly y: number | null;
}

/** Villager detail exposed to the inspector panel. */
export interface VillagerDetail {
  readonly id: number;
  readonly name: string;
  readonly sex: 'male' | 'female';
  readonly ageYears: number;
  readonly ageDays: number;
  readonly dead: boolean;
  readonly causeOfDeath: string | null;
  readonly ageAtDeath: number | null;
  readonly bornTick: number;
  /** Family links (ids). */
  readonly mother: number | null;
  readonly father: number | null;
  readonly spouse: number | null;
  readonly children: number[];
  /** Resolved family records for the family tree view. */
  readonly familyTree: {
    readonly mother: VillagerRecord | null;
    readonly father: VillagerRecord | null;
    readonly spouse: VillagerRecord | null;
    readonly children: VillagerRecord[];
  };
  /** Life history (synthesised from the record; agent memories/relationships
   *  are not yet tracked in the aggregate sim and appear as pending). */
  readonly lifeHistory: { readonly tick: number; readonly event: string }[];
  /** Needs bars, current goal and plan come from the per-villager agent
   *  system (M2/M4) and are not yet tracked here. Shown as pending. */
  readonly needs: null;
  readonly currentGoal: string | null;
  readonly currentPlan: string | null;
}

/** Tile detail exposed to the inspector panel. */
export interface TileDetail {
  readonly x: number;
  readonly y: number;
  readonly elevation: number;
  readonly terrain: Tile['terrain'];
  readonly river: boolean;
  readonly lake: boolean;
  readonly fertility: number;
  readonly moisture: number;
  readonly forestDensity: number;
  readonly forestAge: number;
  readonly deposit: Tile['deposit'];
  readonly meadow: boolean;
  readonly wildFood: boolean;
}

/** Inspector result for the currently selected entity. */
export interface InspectorResult {
  readonly kind: SelectionKind;
  readonly villager: VillagerDetail | null;
  readonly tile: TileDetail | null;
}

/** Chronicle entry merged with debug disaster events for display. */
export interface ChronicleViewEntry {
  readonly tick: number;
  readonly year: number;
  readonly month: number;
  readonly decision: string;
  readonly type: 'project' | 'deferral' | 'disaster';
  readonly reasons: string[];
  readonly source: 'council' | 'disaster';
}

/** Speed multiplier. 0 = paused. */
export type Speed = 0 | 1 | 3 | 10 | 30 | 100;
export const SPEEDS: readonly Speed[] = [0, 1, 3, 10, 30, 100];

export const OVERLAY_IDS = [
  'fertility',
  'forestAge',
  'temperature',
  'disease',
  'pathHeatmap',
  'jobDemand',
  'buildingCondition',
  'councilSiteScoring',
] as const;
export type OverlayId = (typeof OVERLAY_IDS)[number];

export const DEFAULT_SEED = 42;
export const DAYS_PER_YEAR = 360;
export const TICKS_PER_YEAR = 518_400;
/** Maximum ticks the observer may advance in a single `step()` call. Bounds
 *  the work a (possibly hostile or buggy) caller can request so the UI thread
 *  cannot be locked in an unbounded tick loop by a large step count. */
export const MAX_STEP_TICKS = 100_000;
