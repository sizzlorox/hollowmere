/**
 * Overlay toggles and the control bar: speed (pause, 1×–100×; the worker's
 * clock paces ticks, see worker/pacing.ts), seed entry and New World, Save to
 * a downloadable file and Load from one (versioned gzipped JSON, see
 * worker/save.ts), and the debug disaster menu (debug-menu.ts, ?debug=1 only).
 */
import type { ObserverContext, ObserverSystem } from './observer-context.js';
import { DEFAULT_SEED, OVERLAY_IDS, SPEEDS, type OverlayId, type Speed } from './types.js';
import { injectStyle } from './html.js';
import { publishBottom } from './layout.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import { realSecondsPerGameDay } from '../worker/pacing.js';
import { DEBUG_DISASTERS, debugMenuHtml, disasterFromClick } from './debug-menu.js';

// ---- overlays --------------------------------------------------------------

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

// ---- save / load / seed (pure, testable without a DOM) --------------------

/** Largest seed the field accepts (worldgen seeds are 32-bit). */
const MAX_SEED = 0xffffffff;

/** Parse the seed field: a non-negative integer, or null when it is not one. */
export function parseSeed(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= MAX_SEED ? n : null;
}

/** Download name for a save: seed and game day, so files sort and identify. */
export function saveFileName(seed: number, tickCount: number): string {
  return `hollowmere-seed${seed}-day${Math.floor(tickCount / TICKS_PER_DAY)}.save`;
}

/** Hands a finished save to the user. */
export type Download = (name: string, bytes: Uint8Array) => void;

/** Browser download: a Blob behind a temporary <a download> link. */
export const browserDownload: Download = (name, bytes) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

/** Save the full world (versioned gzipped JSON from the worker) and hand it
 *  to `download`. Returns the file name. */
export async function saveToFile(
  source: { saveWorld(): Promise<Uint8Array>; tickCount(): number },
  seed: number,
  download: Download = browserDownload,
): Promise<string> {
  const bytes = await source.saveWorld();
  if (bytes.byteLength === 0) throw new Error('save: the sim worker is not running');
  const name = saveFileName(seed, source.tickCount());
  download(name, bytes);
  return name;
}

/** Load a save file (or its bytes) back into the worker. Rejects, leaving the
 *  world untouched, when the file is corrupt or of another save version. */
export async function loadFromFile(
  target: { loadWorld(bytes: Uint8Array | ArrayBuffer): Promise<void> },
  file: Blob | Uint8Array,
): Promise<void> {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  await target.loadWorld(bytes);
}

// ---- the control bar -------------------------------------------------------

function speedLabel(s: Speed): string {
  return s === 0 ? '❚❚' : `${s}×`;
}

/** The running speed as the control bar shows it: the multiplier and the real
 *  time one game day takes ("1× · a day in 360 s"), or "Paused". */
