/**
 * Observer UI controller: watch-only inspection of the running simulation.
 *
 * ObserverUI is a registry: UI behaviour is implemented as `ObserverSystem`
 * objects that register themselves into the module-level `registry`. The
 * built-in behaviour (inspector, chronicle, overlays, controls) is implemented
 * by built-in systems registered into `registry`. Future steps — the chronicle
 * of council decisions with reasons, overlays/follow-camera/speed controls,
 * and new-world/save/load/debug-disaster — register their own systems into
 * `registry` without editing this file.
 *
 * ObserverUI owns the mutable UI state (selection, speed, overlays, chronicle
 * filter, focus) and the worker bindings. Construct it with the worker
 * functions (or a test double) and call its methods. Pure TypeScript, no DOM
 * until mount(). The debug menu (debugTriggerFire) is the only sanctioned
 * god-power surface; everything else is read-only.
 */

import { Camera } from '../renderer/camera.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DisasterEvent } from '../worker/index.js';
import type { DisasterType } from '../sim/disasters.js';
import type {
  AnimalDetail,
  BuildingDetail,
  ChronicleViewEntry,
  InspectorResult,
  OverlayId,
  Selection,
  SimBindings,
  Speed,
  TileDetail,
  TreeDetail,
  VillagerDetail,
} from './types.js';
import {
  DEFAULT_SEED,
  MAX_STEP_TICKS,
  OVERLAY_IDS,
  SPEEDS,
  TICKS_PER_YEAR,
  inspectorRegistry,
  SELECTION_ANIMAL,
  SELECTION_BUILDING,
  SELECTION_TILE,
  SELECTION_TREE,
  SELECTION_VILLAGER,
} from './types.js';

/** Shell regions rendered into the index.html containers. */
export type RegionId =
  | 'inspector'
  | 'chronicle'
  | 'overlays'
  | 'controls'
  | 'statistics';

// ============================================================================
// Observer registry
// ============================================================================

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
  readonly chronicleFilter: 'all' | 'council' | 'disaster';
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
  setChronicleFilter(filter: 'all' | 'council' | 'disaster'): void;
  toggleOverlay(id: OverlayId): void;
  jumpTo(tick: number): void;
  step(steps?: number): void;
  newWorld(seed?: number): void;
  follow(tx: number, ty: number): void;
  chronicleEntries(): ChronicleViewEntry[];
  inspector(): InspectorResult;
  villagers(): ReadonlyArray<VillagerRecord>;
  tickCount(): number;
  getSpeed(): Speed;
  getChronicleFilter(): 'all' | 'council' | 'disaster';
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
 * adding a new piece never requires editing this file.
 */
export const registry: ObserverRegistry = {
  systems: [],
  registerSystem(system: ObserverSystem): void {
    if (
      system === null ||
      system === undefined ||
      typeof system !== 'object'
    ) {
      throw new Error(
        'observer: cannot register a null, undefined, or non-object system',
      );
    }
    this.systems.push(system);
  },
};

// ============================================================================
// Rendering helpers (shared by built-in systems)
// ============================================================================

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!),
  );
}

function renderInspectorDetail(ctx: ObserverContext): void {
  if (typeof document === 'undefined') return;
  const detail = document.getElementById('observer-inspector-detail');
  if (!detail) return;
  const result = inspectorRegistry.buildDetail(ctx);
  if (result.kind === SELECTION_VILLAGER) {
    const v = result.detail as VillagerDetail | null;
    if (v) {
      detail.innerHTML = [
        `<h3>${escapeHtml(v.name)}</h3>`,
        `<p><b>Age:</b> ${v.ageYears} years (${v.ageDays} days)${v.dead ? ' — deceased' : ''}</p>`,
        `<p><b>Mother:</b> ${v.familyTree.mother?.name ?? '—'}</p>`,
        `<p><b>Father:</b> ${v.familyTree.father?.name ?? '—'}</p>`,
        `<p><b>Spouse:</b> ${v.familyTree.spouse?.name ?? '—'}</p>`,
        `<p><b>Children:</b> ${v.familyTree.children.map((c) => escapeHtml(c.name)).join(', ') || '—'}</p>`,
        `<p><b>Life:</b> ${v.lifeHistory.map((e) => `${e.tick}: ${e.event}`).join('; ') || '—'}</p>`,
      ].join('');
      return;
    }
  }
  if (result.kind === SELECTION_TILE) {
    const t = result.detail as TileDetail | null;
    if (t) {
      detail.innerHTML = `<p><b>Tile (${t.x}, ${t.y})</b> — ${t.terrain}, fertility ${t.fertility}, moisture ${t.moisture}</p>`;
      return;
    }
  }
  if (result.kind === SELECTION_ANIMAL) {
    const a = result.detail as AnimalDetail | null;
    if (a) {
      detail.innerHTML = `<p><b>Animal (${a.species})</b> — count ${a.count}</p>`;
      return;
    }
  }
  if (result.kind === SELECTION_BUILDING) {
    const b = result.detail as BuildingDetail | null;
    if (b) {
      detail.innerHTML = [
        `<p><b>Building (${b.typeId})</b></p>`,
        `<p><b>Position:</b> (${b.x}, ${b.y})</p>`,
      ].join('');
      return;
    }
  }
  if (result.kind === SELECTION_TREE) {
    const t = result.detail as TreeDetail | null;
    if (t) {
      detail.innerHTML = `<p><b>Tree</b> — ${t.stageName} (stage ${t.stage}) at (${t.x}, ${t.y})</p>`;
      return;
    }
  }
  detail.innerHTML = '<p>Select a villager, animal, building, tree or tile to inspect.</p>';
}

