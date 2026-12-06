/**
 * Overlay toggles and the controls panel (speed, new world, save/load, debug
 * disaster menu). Moved out of observer.ts. One fix on the way: speed buttons
 * parse data-speed as a number (the string never matched SPEEDS before).
 */
import type { DisasterType } from '../sim/disasters.js';
import type { ObserverContext, ObserverSystem } from './observer-context.js';
import { OVERLAY_IDS, SPEEDS, type OverlayId, type Speed } from './types.js';
import { injectStyle } from './html.js';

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
  const types = DISASTER_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('');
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

/** Delegate speed and action clicks so they survive innerHTML re-renders. A
 *  no-op in environments without a real addEventListener. */
function wireControlClicks(ctx: ObserverContext): void {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('controls');
  if (!container || typeof container.addEventListener !== 'function') return;
  container.addEventListener('click', async (evt: MouseEvent): Promise<void> => {
    const btn = (evt.target as Element).closest('button[data-speed], button[data-action]');
    if (!btn) return;
    const speed = btn.getAttribute('data-speed');
    if (speed !== null) {
      const level = Number(speed) as Speed;
      if (!SPEEDS.includes(level)) return;
      ctx.setSpeed(level);
      ctx.renderRegion('controls', renderControlsShell(ctx));
      return;
    }
    const action = btn.getAttribute('data-action');
    if (action === 'new-world') {
      ctx.newWorld();
    } else if (action === 'save') {
      await ctx.saveWorld();
    } else if (action === 'load') {
      const input = document.getElementById('observer-load-file') as HTMLInputElement | null;
      const file = input?.files?.[0];
      if (!file) return;
      await ctx.loadWorld(new Uint8Array(await file.arrayBuffer()));
    } else if (action === 'disaster') {
      const select = document.getElementById('observer-disaster-type') as HTMLSelectElement | null;
      ctx.debugTriggerDisaster((select?.value as DisasterType) ?? 'fire');
    } else {
      return;
    }
    ctx.renderRegion('controls', renderControlsShell(ctx));
  });
}

/** The overlays panel floats at the top left, under the debug text. */
const OVERLAYS_STYLE = `
.shell.overlays{position:fixed;left:8px;top:84px;z-index:5;background:rgba(20,18,14,.88);color:#e8e0cc;font:12px monospace;padding:4px 8px 6px;border:1px solid #5a4e3a;border-radius:4px}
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

/** Renders the speed and world-action buttons and wires their click behaviour. */
export class ControlsSystem implements ObserverSystem {
  readonly name = 'controls';
  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('controls', renderControlsShell(ctx));
    wireControlClicks(ctx);
  }
  render(ctx: ObserverContext): void {
    ctx.renderRegion('controls', renderControlsShell(ctx));
  }
}
