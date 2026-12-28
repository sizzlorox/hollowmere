/**
 * Collapsible side panels, so the observer panels stop hiding the world.
 *
 * Each of the inspector, chronicle, statistics and overlays panels folds to
 * its title bar and unfolds again: click the title, or press its key (I, C, S,
 * O). The page opens with statistics, chronicle and overlays folded so the map
 * is clear; the inspector stays open and unfolds itself when something new is
 * selected. A panel opened by the URL (?panel=statistics) is never folded.
 *
 * The folded set lives on <body data-collapsed="chronicle statistics ...">
 * and CSS does the folding, so the panels' own systems (which rewrite their
 * HTML) need no change.
 */

import type { Selection } from './types.js';
import { injectStyle } from './html.js';
import type { ObserverContext, ObserverSystem } from './observer-context.js';

export const COLLAPSIBLE_PANELS = ['inspector', 'chronicle', 'statistics', 'overlays'] as const;
export type PanelId = (typeof COLLAPSIBLE_PANELS)[number];

/** Folded when the page opens: everything but the inspector. */
const DEFAULT_COLLAPSED: readonly PanelId[] = ['chronicle', 'statistics', 'overlays'];

/** The key that folds or unfolds each panel (either case). */
const PANEL_KEYS: Readonly<Record<string, PanelId>> = {
  i: 'inspector',
  c: 'chronicle',
  s: 'statistics',
  o: 'overlays',
};

/** Text fields keep their keys: typing a seed must not fold panels. */
const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** The fields of a keydown event panelForKey reads. */
export interface PanelKeyEvent {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  target: unknown;
}

/** Which panel a key press toggles, or null when it is not a panel key, has a
 *  modifier (a browser shortcut) or was typed into a text field. */
export function panelForKey(evt: PanelKeyEvent): PanelId | null {
  if (evt.ctrlKey || evt.altKey || evt.metaKey) return null;
  const tag = (evt.target as { tagName?: unknown } | null)?.tagName;
  if (typeof tag === 'string' && TYPING_TAGS.has(tag)) return null;
  if ((evt.target as { isContentEditable?: unknown } | null)?.isContentEditable === true) return null;
  // Autofill dispatches keydown events with no key at all.
  if (typeof evt.key !== 'string') return null;
  const key = evt.key.toLowerCase();
  return Object.hasOwn(PANEL_KEYS, key) ? PANEL_KEYS[key]! : null;
}

/** Which panels are folded. */
export class PanelToggles {
  private readonly collapsed = new Set<PanelId>(DEFAULT_COLLAPSED);
  private lastSelection: string | null = null;

  isCollapsed(id: PanelId): boolean {
    return this.collapsed.has(id);
  }

  toggle(id: PanelId): void {
    if (!this.collapsed.delete(id)) this.collapsed.add(id);
  }

  /** The selection now shown: a new pick unfolds the inspector to show it. */
  selected(selection: Selection): void {
    const key = selection.kind === 'none' ? null : `${selection.kind}:${selection.id}:${selection.x}:${selection.y}`;
    if (key !== null && key !== this.lastSelection) this.collapsed.delete('inspector');
    this.lastSelection = key;
  }

  /** The <body data-collapsed> value: folded panel ids, space separated. */
  attr(): string {
    return COLLAPSIBLE_PANELS.filter((id) => this.collapsed.has(id)).join(' ');
  }
}

/** CSS folding each collapsed panel to its title bar (with its key and an
 *  arrow), unless the URL opened that panel. */
export function collapsedPanelCss(): string {
  const rules = COLLAPSIBLE_PANELS.map((id) => {
    const folded = `body[data-collapsed~="${id}"]:not([data-panel="${id}"]) #${id}`;
    const key = Object.keys(PANEL_KEYS)
      .find((k) => PANEL_KEYS[k] === id)!
      .toUpperCase();
    return [
      `#${id} .observer-panel > h2::after{content:" [${key}] \\25BE";color:#9a9078;font-weight:normal}`,
      `${folded} .observer-panel > :not(h2){display:none}`,
      `${folded}{width:auto;height:auto;max-height:none;overflow:hidden;padding-top:2px;padding-bottom:2px}`,
      `${folded} .observer-panel{padding:0}`,
      `${folded} .observer-panel > h2{margin:2px 0}`,
      `${folded} .observer-panel > h2::after{content:" [${key}] \\25B8"}`,
    ].join('\n');
  });
  return [`.shell .observer-panel > h2{cursor:pointer;user-select:none}`, ...rules].join('\n');
}

/** Wires the toggles to the page: body attribute, title clicks and keys. */
export class PanelToggleSystem implements ObserverSystem {
  readonly name = 'panels';
  private readonly toggles = new PanelToggles();
  private readonly cleanups: Array<() => void> = [];

  onMount(_ctx: ObserverContext): void {
    if (typeof document === 'undefined') return;
    injectStyle('observer-panels-style', collapsedPanelCss());
    this.apply();
    for (const id of COLLAPSIBLE_PANELS) {
      const container = document.getElementById(id);
      if (typeof container?.addEventListener !== 'function') continue;
      // Delegated: the panel's own system rewrites its HTML, title included.
      const onClick = (evt: Event): void => {
        const title = (evt.target as Element | null)?.closest?.('.observer-panel > h2');
        if (!title || !container.contains(title)) return;
        this.toggle(id);
      };
      container.addEventListener('click', onClick);
      this.cleanups.push(() => container.removeEventListener('click', onClick));
    }
    if (typeof window === 'undefined') return;
    const onKey = (evt: KeyboardEvent): void => {
      const id = panelForKey(evt);
      if (id) this.toggle(id);
    };
    window.addEventListener('keydown', onKey);
    this.cleanups.push(() => window.removeEventListener('keydown', onKey));
  }

  onUnmount(_ctx: ObserverContext): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    const data = bodyData();
    if (data) delete data.collapsed;
  }

  render(ctx: ObserverContext): void {
    this.toggles.selected(ctx.selection);
    this.apply();
  }

  private toggle(id: PanelId): void {
    // The URL opened this panel: fold it for real from now on.
    const data = bodyData();
    if (data?.panel === id) {
      delete data.panel;
      if (this.toggles.isCollapsed(id)) return this.apply();
    }
    this.toggles.toggle(id);
    this.apply();
  }

  private apply(): void {
    const data = bodyData();
    if (data) data.collapsed = this.toggles.attr();
  }
}

/** <body>'s data attributes; null without a DOM (or in the test mini DOM). */
function bodyData(): DOMStringMap | null {
  if (typeof document === 'undefined') return null;
  return document.body?.dataset ?? null;
}