/** Merged council decisions + debug disaster events, newest last, filtered. */
function buildChronicleEntries(
  sim: SimBindings,
  filter: 'all' | 'council' | 'disaster',
): ChronicleViewEntry[] {
  const council = sim.chronicle().map((e) => ({
    tick: e.tick,
    year: e.year,
    month: e.month,
    decision: e.decision,
    type: e.type,
    reasons: [...e.reasons],
    source: 'council' as const,
  }));
  const disasters = sim.disasterEvents().map((e) => ({
    tick: e.tick,
    year: Math.floor(e.tick / TICKS_PER_YEAR),
    month: 0,
    decision: e.description,
    type: 'disaster' as const,
    reasons: [],
    source: 'disaster' as const,
  }));
  let all = [...council, ...disasters].sort((a, b) => b.tick - a.tick);
  if (filter === 'council') {
    all = all.filter((e) => e.source === 'council');
  } else if (filter === 'disaster') {
    all = all.filter((e) => e.source === 'disaster');
  }
  return all;
}

function renderChronicleEntry(e: ChronicleViewEntry): string {
  const reasons = e.reasons
    .map((r) => `<div class="chronicle-reason">${escapeHtml(r)}</div>`)
    .join('');
  return [
    '<div class="chronicle-entry">',
    `<div class="chronicle-decision">${escapeHtml(e.decision)}</div>`,
    reasons,
    '</div>',
  ].join('');
}

function renderChronicleList(ctx: ObserverContext): string {
  const entries = buildChronicleEntries(ctx.sim, ctx.chronicleFilter);
  if (entries.length === 0) {
    return '<p>No events yet.</p>';
  }
  return entries.map((e) => renderChronicleEntry(e)).join('');
}

function renderChronicleShell(ctx: ObserverContext): string {
  return [
    '<div class="observer-panel">',
    '<h2>Chronicle</h2>',
    '<div class="observer-section" id="observer-chronicle-list">',
    renderChronicleList(ctx),
    '</div>',
    '</div>',
  ].join('');
}

function renderInspectorShell(): string {
  return [
    '<div class="observer-panel">',
    '<h2>Inspector</h2>',
    '<div class="observer-section" id="observer-inspector-detail">',
    '<p>Select a villager or tile to inspect.</p>',
    '</div>',
    '</div>',
  ].join('');
}

function renderOverlaysShell(ctx: ObserverContext): string {
  const buttons = OVERLAY_IDS.map(
    (id) => `<button type="button" data-overlay="${id}" aria-pressed="${ctx.overlayActive(id)}">${id}</button>`,
  ).join('');
  return [
    '<div class="observer-panel">',
    '<h2>Overlays</h2>',
    '<div class="observer-section" id="observer-overlay-list">',
    buttons,
    '</div>',
    '</div>',
  ].join('');
}

/** Every disaster type the debug menu can trigger, in menu order. */
const DISASTER_TYPES: readonly DisasterType[] = [
  'fire',
  'disease',
  'famine',
  'cold',
  'storm',
  'flood',
  'wolf',
  'blight',
  'livestock',
  'accident',
];
function renderControlsShell(ctx: ObserverContext): string {
  const speeds = SPEEDS.map(
    (s) => `<button type="button" data-speed="${s}" aria-pressed="${ctx.getSpeed() === s}">${s}×</button>`,
  ).join('');
  const types = DISASTER_TYPES.map(
    (t) => `<option value="${t}">${t}</option>`,
  ).join('');
  return [
    '<div class="observer-panel">',
    '<h2>Controls</h2>',
    '<div class="observer-section" id="observer-speed-list">',
    speeds,
    '</div>',
    '<div class="observer-section" id="observer-action-buttons">',
    '<button type="button" data-action="new-world">New world</button>',
    '<button type="button" data-action="save">Save</button>',
    '<input type="file" id="observer-load-file" accept=".save" style="display:none" />',
    '<button type="button" data-action="load">Load</button>',
    '<select id="observer-disaster-type">',
    types,
    '</select>',
    '<button type="button" data-action="disaster">Trigger disaster (debug)</button>',
    '</div>',
    '</div>',
  ].join('');
}
/** Delegate overlay-button clicks so toggling survives innerHTML re-renders.
 *  A no-op in environments (e.g. the vitest DOM shim) without a real
 *  addEventListener. */
