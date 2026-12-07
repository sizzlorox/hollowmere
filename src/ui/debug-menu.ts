/**
 * The debug disaster menu: the only god power, for testing. Hidden in normal
 * mode; rendered into the controls panel only when the page URL carries
 * `?debug=1`. Each button calls the worker's existing triggerDisaster.
 */
import type { DisasterType } from '../sim/disasters.js';

/** The disasters the menu can spawn (BRIEF: fire, disease, storm, flood, cold
 *  snap, wolf attack, blight), in menu order. */
export const DEBUG_DISASTERS: ReadonlyArray<{ readonly type: DisasterType; readonly label: string }> = [
  { type: 'fire', label: 'Fire' },
  { type: 'disease', label: 'Disease' },
  { type: 'storm', label: 'Storm' },
  { type: 'flood', label: 'Flood' },
  { type: 'cold', label: 'Cold snap' },
  { type: 'wolf', label: 'Wolf attack' },
  { type: 'blight', label: 'Blight' },
];

/** True only for `debug=1`. `debug=<overlay list>` turns on debug overlays
 *  (url-params.ts) but is not debug mode. */
export function isDebugMode(search: string): boolean {
  return new URLSearchParams(search).get('debug') === '1';
}

/** Debug mode for the current page; false where there is no page (Node). */
export function pageInDebugMode(): boolean {
  const loc = (globalThis as { location?: { search?: string } }).location;
  return typeof loc?.search === 'string' && isDebugMode(loc.search);
}

/** The menu markup, or '' outside debug mode so normal mode has no trace of it. */
export function debugMenuHtml(debug: boolean = pageInDebugMode()): string {
  if (!debug) return '';
  const buttons = DEBUG_DISASTERS.map(
    (d) => `<button type="button" data-disaster="${d.type}">${d.label}</button>`,
  ).join('');
  return [
    '<div class="observer-section debug-menu" id="observer-debug-menu">',
    '<span class="debug-label">Debug: spawn</span>',
    buttons,
    '</div>',
  ].join('');
}

/** The disaster a clicked element asks for, or null when it is not a menu
 *  button or the page is not in debug mode (no god power in normal mode, even
 *  from hand-made markup). */
export function disasterFromClick(target: Element, debug: boolean = pageInDebugMode()): DisasterType | null {
  if (!debug) return null;
  const btn = target.closest('button[data-disaster]');
  const type = btn?.getAttribute('data-disaster');
  return DEBUG_DISASTERS.find((d) => d.type === type)?.type ?? null;
}