export function speedReadout(s: Speed): string {
  if (s === 0) return 'Paused';
  const seconds = Number(realSecondsPerGameDay(s).toPrecision(2));
  return `${s}× · a day in ${seconds} s`;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Current text of the seed field, so a re-render keeps what was typed. */
function typedSeed(): string | null {
  if (typeof document === 'undefined') return null;
  const input = document.getElementById('observer-seed') as HTMLInputElement | null;
  return typeof input?.value === 'string' ? input.value : null;
}

/** The control bar: a one-row strip of speeds, the readout and a World toggle;
 *  the seed field, New world, Save and Load fold behind the toggle (open
 *  while `worldOpen`, or while a status line reports on them). */
export function controlsShellHtml(
  ctx: Pick<ObserverContext, 'getSpeed' | 'sim'>,
  status: string,
  worldOpen: boolean,
): string {
  const current = ctx.getSpeed();
  const speeds = SPEEDS.map(
    (s) =>
      `<button type="button" data-speed="${s}" aria-pressed="${current === s}" title="${s === 0 ? 'Pause' : `${s}× speed`}">${speedLabel(s)}</button>`,
  ).join('');
  const seed = typedSeed() ?? String(ctx.sim.seed?.() ?? DEFAULT_SEED);
  const open = worldOpen || status !== '';
  return [
    '<div class="observer-panel control-bar">',
    '<h2>Controls</h2>',
    '<div class="control-row">',
    `<div class="observer-section" id="observer-speed-list" role="group" aria-label="Speed">${speeds}<span id="observer-speed-readout" class="speed-readout" aria-live="polite">${speedReadout(current)}</span></div>`,
    `<button type="button" data-action="world" aria-expanded="${open}" title="Seed, new world, save and load">World ${open ? '▾' : '▸'}</button>`,
    '</div>',
    `<div class="observer-section control-row" id="observer-action-buttons"${open ? '' : ' hidden'}>`,
    `<label>Seed <input type="text" inputmode="numeric" id="observer-seed" value="${escapeAttr(seed)}" size="9" /></label>`,
    '<button type="button" data-action="new-world">New world</button>',
    '<button type="button" data-action="save">Save</button>',
    '<button type="button" data-action="load">Load</button>',
    '<input type="file" id="observer-load-file" accept=".save,.gz,application/gzip" hidden />',
    '</div>',
    debugMenuHtml(),
    status ? `<div class="observer-section control-status" role="status">${escapeAttr(status)}</div>` : '',
    '</div>',
  ].join('');
}

/** A compact strip in the top-left corner under the HUD, clear of the canvas
 *  centre where follow mode keeps the watched villager (layout.ts
 *  centreRegion); it used to sit top centre over the town. */
const CONTROLS_STYLE = `
.shell.controls{position:fixed;top:62px;left:8px;width:max-content;max-width:calc(50% - 24px);z-index:7;background:rgba(20,18,14,.9);color:#e8e0cc;font:12px monospace;padding:3px 6px;border:1px solid #5a4e3a;border-radius:4px}
.shell.controls .control-bar{display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.shell.controls .control-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.shell.controls .control-bar .observer-section[hidden]{display:none}
.shell.controls h2{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);margin:0}
.shell.controls .observer-section{display:flex;align-items:center;gap:3px}
.shell.controls button{font:12px monospace;min-width:34px;background:#3a3328;color:#e8e0cc;border:1px solid #5a4e3a;border-radius:3px;padding:2px 6px;cursor:pointer}
.shell.controls button:hover{background:#4a4234}
.shell.controls button[aria-pressed=true]{background:#7a6a3e;color:#fff;border-color:#b09a5a}
.shell.controls input[type=text]{font:12px monospace;background:#14120e;color:#e8e0cc;border:1px solid #5a4e3a;border-radius:3px;padding:2px 4px}
.shell.controls .debug-menu{flex-wrap:wrap;border-top:1px solid #7a3a2a;padding-top:4px}
.shell.controls .debug-menu .debug-label{color:#e07a5a}
.shell.controls .debug-menu button{background:#4a2a20;border-color:#7a3a2a}
.shell.controls .control-status{color:#c8b88a}
.shell.controls .speed-readout{margin-left:6px;color:#c8b88a;white-space:nowrap}
`;

/** Renders the control bar and wires its clicks (delegated on #controls so
 *  they survive innerHTML re-renders). */
export class ControlsSystem implements ObserverSystem {
  readonly name = 'controls';
  /** Last action's outcome, shown in the bar ("Saved …", "Load failed: …"). */
  private status = '';
  /** Whether the World toggle has the seed / New world / Save / Load row open. */
  private worldOpen = false;

  onMount(ctx: ObserverContext): void {
    injectStyle('observer-controls-style', CONTROLS_STYLE);
    this.render(ctx);
    this.wire(ctx);
    // The full statistics panel starts below the bar, however tall it grows.
    const bar = typeof document === 'undefined' ? null : document.getElementById('controls');
    const root = typeof document === 'undefined' ? undefined : document.documentElement;
    if (bar && root?.style && typeof bar.getBoundingClientRect === 'function')
      publishBottom(bar, '--controls-bottom', root);
  }

  render(ctx: ObserverContext): void {
    ctx.renderRegion('controls', controlsShellHtml(ctx, this.status, this.worldOpen));
  }

  private report(ctx: ObserverContext, status: string): void {
    this.status = status;
    this.render(ctx);
  }

  /** A no-op without a real addEventListener (the vitest DOM shim). */
  private wire(ctx: ObserverContext): void {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('controls');
    if (!container || typeof container.addEventListener !== 'function') return;
    container.addEventListener('click', (evt: MouseEvent) => void this.onClick(ctx, evt.target as Element));
    container.addEventListener('change', (evt: Event) => void this.onFileChosen(ctx, evt.target as HTMLInputElement));
    container.addEventListener('keydown', (evt: KeyboardEvent) => {
      if (evt.key === 'Enter' && (evt.target as Element).id === 'observer-seed') this.newWorld(ctx);
    });
  }

  /** Replace whatever was typed in the seed field with the seed now running
   *  (a loaded save brings its own seed). */
  private showRunningSeed(ctx: ObserverContext): void {
    const input = document.getElementById('observer-seed') as HTMLInputElement | null;
    if (input) input.value = String(ctx.sim.seed?.() ?? DEFAULT_SEED);
  }

  private newWorld(ctx: ObserverContext): void {
    const raw = typedSeed() ?? '';
    const seed = parseSeed(raw);
    if (seed === null) {
      this.report(ctx, `Seed must be a whole number 0..${MAX_SEED}, not "${raw}"`);
      return;
    }
    ctx.newWorld(seed);
    this.report(ctx, `New world, seed ${seed}`);
  }

  private async onClick(ctx: ObserverContext, target: Element): Promise<void> {
    const speedBtn = target.closest('button[data-speed]');
    if (speedBtn) {
      const level = Number(speedBtn.getAttribute('data-speed')) as Speed;
      if (!SPEEDS.includes(level)) return;
      ctx.setSpeed(level);
      this.render(ctx);
      return;
    }
    const disaster = disasterFromClick(target);
    if (disaster) {
      ctx.debugTriggerDisaster(disaster);
      const label = DEBUG_DISASTERS.find((d) => d.type === disaster)?.label ?? disaster;
      this.report(ctx, `Debug: spawned ${label}`);
      return;
    }
    const action = target.closest('button[data-action]')?.getAttribute('data-action');
    if (action === 'world') {
      // Folding also clears the last status, which otherwise holds the row open.
      const open = this.worldOpen || this.status !== '';
      this.worldOpen = !open;
      this.status = '';
      this.render(ctx);
    } else if (action === 'new-world') {
      this.newWorld(ctx);
    } else if (action === 'save') {
      try {
        const name = await saveToFile(ctx, ctx.sim.seed?.() ?? DEFAULT_SEED);
        this.report(ctx, `Saved ${name}`);
      } catch (err) {
        this.report(ctx, `Save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (action === 'load') {
      (document.getElementById('observer-load-file') as HTMLInputElement | null)?.click();
    }
  }

  private async onFileChosen(ctx: ObserverContext, input: HTMLInputElement): Promise<void> {
    if (input.id !== 'observer-load-file') return;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    try {
      await loadFromFile(ctx, file);
      this.showRunningSeed(ctx);
      this.report(ctx, `Loaded ${file.name}`);
    } catch (err) {
      this.report(ctx, `Load failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** The overlays panel floats at the top left, under the control strip however
 *  tall it grows (publishBottom keeps --controls-bottom on it). */
const OVERLAYS_STYLE = `
.shell.overlays{position:fixed;left:8px;top:calc(var(--controls-bottom, 96px) + 6px);z-index:5;background:rgba(20,18,14,.88);color:#e8e0cc;font:12px monospace;padding:4px 8px 6px;border:1px solid #5a4e3a;border-radius:4px}
.shell.overlays h2{font-size:12px;margin:2px 0 4px}
.shell.overlays #observer-overlay-list{display:flex;flex-direction:column;gap:2px}
.shell.overlays button{font:11px monospace;text-align:left;background:#3a3328;color:#e8e0cc;border:1px solid #5a4e3a;border-radius:3px;cursor:pointer}
.shell.overlays button[aria-pressed=true]{background:#7a6a3e;color:#fff}
`;

/** Renders the overlay buttons and wires their click behaviour. */
export class OverlaySystem implements ObserverSystem {
  readonly name = 'overlays';
  onMount(ctx: ObserverContext): void {
    injectStyle('observer-overlays-style', OVERLAYS_STYLE);
    ctx.renderRegion('overlays', renderOverlaysShell(ctx));
    wireOverlayClicks(ctx);
  }
  render(ctx: ObserverContext): void {
    ctx.renderRegion('overlays', renderOverlaysShell(ctx));
  }
}