function wireOverlayClicks(ctx: ObserverContext): void {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('overlays');
  if (!container || typeof container.addEventListener !== 'function') return;
  container.addEventListener('click', (evt: MouseEvent): void => {
    const btn = (evt.target as Element).closest('button[data-overlay]');
    if (!btn) return;
    const id = btn.getAttribute('data-overlay') as OverlayId;
    if (!OVERLAY_IDS.includes(id)) return;
    ctx.toggleOverlay(id);
    ctx.renderRegion('overlays', renderOverlaysShell(ctx));
  });
}

/** Delegate speed-button clicks so changing speed survives innerHTML
 *  re-renders. A no-op in environments without a real
 *  addEventListener. */
function wireControlClicks(ctx: ObserverContext): void {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('controls');
  if (!container || typeof container.addEventListener !== 'function') return;
  container.addEventListener('click', async (evt: MouseEvent): Promise<void> => {
    const btn = (evt.target as Element).closest(
      'button[data-speed], button[data-action]',
    );
    if (!btn) return;
    const speed = btn.getAttribute('data-speed');
    if (speed !== null) {
      const level = speed as unknown as Speed;
      if (!SPEEDS.includes(level)) return;
      ctx.setSpeed(level);
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
    const action = btn.getAttribute('data-action');
    if (action === 'new-world') {
      ctx.newWorld();
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
    if (action === 'save') {
      await ctx.saveWorld();
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
    if (action === 'load') {
      const input = document.getElementById(
        'observer-load-file',
      ) as HTMLInputElement | null;
      const file = input?.files?.[0];
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await ctx.loadWorld(bytes);
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
    if (action === 'disaster') {
      const select = document.getElementById(
        'observer-disaster-type',
      ) as HTMLSelectElement | null;
      const type = (select?.value as DisasterType) ?? 'fire';
      ctx.debugTriggerDisaster(type);
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
  });
}

// ============================================================================
// Built-in systems (existing behaviour moved onto the registry)
// ============================================================================

/** Renders the inspector shell and keeps the inspector detail in sync with the
 *  current selection. */
class InspectorSystem implements ObserverSystem {
  readonly name = 'inspector';
  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('inspector', renderInspectorShell());
  }
  render(ctx: ObserverContext): void {
    renderInspectorDetail(ctx);
  }
}
registry.registerSystem(new InspectorSystem());

/** Renders the chronicle shell (council decisions + disaster events). */
class ChronicleSystem implements ObserverSystem {
  readonly name = 'chronicle';
  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('chronicle', renderChronicleShell(ctx));
  }
  render(ctx: ObserverContext): void {
    ctx.renderRegion('chronicle', renderChronicleShell(ctx));
  }
}
registry.registerSystem(new ChronicleSystem());

/** Renders the overlay buttons and wires their click behaviour. */
class OverlaySystem implements ObserverSystem {
  readonly name = 'overlays';
  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('overlays', renderOverlaysShell(ctx));
    wireOverlayClicks(ctx);
  }
  render(ctx: ObserverContext): void {
    ctx.renderRegion('overlays', renderOverlaysShell(ctx));
  }
}
registry.registerSystem(new OverlaySystem());

/** Renders the speed and world-action buttons and wires their click
 *  behaviour. */
class ControlsSystem implements ObserverSystem {
  readonly name = 'controls';
  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('controls', renderControlsShell(ctx));
    wireControlClicks(ctx);
  }
  render(ctx: ObserverContext): void {
    ctx.renderRegion('controls', renderControlsShell(ctx));
  }
}
registry.registerSystem(new ControlsSystem());
// ============================================================================
// ObserverUI
// ============================================================================

export class ObserverUI {
  private readonly sim: SimBindings;
  private readonly camera: Camera | null;
  private selection: Selection = { kind: 'none', id: null, x: null, y: null };
  private speed: Speed = 1;
  private focusTick: number | null = null;
  private chronicleFilter: 'all' | 'council' | 'disaster' = 'all';
  private readonly overlays: Map<OverlayId, boolean> = new Map(
    OVERLAY_IDS.map((id) => [id, false]),
  );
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
    // this observer. Built-in systems are already registered above; future
    // steps register their own systems there without editing this file.
    this.systems = [...registry.systems];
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

  selectVillager(id: number): void {
    this.selection = { kind: 'villager', id: id, x: null, y: null };
    if (this.camera) {
      const pos = this.sim.villagerPosition(id);
      if (pos) {
        this.follow(pos.x, pos.y);
      }
    }
    this.renderAll();
  }

  selectTile(x: number, y: number): void {
    this.selection = { kind: 'tile', id: null, x: x, y: y };
    this.renderAll();
  }

  selectNone(): void {
    this.selection = { kind: 'none', id: null, x: null, y: null };
    this.renderAll();
  }
  selectAnimal(id: number): void {
    this.selection = { kind: 'animal', id, x: null, y: null };
    this.renderAll();
  }

  selectBuilding(id: number): void {
    this.selection = { kind: 'building', id, x: null, y: null };
    this.renderAll();
  }

  selectTree(x: number, y: number): void {
    this.selection = { kind: 'tree', id: null, x, y };
    this.renderAll();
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

  /** (Re-)render the inspector detail panel for the current selection. */
  renderInspectorDetail(): void {
    renderInspectorDetail(this.ctx());
  }

  // ---- chronicle ----------------------------------------------------------

  setChronicleFilter(filter: 'all' | 'council' | 'disaster'): void {
    if (filter !== 'all' && filter !== 'council' && filter !== 'disaster') {
      throw new RangeError(`observer: invalid chronicle filter ${filter}`);
    }
    this.chronicleFilter = filter;
  }

  getChronicleFilter(): 'all' | 'council' | 'disaster' {
    return this.chronicleFilter;
  }

  /** Merged council decisions + debug disaster events, newest last, filtered. */
  chronicleEntries(): ChronicleViewEntry[] {
    return buildChronicleEntries(this.sim, this.chronicleFilter);
  }

  /** Click-to-jump: centre the chronicle focus on a tick. */
  jumpTo(tick: number): void {
    this.focusTick = tick;
  }

  getFocusTick(): number | null {
    return this.focusTick;
  }

  /** Re-render the chronicle list from the current sim chronicle entries.
   *  The browser layer calls this after each tick so new council decisions
   *  stream into the chronicle view. Watch-only: no sim mutation here. */
  renderChronicle(): void {
    if (typeof document === 'undefined') return;
    const ctx = this.ctx();
    const list = document.getElementById('observer-chronicle-list');
    if (!list) return;
    list.innerHTML = renderChronicleList(ctx);
  }

  // ---- overlays -----------------------------------------------------------

  toggleOverlay(id: OverlayId): void {
    if (!OVERLAY_IDS.includes(id)) {
      throw new RangeError(`observer: invalid overlay ${id}`);
    }
    this.overlays.set(id, !this.overlays.get(id)!);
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
  }

  getSpeed(): Speed {
    return this.speed;
  }

  tickCount(): number {
    return this.sim.getState().tickCount;
  }

  /** Advance the sim `steps` times at the current speed multiplier. */
  step(steps = 1): void {
    if (
      !Number.isFinite(steps) ||
      !Number.isInteger(steps) ||
      steps < 0
    ) {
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
    this.selection = { kind: 'none', id: null, x: null, y: null };
    this.focusTick = null;
  }

  async saveWorld(): Promise<Uint8Array> {
    return this.sim.save();
  }

  async loadWorld(bytes: Uint8Array | ArrayBuffer): Promise<void> {
    await this.sim.load(bytes);
    this.focusTick = null;
  }

  /** Centre the follow camera on a world tile. */
  follow(tx: number, ty: number): void {
    if (this.camera) {
      this.camera.focus(tx, ty);
    }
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

  /** Mount the observer UI into `host` and render the four shell regions into
   *  the index.html containers (#inspector, #chronicle, #overlays, #controls).
   *  No worker behaviour is bound yet: the shell is structure only and the
   *  buttons are no-ops until a later step wires them to SimBindings.
   */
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
    if (this.root.parentElement) {
      this.root.parentElement.removeChild(this.root);
    }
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
    container.innerHTML = html;
    const panel = container.querySelector('.observer-panel');
    if (panel) {
      this.regions.set(id, panel as HTMLElement);
    }
  }
}

export { SPEEDS, OVERLAY_IDS, DEFAULT_SEED, TICKS_PER_YEAR };
