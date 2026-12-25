/**
 * Observer UI shared types.
 *
 * The observer UI is watch-only: it reads simulation state through the worker
 * bindings and never mutates the sim directly (except the debug menu, which is
 * the one sanctioned god-power surface for testing). All of this layer is pure
 * TypeScript with no DOM, so it runs under Node in vitest and in the browser.
 *
 * This module is a registry. The inspector detail builders and the
 * statistics/chart providers are registered here at module scope (the
 * built-in inspector handlers live in inspector.ts), so new pieces are added
 * by registering into these registries without editing this file.
 */

import type { ChronicleEntry } from '../sim/council.js';
import type { EcologyState } from '../sim/ecology.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { SettlementRecord } from '../sim/settlement.js';
import type { Tile, World } from '../sim/worldgen.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DeathCause } from '../sim/needs.js';

/** Sim types consumers of SimBindings need alongside it. */
export type { ClimateSnapshot, EcologyState, World };
import type {
  BuildingAgentDetail,
  DisasterEvent,
  NeedBar,
  OverlayGrid,
  StatsHistory,
  StatsSample,
  TownEvent,
  VillagerAgentDetail,
} from '../worker/index.js';
import type { DisasterType } from '../sim/disasters.js';

export type { BuildingAgentDetail, NeedBar, OverlayGrid, StatsHistory, StatsSample, TownEvent, VillagerAgentDetail };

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
  /** Animals: every individual animal in the ecology, by ecology animal id. */
  animals: () => ReadonlyArray<AnimalRecord>;
  animal: (id: number) => AnimalRecord | undefined;
  /** Buildings: council-placed construction sites and completed buildings. */
  buildings: () => ReadonlyArray<BuildingRecord>;
  building: (id: number) => BuildingRecord | undefined;
  buildingAt: (x: number, y: number) => BuildingRecord | undefined;
  /** Trees: per-tile forest growth from the ecology. */
  treeAt: (x: number, y: number) => TreeRecord | undefined;
  tile: (x: number, y: number) => Tile | undefined;
  ecologyState: () => EcologyState;
  climateSnapshot: () => ClimateSnapshot;
  chronicle: () => ReadonlyArray<ChronicleEntry>;
  disasterEvents: () => ReadonlyArray<DisasterEvent>;
  yearlyRecords: () => SettlementRecord[];
  getDeathsByCause: () => Readonly<Record<DeathCause, number>>;
  triggerDisaster: (type: DisasterType) => DisasterEvent;
  save: () => Promise<Uint8Array>;
  load: (bytes: Uint8Array | ArrayBuffer) => Promise<void>;
  /** Set the worker clock's speed (0 pauses). Optional: headless bindings
   *  (tests, CLI) have no clock and are stepped by hand. */
  setSpeed?: (speed: Speed) => void;
  /** Seed of the world currently running. Optional; the seed field falls back
   *  to DEFAULT_SEED without it. */
  seed?: () => number;
  /** One villager's full agent state (needs, plan, memories, relationships…),
   *  by genealogy id. Worker-backed bindings answer from a cache filled on
   *  demand, so the first call for an id may return undefined. Optional:
   *  without it the inspector shows the genealogy record only. */
  villagerAgent?: (id: number) => VillagerAgentDetail | null | undefined;
  /** One building's live state, stock, workers and residents, by building id. */
  buildingDetail?: (id: number) => BuildingAgentDetail | null | undefined;
  /** Dated marriages and natural disasters (with their tile), oldest first. */
  townEvents?: () => ReadonlyArray<TownEvent>;
  /** Monthly town samples, council forecasts and deaths by year for the
   *  statistics charts; null until the worker has answered. */
  statsHistory?: () => StatsHistory | null;
  /** One debug overlay's per-tile grid. Worker-backed bindings answer from a
   *  cache filled on demand, so the first call for an id may return undefined. */
  overlayGrid?: (id: OverlayId) => OverlayGrid | null | undefined;
}

// ============================================================================
// Selection
// ============================================================================

/** A selection kind. Built-in: 'none', 'villager', 'tile', 'animal',
 *  'building', 'tree'.
 *
 *  This is deliberately an open string type rather than a closed union, so new
 *  inspectable kinds can register through the inspector registry below without
 *  editing this file. */
export type SelectionKind = string;

