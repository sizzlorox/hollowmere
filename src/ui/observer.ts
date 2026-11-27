/**
 * Observer UI controller: watch-only inspection of the running simulation.
 *
 * Holds all UI state (selection, overlays, speed, chronicle filter, focus) and
 * derives read-only views from the worker bindings. Pure TypeScript, no DOM:
 * construct it with the worker functions (or a test double) and call its
 * methods. The browser layer (PixiJS rendering, charts, overlays painted on
 * the map) consumes these views.
 *
 * The debug menu is the only sanctioned god-power surface; everything else is
 * read-only.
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
type RegionId = 'inspector' | 'chronicle' | 'overlays' | 'controls';

export class ObserverUI {
  private readonly sim: SimBindings;
  private readonly camera: Camera | null;
  private selection: Selection = { kind: 'none', id: null, x: null, y: null };
  private readonly overlays: Map<OverlayId, boolean> = new Map(
    OVERLAY_IDS.map((id) => [id, false]),
  );
  private speed: Speed = 1;
  private focusTick: number | null = null;
  private chronicleFilter: 'all' | 'council' | 'disaster' = 'all';
  /** The root element once mounted; null until {@link mount} is called. */
  private root: HTMLElement | null = null;
  /** Shell region containers rendered into the index.html containers. */
  private readonly regions: Map<RegionId, HTMLElement> = new Map();

  constructor(sim: SimBindings, camera?: Camera | null) {
    this.sim = sim;
    this.camera = camera ?? null;
  }

  // ---- selection ----------------------------------------------------------

  selectVillager(id: number): void {
    this.selection = { kind: 'villager', id: id, x: null, y: null };
    this.renderInspectorDetail();
  }
  selectTile(x: number, y: number): void {
    this.selection = { kind: 'tile', id: null, x: x, y: y };
    this.renderInspectorDetail();
  }
  selectNone(): void {
    this.selection = { kind: 'none', id: null, x: null, y: null };
    this.renderInspectorDetail();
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
    if (this.selection.kind === 'villager' && this.selection.id !== null) {
      const v = this.sim.villager(this.selection.id);
      if (v) {
        return { kind: 'villager', villager: this.buildVillagerDetail(v), tile: null };
      }
      return { kind: 'villager', villager: null, tile: null };
    }
    if (
      this.selection.kind === 'tile' &&
      this.selection.x !== null &&
      this.selection.y !== null
    ) {
      const t = this.sim.tile(this.selection.x, this.selection.y);
      if (t) {
        return { kind: 'tile', villager: null, tile: this.buildTileDetail(t) };
      }
      return { kind: 'tile', villager: null, tile: null };
    }
    return { kind: 'none', villager: null, tile: null };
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
    const council = this.sim.chronicle().map((e) => ({
      tick: e.tick,
      year: e.year,
      month: e.month,
      decision: e.decision,
      type: e.type,
      reasons: [...e.reasons],
      source: 'council' as const,
    }));
    const disasters = this.sim.disasterEvents().map((e) => ({
      tick: e.tick,
      year: Math.floor(e.tick / TICKS_PER_YEAR),
      month: 0,
      decision: e.description,
      type: 'disaster' as const,
      reasons: [],
      source: 'disaster' as const,
    }));
    let all = [...council, ...disasters].sort((a, b) => b.tick - a.tick);
    if (this.chronicleFilter === 'council') {
      all = all.filter((e) => e.source === 'council');
    } else if (this.chronicleFilter === 'disaster') {
      all = all.filter((e) => e.source === 'disaster');
    }
    return all;
  }

  /** Click-to-jump: centre the chronicle focus on a tick. */
  jumpTo(tick: number): void {
    this.focusTick = tick;
  }

  getFocusTick(): number | null {
    return this.focusTick;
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
    this.renderRegions();
    return root;
  }

  /** Unmount the observer UI and clear the rendered shell regions. */
  unmount(): void {
    if (!this.root) {
      return;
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

  private renderRegions(): void {
    this.renderInto('inspector', this.renderInspectorShell());
    this.renderInto('chronicle', this.renderChronicleShell());
    this.renderInto('overlays', this.renderOverlaysShell());
    this.renderInto('controls', this.renderControlsShell());
  }

  private renderInto(id: RegionId, html: string): void {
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
  // ---- shell regions ------------------------------------------------------

  private renderInspectorShell(): string {
    return [
      '<div class="observer-panel">',
      '<h2>Inspector</h2>',
      '<div class="observer-section" id="observer-inspector-detail">',
      '<p>Select a villager or tile to inspect.</p>',
      '</div>',
      '</div>',
    ].join('');
  }

  private renderChronicleShell(): string {
    return [
      '<div class="observer-panel">',
      '<h2>Chronicle</h2>',
      '<div class="observer-section" id="observer-chronicle-list">',
      this.renderChronicleList(),
      '</div>',
      '</div>',
    ].join('');
  }

  /** HTML for the current chronicle entries, newest first. Each decision is
   *  shown with its reason(s); an empty chronicle shows a placeholder. */
  private renderChronicleList(): string {
    const entries = this.chronicleEntries();
    if (entries.length === 0) {
      return '<p>No events yet.</p>';
    }
    return entries.map((e) => this.renderChronicleEntry(e)).join('');
  }

  private renderChronicleEntry(e: ChronicleViewEntry): string {
    const reasons = e.reasons
      .map((r) => `<div class="chronicle-reason">${this.escapeHtml(r)}</div>`)
      .join('');
    return [
      '<div class="chronicle-entry">',
      `<div class="chronicle-decision">${this.escapeHtml(e.decision)}</div>`,
      reasons,
      '</div>',
    ].join('');
  }

  /** Re-render the chronicle list from the current sim chronicle entries.
   *  The browser layer calls this after each tick so new council decisions
   *  stream into the chronicle view. Watch-only: no sim mutation here. */
  renderChronicle(): void {
    if (typeof document === 'undefined') return;
    const list = document.getElementById('observer-chronicle-list');
    if (!list) return;
    list.innerHTML = this.renderChronicleList();
  }

  private renderOverlaysShell(): string {
    const buttons = OVERLAY_IDS.map(
      (id) =>
        `<button type="button" data-overlay="${id}" aria-pressed="false">${id}</button>`,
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

  private renderControlsShell(): string {
    const speeds = SPEEDS.map(
      (s) => `<button type="button" data-speed="${s}">${s}×</button>`,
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
      '<button type="button" data-action="load">Load</button>',
      '</div>',
      '</div>',
    ].join('');
  }

  /** (Re-)render the inspector detail panel for the current selection. */
  private renderInspectorDetail(): void {
    if (typeof document === 'undefined') return;
    const detail = document.getElementById('observer-inspector-detail');
    if (!detail) return;
    const result = this.inspector();
    if (result.kind === 'villager' && result.villager) {
      const v = result.villager;
      detail.innerHTML = [
        `<h3>${this.escapeHtml(v.name)}</h3>`,
        `<p><b>Age:</b> ${v.ageYears} years (${v.ageDays} days)${v.dead ? ' — deceased' : ''}</p>`,
        `<p><b>Mother:</b> ${v.familyTree.mother?.name ?? '—'}</p>`,
        `<p><b>Father:</b> ${v.familyTree.father?.name ?? '—'}</p>`,
        `<p><b>Spouse:</b> ${v.familyTree.spouse?.name ?? '—'}</p>`,
        `<p><b>Children:</b> ${v.familyTree.children.map((c) => this.escapeHtml(c.name)).join(', ') || '—'}</p>`,
        `<p><b>Life:</b> ${v.lifeHistory.map((e) => `${e.tick}: ${e.event}`).join('; ') || '—'}</p>`,
      ].join('');
    } else if (result.kind === 'tile' && result.tile) {
      const t = result.tile;
      detail.innerHTML = `<p><b>Tile (${t.x}, ${t.y})</b> — ${t.terrain}, fertility ${t.fertility}, moisture ${t.moisture}</p>`;
    } else {
      detail.innerHTML = '<p>Select a villager or tile to inspect.</p>';
    }
  }

  private escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  // ---- derived detail builders --------------------------------------------


  private buildVillagerDetail(v: VillagerRecord): VillagerDetail {
    const all = this.sim.villagers();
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

  private buildTileDetail(t: Tile): TileDetail {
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
}

export { SPEEDS, OVERLAY_IDS, DEFAULT_SEED, TICKS_PER_YEAR };
