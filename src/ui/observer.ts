/**
 * Observer UI controller: watch-only inspection of the running simulation.
 *
 * ObserverUI is a registry: UI behaviour is implemented as `ObserverSystem`
 * objects that register themselves into the module-level `registry`. The
 * built-in panels live in their own modules and are registered below:
 *   inspector.ts  detail builders + inspector panel
 *   chronicle.ts  chronicle entries, filters, click-to-jump
 *   controls.ts   overlay toggles, speed/world controls, debug disaster menu
 *   panels.ts     fold/unfold the side panels (title click, I/C/S/O keys)
 * Future steps register their own systems into `registry` without editing
 * this file.
 *
 * ObserverUI owns the mutable UI state (selection, speed, overlays, chronicle
 * filter, focus) and the worker bindings. Construct it with the worker
 * functions (or a test double) and call its methods. Pure TypeScript, no DOM
 * until mount(). The debug menu (debugTriggerDisaster) is the only sanctioned
 * god-power surface; everything else is read-only.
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
import {
  DEFAULT_SEED,
  MAX_STEP_TICKS,
  OVERLAY_IDS,
  SPEEDS,
  TICKS_PER_YEAR,
  inspectorRegistry,
  SELECTION_BUILDING,
  SELECTION_VILLAGER,
} from './types.js';
import { InspectorSystem, inspectorHtml } from './inspector.js';
import { CHRONICLE_FILTERS, ChronicleSystem, buildChronicleEntries } from './chronicle.js';
import { ControlsSystem, OverlaySystem } from './controls.js';
import { PanelToggleSystem } from './panels.js';
import { setHtml } from './morph.js';
import { registry, type ObserverContext, type ObserverSystem, type RegionId } from './observer-context.js';

export { registry };
export type { ObserverContext, ObserverRegistry, ObserverSystem, RegionId } from './observer-context.js';

// Built-in panels.
registry.registerSystem(new InspectorSystem());
registry.registerSystem(new ChronicleSystem());
registry.registerSystem(new OverlaySystem());
registry.registerSystem(new ControlsSystem());
registry.registerSystem(new PanelToggleSystem());

// ============================================================================
// ObserverUI
// ============================================================================

const NO_SELECTION: Selection = { kind: 'none', id: null, x: null, y: null };

export class ObserverUI {
  private readonly sim: SimBindings;
  private camera: Camera | null;
  private selection: Selection = NO_SELECTION;
  private speed: Speed = 1;
  private focusTick: number | null = null;
  private chronicleFilter: ChronicleFilter = 'all';
  private readonly overlays: Map<OverlayId, boolean> = new Map(OVERLAY_IDS.map((id) => [id, false]));
  /** The root element once mounted; null until {@link mount} is called. */
  private root: HTMLElement | null = null;
  /** Shell region containers rendered into the index.html containers. */
  private readonly regions: Map<RegionId, HTMLElement> = new Map();
  /** Systems plugged into this observer, in registration order. */
  private readonly systems: ObserverSystem[];

  constructor(sim: SimBindings, camera?: Camera | null) {
    this.sim = sim;
    this.camera = camera ?? null;
    // Every system registered into the module-level registry is plugged into
    // this observer; future steps register their own systems there.
    this.systems = [...registry.systems];
  }

  /** Give the observer the renderer's camera once it exists (the renderer
   *  builds it during init, after the observer is constructed). */
  attachCamera(camera: Camera): void {
    this.camera = camera;
  }

  /** Bound context handed to every system hook. */
  private ctx(): ObserverContext {
    return {
      sim: this.sim,
      camera: this.camera,
      selection: this.selection,
      speed: this.speed,
      focusTick: this.focusTick,
      chronicleFilter: this.chronicleFilter,
      overlays: this.overlays,
      root: this.root,
      regions: this.regions,
      renderRegion: (id, html) => this.renderRegion(id, html),
      renderAll: () => this.renderAll(),
      selectVillager: (id) => this.selectVillager(id),
      selectTile: (x, y) => this.selectTile(x, y),
      selectNone: () => this.selectNone(),
      selectAnimal: (id) => this.selectAnimal(id),
      selectBuilding: (id) => this.selectBuilding(id),
      selectTree: (x, y) => this.selectTree(x, y),
      setSpeed: (level) => this.setSpeed(level),
      setChronicleFilter: (filter) => this.setChronicleFilter(filter),
      toggleOverlay: (id) => this.toggleOverlay(id),
      jumpTo: (tick) => this.jumpTo(tick),
      jumpToEntry: (entry) => this.jumpToEntry(entry),
      step: (steps = 1) => this.step(steps),
      newWorld: (seed = DEFAULT_SEED) => this.newWorld(seed),
      follow: (tx, ty) => this.follow(tx, ty),
      chronicleEntries: () => this.chronicleEntries(),
      inspector: () => this.inspector(),
      villagers: () => this.villagers(),
      tickCount: () => this.tickCount(),
      getSpeed: () => this.speed,
      getChronicleFilter: () => this.chronicleFilter,
      overlayActive: (id) => this.overlayActive(id),
      allOverlayIds: () => this.allOverlayIds(),
      getFocusTick: () => this.focusTick,
      cameraState: () => this.cameraState(),
      debugTriggerDisaster: (type: DisasterType) => this.debugTriggerDisaster(type),
      saveWorld: () => this.saveWorld(),
      loadWorld: (bytes) => this.loadWorld(bytes),
    };
  }

  // ---- selection ----------------------------------------------------------

  private select(selection: Selection): void {
    this.selection = selection;
    this.renderAll();
  }

  selectVillager(id: number): void {
    this.selection = { kind: SELECTION_VILLAGER, id, x: null, y: null };
    const pos = this.sim.villagerPosition(id);
    if (pos) this.follow(pos.x, pos.y);
    this.renderAll();
  }

  selectTile(x: number, y: number): void {
    this.select({ kind: 'tile', id: null, x, y });
  }

  selectNone(): void {
    this.select(NO_SELECTION);
  }

  selectAnimal(id: number): void {
    this.select({ kind: 'animal', id, x: null, y: null });
  }

  selectBuilding(id: number): void {
    this.select({ kind: SELECTION_BUILDING, id, x: null, y: null });
  }

  selectTree(x: number, y: number): void {
    this.select({ kind: 'tree', id: null, x, y });
  }

  getSelected(): Selection {
    return this.selection;
  }

  // ---- inspector ----------------------------------------------------------

  /** All villagers (genealogy records) for the entity picker. */
  villagers(): ReadonlyArray<VillagerRecord> {
    return this.sim.villagers();
  }

  /** Detail panel for the currently selected entity. */
  inspector(): InspectorResult {
    return inspectorRegistry.buildDetail(this.ctx());
  }

  /** Inspector panel HTML for the current selection (what the panel shows). */
  inspectorHtml(): string {
    return inspectorHtml(this.ctx());
  }

  /** (Re-)render the inspector detail panel for the current selection. */
  renderInspectorDetail(): void {
    this.systems.find((s) => s.name === 'inspector')?.render?.(this.ctx());
  }

  // ---- chronicle ----------------------------------------------------------

  setChronicleFilter(filter: ChronicleFilter): void {
    if (!CHRONICLE_FILTERS.includes(filter)) {
      throw new RangeError(`observer: invalid chronicle filter ${String(filter)}`);
    }
    this.chronicleFilter = filter;
    this.renderChronicle();
  }

  getChronicleFilter(): ChronicleFilter {
    return this.chronicleFilter;
  }

  /** Every chronicle entry matching the current filter, newest first. */
  chronicleEntries(): ChronicleViewEntry[] {
    return buildChronicleEntries(this.sim, this.chronicleFilter);
  }

  /** Centre the chronicle focus on a tick. */
  jumpTo(tick: number): void {
    this.focusTick = tick;
  }

  /** Click-to-jump: focus the entry's tick, select its subject and move the
   *  camera to where it happened. Placed events without a subject (natural
   *  disasters) select the tile they struck. */
  jumpToEntry(entry: ChronicleViewEntry): void {
    this.focusTick = entry.tick;
    const { subject, x, y } = entry;
    if (subject?.kind === SELECTION_VILLAGER)
      this.selection = { kind: SELECTION_VILLAGER, id: subject.id, x: null, y: null };
    else if (subject?.kind === SELECTION_BUILDING)
      this.selection = { kind: SELECTION_BUILDING, id: subject.id, x: null, y: null };
    else if (x !== null && y !== null) this.selection = { kind: 'tile', id: null, x, y };
    if (x !== null && y !== null) this.follow(x, y);
    this.renderAll();
  }

  getFocusTick(): number | null {
    return this.focusTick;
  }

  /** Re-render the chronicle from the current sim entries. The browser layer
   *  calls this as the worker caches refresh. Watch-only. */
  renderChronicle(): void {
    this.systems.find((s) => s.name === 'chronicle')?.render?.(this.ctx());
  }

  /** Re-render the statistics charts from the latest worker history. */
  renderStatistics(): void {
    this.systems.find((s) => s.name === 'statistics')?.render?.(this.ctx());
  }

  // ---- overlays -----------------------------------------------------------

  toggleOverlay(id: OverlayId): void {
    if (!OVERLAY_IDS.includes(id)) {
      throw new RangeError(`observer: invalid overlay ${id}`);
    }
    this.overlays.set(id, !this.overlays.get(id)!);
    // Keep the panel's pressed state true to the toggle, whoever toggled
    // (a click, the URL's debug=, code).
    this.systems.find((s) => s.name === 'overlays')?.render?.(this.ctx());
  }

  overlayActive(id: OverlayId): boolean {
    return !!this.overlays.get(id);
  }

  allOverlayIds(): readonly OverlayId[] {
    return OVERLAY_IDS;
  }

  // ---- controls -----------------------------------------------------------

  setSpeed(level: Speed): void {
    if (!SPEEDS.includes(level as Speed)) {
      throw new RangeError(`observer: invalid speed ${level}`);
    }
    this.speed = level;
    this.sim.setSpeed?.(level);
  }

  /** The sim changed speed by itself (it paused at a tick): show it. */
  showSpeed(level: Speed): void {
    this.speed = level;
    this.systems.find((s) => s.name === 'controls')?.render?.(this.ctx());
  }

  getSpeed(): Speed {
    return this.speed;
  }

  tickCount(): number {
    return this.sim.getState().tickCount;
  }

  /** Advance the sim `steps` times at the current speed multiplier. */
  step(steps = 1): void {
    if (!Number.isFinite(steps) || !Number.isInteger(steps) || steps < 0) {
      throw new RangeError(`observer: invalid step count ${steps}`);
    }
    const n = steps * this.speed;
    if (n > MAX_STEP_TICKS) {
      throw new RangeError(
        `observer: step count too large ${steps} at speed ${this.speed} (max ${MAX_STEP_TICKS} ticks)`,
      );
    }
    for (let i = 0; i < n; i++) {
      this.sim.tick();
    }
  }

  /** New world: re-initialise the sim and clear the selection/focus. */
  newWorld(seed: number = DEFAULT_SEED): void {
    this.sim.init(seed);
    this.selection = NO_SELECTION;
    this.focusTick = null;
  }

  async saveWorld(): Promise<Uint8Array> {
    return this.sim.save();
  }

  async loadWorld(bytes: Uint8Array | ArrayBuffer): Promise<void> {
    await this.sim.load(bytes);
    this.focusTick = null;
  }

  /** Centre the camera on a world tile. */
  follow(tx: number, ty: number): void {
    this.camera?.focus(tx, ty);
  }

  cameraState(): { x: number; y: number; zoom: number } | null {
    return this.camera ? this.camera.state : null;
  }

  // ---- debug menu ---------------------------------------------------------

  /** God power: spawn a disaster of the given type. Observer debug menu only. */
  debugTriggerDisaster(type: DisasterType): DisasterEvent {
    return this.sim.triggerDisaster(type);
  }

  // ---- DOM mounting -------------------------------------------------------

  /** Mount the observer UI into `host` and render every system's panel into
   *  the index.html containers (#inspector, #chronicle, #overlays, #controls). */
  mount(host: HTMLElement): HTMLElement {
    if (this.root) {
      throw new Error('observer: already mounted');
    }
    const root = document.createElement('div');
    root.id = 'observer-root';
    root.className = 'observer';
    root.setAttribute('aria-label', 'Observer UI');
    host.appendChild(root);
    this.root = root;
    const ctx = this.ctx();
    for (const system of this.systems) {
      system.onMount?.(ctx);
    }
    return root;
  }

  /** Unmount the observer UI and clear the rendered shell regions. */
  unmount(): void {
    if (!this.root) {
      return;
    }
    const ctx = this.ctx();
    for (const system of this.systems) {
      system.onUnmount?.(ctx);
    }
    this.root.parentElement?.removeChild(this.root);
    this.root = null;
    this.regions.clear();
    for (const id of ['inspector', 'chronicle', 'overlays', 'controls', 'statistics'] as const) {
      const container = document.getElementById(id);
      if (container) {
        container.innerHTML = '';
      }
    }
  }

  /** Re-render every panel from the current sim state (frame loop and tests). */
  renderAll(): void {
    const ctx = this.ctx();
    for (const system of this.systems) {
      system.render?.(ctx);
    }
  }

  private renderRegion(id: RegionId, html: string): void {
    if (typeof document === 'undefined') return;
    const container = document.getElementById(id);
    if (!container) {
      return;
    }
    setHtml(container, html);
    const panel = container.querySelector('.observer-panel');
    if (panel) {
      this.regions.set(id, panel as HTMLElement);
    }
  }
}

export { SPEEDS, OVERLAY_IDS, DEFAULT_SEED, TICKS_PER_YEAR };