export const SELECTION_NONE: SelectionKind = 'none';
export const SELECTION_VILLAGER: SelectionKind = 'villager';
export const SELECTION_TILE: SelectionKind = 'tile';
export const SELECTION_ANIMAL: SelectionKind = 'animal';
export const SELECTION_BUILDING: SelectionKind = 'building';
export const SELECTION_TREE: SelectionKind = 'tree';

/** Watch-only inspector selection. */
export interface Selection {
  readonly kind: SelectionKind;
  /** Villager id when kind === 'villager'; entity id for other kinds. */
  readonly id: number | null;
  /** Tile coords when kind === 'tile'. */
  readonly x: number | null;
  readonly y: number | null;
}

// ============================================================================
// Detail types
// ============================================================================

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
  /** Life history: birth, marriage, children, death, from the genealogy and
   *  the town-event log. */
  readonly lifeHistory: { readonly tick: number; readonly event: string }[];
  /** Needs bars from the villager's agent (null until the agent detail has
   *  arrived, or for villagers the needs system does not tick). */
  readonly needs: readonly NeedBar[] | null;
  readonly currentGoal: string | null;
  /** Action ids of the current plan, in order. */
  readonly currentPlan: readonly string[];
  /** The full agent state (diet, memories, relationships, skills, traits,
   *  inventory, home/workplace); null until it has arrived. */
  readonly agent: VillagerAgentDetail | null;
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

/** Animal record returned by the sim bindings: one individual animal from the
 *  ecology (`id` = ecology animal id, `count` = 1), with its tile and
 *  behaviour state when the binding knows them. */
export interface AnimalRecord {
  readonly id: number;
  readonly species: string;
  readonly count: number;
  readonly x?: number;
  readonly y?: number;
  readonly state?: string;
  readonly sex?: 'female' | 'male';
  readonly ageDays?: number;
  /** 0 = sated, 1 = starving. */
  readonly hunger?: number;
  readonly homeX?: number;
  readonly homeY?: number;
}

/** Animal detail exposed to the inspector panel. Fields the binding does not
 *  know are null. */
export interface AnimalDetail {
  readonly id: number;
  readonly species: string;
  readonly count: number;
  readonly x: number | null;
  readonly y: number | null;
  readonly state: string | null;
  readonly sex: 'female' | 'male' | null;
  readonly ageDays: number | null;
  readonly hunger: number | null;
  readonly home: { readonly x: number; readonly y: number } | null;
}

/** Building record returned by the sim bindings. */
export interface BuildingRecord {
  readonly id: number;
  readonly typeId: string;
  readonly x: number;
  readonly y: number;
}

/** Building detail exposed to the inspector panel. `live` is the building's
 *  ECS state (state, condition, stock, workers, residents); null until it has
 *  arrived. */
export interface BuildingDetail {
  readonly id: number;
  readonly typeId: string;
  readonly x: number;
  readonly y: number;
  readonly live: BuildingAgentDetail | null;
}

/** Tree record returned by the sim bindings: one tree at a tile. */
export interface TreeRecord {
  readonly x: number;
  readonly y: number;
  readonly stage: number;
  readonly stageName: string;
}

/** The one tree species the ecology models (one forest layer, drawn as pine). */
export const TREE_SPECIES = 'pine';

/** Tree detail exposed to the inspector panel. */
export interface TreeDetail {
  readonly x: number;
  readonly y: number;
  readonly species: string;
  /** Forest age of the tile, 0 (new growth) .. 1 (ancient). */
  readonly age: number | null;
  readonly stage: number;
  readonly stageName: string;
}

// ============================================================================
// Inspector registry
// ============================================================================

/** Context passed to an inspector detail builder. */
export interface InspectorBuildContext {
  readonly sim: SimBindings;
  readonly selection: Selection;
}

/** A handler that builds the inspector detail for one selection kind.
 *
 *  Modules register one handler per kind they support (the built-ins live in
 *  inspector.ts). The handler is pure: it reads through `sim` and returns the
 *  typed detail, or null when the selected entity is not found / not
 *  applicable. */
export interface InspectorHandler<Detail = unknown> {
  readonly kind: SelectionKind;
  build(ctx: InspectorBuildContext): Detail | null;
}

