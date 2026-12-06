/**
 * The observer's plug-in surface: the context every UI system receives, the
 * system interface and the module-level registry ObserverUI copies its
 * systems from. observer.ts re-exports all of it.
 */
import type { Camera } from '../renderer/camera.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DisasterEvent } from '../worker/index.js';
import type { DisasterType } from '../sim/disasters.js';
import type {
  ChronicleFilter,
  ChronicleViewEntry,
  InspectorResult,
  OverlayId,
  Selection,
  SimBindings,
  Speed,
} from './types.js';

/** Shell regions rendered into the index.html containers. */
export type RegionId = 'inspector' | 'chronicle' | 'overlays' | 'controls' | 'statistics';

/**
 * Live UI state handed to every system hook, plus the bound mutation API so a
 * system can drive the observer (e.g. wire a button to toggleOverlay or
 * setSpeed). State fields are read-only references; systems mutate state
 * through the bound methods, which also re-render.
 */
export interface ObserverContext {
  readonly sim: SimBindings;
  readonly camera: Camera | null;
  readonly selection: Selection;
  readonly speed: Speed;
  readonly focusTick: number | null;
  readonly chronicleFilter: ChronicleFilter;
  readonly overlays: Map<OverlayId, boolean>;
  readonly root: HTMLElement | null;
  readonly regions: Map<RegionId, HTMLElement>;
  renderRegion(id: RegionId, html: string): void;
  renderAll(): void;
  selectVillager(id: number): void;
  selectTile(x: number, y: number): void;
  selectNone(): void;
  selectAnimal(id: number): void;
  selectBuilding(id: number): void;
  selectTree(x: number, y: number): void;
  setSpeed(level: Speed): void;
  setChronicleFilter(filter: ChronicleFilter): void;
  toggleOverlay(id: OverlayId): void;
  jumpTo(tick: number): void;
  /** Click-to-jump: select the entry's subject and move the camera there. */
  jumpToEntry(entry: ChronicleViewEntry): void;
  step(steps?: number): void;
  newWorld(seed?: number): void;
  follow(tx: number, ty: number): void;
  chronicleEntries(): ChronicleViewEntry[];
  inspector(): InspectorResult;
  villagers(): ReadonlyArray<VillagerRecord>;
  tickCount(): number;
  getSpeed(): Speed;
  getChronicleFilter(): ChronicleFilter;
  overlayActive(id: OverlayId): boolean;
  allOverlayIds(): readonly OverlayId[];
  getFocusTick(): number | null;
  cameraState(): { x: number; y: number; zoom: number } | null;
  debugTriggerDisaster(type: DisasterType): DisasterEvent;
  saveWorld(): Promise<Uint8Array>;
  loadWorld(bytes: Uint8Array | ArrayBuffer): Promise<void>;
}

/** A UI system that plugs into the Observer. */
export interface ObserverSystem {
  readonly name: string;
  onMount?(ctx: ObserverContext): void;
  onUnmount?(ctx: ObserverContext): void;
  render?(ctx: ObserverContext): void;
}

export interface ObserverRegistry {
  readonly systems: ObserverSystem[];
  registerSystem(system: ObserverSystem): void;
}

/**
 * Module-level registry. Modules add their systems here at module scope;
 * ObserverUI copies every registered system into itself at construction, so
 * adding a new piece never requires editing observer.ts.
 */
export const registry: ObserverRegistry = {
  systems: [],
  registerSystem(system: ObserverSystem): void {
    if (system === null || system === undefined || typeof system !== 'object') {
      throw new Error('observer: cannot register a null, undefined, or non-object system');
    }
    this.systems.push(system);
  },
};
