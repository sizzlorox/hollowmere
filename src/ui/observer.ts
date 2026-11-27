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
import type { Tile } from '../sim/worldgen.js';
import type {
  ChronicleViewEntry,
  InspectorResult,
  OverlayId,
  Selection,
  SimBindings,
  Speed,
  TileDetail,
  VillagerDetail,
} from './types.js';
import { DEFAULT_SEED, MAX_STEP_TICKS, OVERLAY_IDS, SPEEDS, TICKS_PER_YEAR } from './types.js';

/** Shell regions rendered into the index.html containers. */
export type RegionId = 'inspector' | 'chronicle' | 'overlays' | 'controls';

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
  debugTriggerFire(): DisasterEvent;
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

/** All villagers (genealogy records) for the entity picker. */
function buildInspectorResult(ctx: ObserverContext): InspectorResult {
  const { selection, sim } = ctx;
  if (selection.kind === 'villager' && selection.id !== null) {
    const v = sim.villager(selection.id);
    if (v) {
      return { kind: 'villager', villager: buildVillagerDetail(v, sim), tile: null };
    }
    return { kind: 'villager', villager: null, tile: null };
  }
  if (selection.kind === 'tile' && selection.x !== null && selection.y !== null) {
    const t = sim.tile(selection.x, selection.y);
    if (t) {
      return { kind: 'tile', villager: null, tile: buildTileDetail(t) };
    }
    return { kind: 'tile', villager: null, tile: null };
  }
  return { kind: 'none', villager: null, tile: null };
}

function renderInspectorDetail(ctx: ObserverContext): void {
  if (typeof document === 'undefined') return;
  const detail = document.getElementById('observer-inspector-detail');
  if (!detail) return;
  const result = buildInspectorResult(ctx);
  if (result.kind === 'villager' && result.villager) {
    const v = result.villager;
    detail.innerHTML = [
      `<h3>${escapeHtml(v.name)}</h3>`,
      `<p><b>Age:</b> ${v.ageYears} years (${v.ageDays} days)${v.dead ? ' — deceased' : ''}</p>`,
      `<p><b>Mother:</b> ${v.familyTree.mother?.name ?? '—'}</p>`,
      `<p><b>Father:</b> ${v.familyTree.father?.name ?? '—'}</p>`,
      `<p><b>Spouse:</b> ${v.familyTree.spouse?.name ?? '—'}</p>`,
      `<p><b>Children:</b> ${v.familyTree.children.map((c) => escapeHtml(c.name)).join(', ') || '—'}</p>`,
      `<p><b>Life:</b> ${v.lifeHistory.map((e) => `${e.tick}: ${e.event}`).join('; ') || '—'}</p>`,
    ].join('');
  } else if (result.kind === 'tile' && result.tile) {
    const t = result.tile;
    detail.innerHTML = `<p><b>Tile (${t.x}, ${t.y})</b> — ${t.terrain}, fertility ${t.fertility}, moisture ${t.moisture}</p>`;
  } else {
    detail.innerHTML = '<p>Select a villager or tile to inspect.</p>';
  }
}

function buildVillagerDetail(v: VillagerRecord, sim: SimBindings): VillagerDetail {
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

function buildTileDetail(t: Tile): TileDetail {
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

function renderControlsShell(ctx: ObserverContext): string {
  const speeds = SPEEDS.map(
    (s) => `<button type="button" data-speed="${s}" aria-pressed="${ctx.getSpeed() === s}">${s}×</button>`,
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
    '<button type="button" data-action="disaster">Trigger fire (debug)</button>',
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
      ctx.debugTriggerFire();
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
      debugTriggerFire: () => this.debugTriggerFire(),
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
    return buildInspectorResult(this.ctx());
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

  /** God power: spawn a fire. Observer debug menu only. */
  debugTriggerFire(): DisasterEvent {
    return this.sim.triggerDisaster('fire');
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
    for (const id of ['inspector', 'chronicle', 'overlays', 'controls'] as const) {
      const container = document.getElementById(id);
      if (container) {
        container.innerHTML = '';
      }
    }
  }

  private renderAll(): void {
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