/** The resolved inspector result for the currently selected entity. The
 *  `detail` carries the output of the handler registered for `kind`, so new
 *  selection kinds can be added without changing this shape. */
export interface InspectorResult {
  readonly kind: SelectionKind;
  readonly detail: unknown | null;
}

export interface InspectorRegistry {
  readonly handlers: ReadonlyArray<InspectorHandler>;
  registerHandler(handler: InspectorHandler): void;
  findHandler(kind: SelectionKind): InspectorHandler | undefined;
  buildDetail(ctx: InspectorBuildContext): InspectorResult;
}

/**
 * Module-level inspector registry. Modules add their handlers here at module
 * scope; adding a new inspectable kind never requires editing this file.
 */
const inspectorHandlers: InspectorHandler[] = [];

export const inspectorRegistry: InspectorRegistry = {
  handlers: inspectorHandlers,
  registerHandler(handler: InspectorHandler): void {
    if (
      handler === null ||
      handler === undefined ||
      typeof handler !== 'object' ||
      typeof handler.build !== 'function'
    ) {
      throw new Error(
        'types: cannot register a null, undefined, non-object, or build-less inspector handler',
      );
    }
    inspectorHandlers.push(handler);
  },
  findHandler(kind: SelectionKind): InspectorHandler | undefined {
    return this.handlers.find((h) => h.kind === kind);
  },
  buildDetail(ctx: InspectorBuildContext): InspectorResult {
    const handler = this.findHandler(ctx.selection.kind);
    if (!handler) {
      return { kind: ctx.selection.kind, detail: null };
    }
    return { kind: ctx.selection.kind, detail: handler.build(ctx) };
  },
};

// ============================================================================
// Statistics / charts registry
// ============================================================================

/** A statistics/chart provider contributes one chart to the statistics panel.
 *
 *  Modules register providers here at module scope; adding a new chart never
 *  requires editing this file. The `gather` function reads through `sim` and
 *  returns the chart's current data points in whatever shape the panel
 *  expects. */
export interface StatisticsProvider {
  readonly id: string;
  readonly label: string;
  gather(sim: SimBindings): unknown;
}

export interface StatisticsRegistry {
  readonly providers: ReadonlyArray<StatisticsProvider>;
  registerProvider(provider: StatisticsProvider): void;
  findProvider(id: string): StatisticsProvider | undefined;
}

/**
 * Module-level statistics registry. Modules add their providers here at
 * module scope; adding a new chart never requires editing this file.
 */
const statisticsProviders: StatisticsProvider[] = [];

export const statisticsRegistry: StatisticsRegistry = {
  providers: statisticsProviders,
  registerProvider(provider: StatisticsProvider): void {
    if (
      provider === null ||
      provider === undefined ||
      typeof provider !== 'object'
    ) {
      throw new Error(
        'types: cannot register a null, undefined, or non-object statistics provider',
      );
    }
    statisticsProviders.push(provider);
  },
  findProvider(id: string): StatisticsProvider | undefined {
    return this.providers.find((p) => p.id === id);
  },
};

// ============================================================================
// Chronicle, speed, overlays, constants
// ============================================================================

/** Chronicle categories (BRIEF: births, deaths, marriages, council
 *  decisions, disasters, records), the visits of traders, and the tents
 *  struck and pitched at the camp. */
export const CHRONICLE_CATEGORIES = [
  'births',
  'deaths',
  'marriages',
  'council',
  'camp',
  'trade',
  'disasters',
  'records',
] as const;
export type ChronicleCategory = (typeof CHRONICLE_CATEGORIES)[number];
/** A chronicle filter: one category, or every entry. */
export type ChronicleFilter = 'all' | ChronicleCategory;

/** One chronicle line. `subject` is what click-to-jump selects; `x`/`y` is
 *  where it moves the camera (null when the event has no place). */
export interface ChronicleViewEntry {
  readonly tick: number;
  readonly year: number;
  readonly month: number;
  readonly category: ChronicleCategory;
  readonly decision: string;
  readonly reasons: string[];
  /** Fold the reasons behind a "why" toggle (council deferrals: a month's
   *  list of postponed projects would otherwise fill the panel). */
  readonly foldReasons?: boolean;
  readonly subject: { readonly kind: SelectionKind; readonly id: number } | null;
  readonly x: number | null;
  readonly y: number | null;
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
