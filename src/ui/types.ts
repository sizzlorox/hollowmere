/**
 * Observer UI shared types.
 *
 * The observer UI is watch-only: it reads simulation state through the worker
 * bindings and never mutates the sim directly (except the debug menu, which is
 * the one sanctioned god-power surface for testing). All of this layer is pure
 * TypeScript with no DOM, so it runs under Node in vitest and in the browser.
 *
 * This module is a registry. The inspector detail builders and the
 * statistics/chart providers are registered here at module scope, so the two
 * upcoming pieces - a statistics/charts panel and click-to-inspect for
 * animals, buildings and trees - can be added by registering into these
 * registries without editing this file.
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
  getDeathsByCause: () => Readonly<{
    starvation: number;
    cold: number;
    other: number;
  }>;
  triggerDisaster: (type: 'fire') => DisasterEvent;
  save: () => Promise<Uint8Array>;
  load: (bytes: Uint8Array | ArrayBuffer) => Promise<void>;
}

// ============================================================================
// Selection
// ============================================================================

/** A selection kind. Built-in: 'none', 'villager', 'tile'.
 *
 *  This is deliberately an open string type rather than a closed union, so
 *  later steps (click-to-inspect for animals, buildings and trees) can register
 *  additional kinds through the inspector registry below without editing this
 *  file. */
export type SelectionKind = string;

export const SELECTION_NONE: SelectionKind = 'none';
export const SELECTION_VILLAGER: SelectionKind = 'villager';
export const SELECTION_TILE: SelectionKind = 'tile';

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
 *  Modules register one handler per kind they support (built-in: 'villager'
 *  and 'tile'; later steps add 'animal', 'building', 'tree'). The handler is
 *  pure: it reads through `sim` and returns the typed detail, or null when the
 *  selected entity is not found / not applicable. */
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
 * scope; adding a new inspectable kind (animal, building, tree) never
 * requires editing this file.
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

// ------ existing behaviour moved onto the registry ------

function buildVillagerDetailRecord(v: VillagerRecord, sim: SimBindings): VillagerDetail {
  const all = sim.villagers();
  const byId = new Map<number, VillagerRecord>();
  for (const x of all) {
    byId.set(x.id, x);
  }
  const mother = v.mother !== null ? (byId.get(v.mother) ?? null) : null;
  const father = v.father !== null ? (byId.get(v.father) ?? null) : null;
  const spouse = v.spouse !== null ? (byId.get(v.spouse) ?? null) : null;
  const children = v.children.map((id) => byId.get(id)!).filter(Boolean);

  const ageYears = v.ageDays / 360;
  const lifeHistory: { readonly tick: number; readonly event: string }[] = [
    { tick: v.bornTick, event: 'Born' },
  ];
  if (v.dead) {
    lifeHistory.push({
      tick: v.bornTick + Math.floor(v.ageDays),
      event: `Died (${v.causeOfDeath ?? 'unknown'})`,
    });
  }

  return {
    id: v.id,
    name: v.name,
    sex: v.sex,
    ageYears,
    ageDays: v.ageDays,
    dead: v.dead,
    causeOfDeath: v.causeOfDeath ?? null,
    ageAtDeath: v.ageAtDeath,
    bornTick: v.bornTick,
    mother: v.mother,
    father: v.father,
    spouse: v.spouse,
    children: [...v.children],
    familyTree: { mother, father, spouse, children },
    lifeHistory,
    needs: null,
    currentGoal: null,
    currentPlan: null,
  };
}

function buildTileDetailRecord(t: Tile): TileDetail {
  return {
    x: t.x,
    y: t.y,
    elevation: t.elevation,
    terrain: t.terrain,
    river: t.river,
    lake: t.lake,
    fertility: t.fertility,
    moisture: t.moisture,
    forestDensity: t.forestDensity,
    forestAge: t.forestAge,
    deposit: t.deposit,
    meadow: t.meadow,
    wildFood: t.wildFood,
  };
}

inspectorRegistry.registerHandler({
  kind: SELECTION_VILLAGER,
  build(ctx: InspectorBuildContext): VillagerDetail | null {
    const { selection, sim } = ctx;
    if (selection.id === null) {
      return null;
    }
    const v = sim.villager(selection.id);
    if (!v) {
      return null;
    }
    return buildVillagerDetailRecord(v, sim);
  },
});

inspectorRegistry.registerHandler({
  kind: SELECTION_TILE,
  build(ctx: InspectorBuildContext): TileDetail | null {
    const { selection, sim } = ctx;
    if (selection.x === null || selection.y === null) {
      return null;
    }
    const t = sim.tile(selection.x, selection.y);
    if (!t) {
      return null;
    }
    return buildTileDetailRecord(t);
  },
});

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
