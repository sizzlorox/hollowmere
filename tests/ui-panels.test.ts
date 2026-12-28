import { describe, it, expect } from 'vitest';
import { PanelToggles, collapsedPanelCss, panelForKey } from '../src/ui/panels.js';

describe('PanelToggles', () => {
  it('opens with statistics, chronicle and overlays folded and the inspector open', () => {
    const t = new PanelToggles();
    expect(t.isCollapsed('statistics')).toBe(true);
    expect(t.isCollapsed('chronicle')).toBe(true);
    expect(t.isCollapsed('overlays')).toBe(true);
    expect(t.isCollapsed('inspector')).toBe(false);
    expect(t.attr().split(' ').sort()).toEqual(['chronicle', 'overlays', 'statistics']);
  });

  it('toggles one panel at a time, back and forth', () => {
    const t = new PanelToggles();
    t.toggle('chronicle');
    expect(t.isCollapsed('chronicle')).toBe(false);
    expect(t.isCollapsed('statistics')).toBe(true);
    expect(t.attr().split(' ').sort()).toEqual(['overlays', 'statistics']);
    t.toggle('chronicle');
    expect(t.isCollapsed('chronicle')).toBe(true);
    t.toggle('inspector');
    expect(t.attr().split(' ')).toContain('inspector');
  });

  it('unfolds the inspector when something new is selected, not on every redraw', () => {
    const t = new PanelToggles();
    t.toggle('inspector');
    t.selected({ kind: 'none', id: null, x: null, y: null });
    expect(t.isCollapsed('inspector')).toBe(true);
    t.selected({ kind: 'villager', id: 3, x: null, y: null });
    expect(t.isCollapsed('inspector')).toBe(false);
    // The user folds it again while the same villager stays selected: it stays folded.
    t.toggle('inspector');
    t.selected({ kind: 'villager', id: 3, x: null, y: null });
    expect(t.isCollapsed('inspector')).toBe(true);
    t.selected({ kind: 'building', id: 3, x: null, y: null });
    expect(t.isCollapsed('inspector')).toBe(false);
  });
});

describe('panelForKey', () => {
  const key = (
    k: string,
    extra: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; tag: string }> = {},
  ) => ({
    key: k,
    ctrlKey: extra.ctrlKey ?? false,
    altKey: extra.altKey ?? false,
    metaKey: extra.metaKey ?? false,
    target: extra.tag ? { tagName: extra.tag } : null,
  });

  it('maps I, C, S, O to the inspector, chronicle, statistics and overlays', () => {
    expect(panelForKey(key('i'))).toBe('inspector');
    expect(panelForKey(key('C'))).toBe('chronicle');
    expect(panelForKey(key('s'))).toBe('statistics');
    expect(panelForKey(key('o'))).toBe('overlays');
  });

  it('leaves other keys, shortcuts and typing in a text field alone', () => {
    expect(panelForKey(key('f'))).toBeNull();
    expect(panelForKey(key('s', { ctrlKey: true }))).toBeNull();
    expect(panelForKey(key('c', { metaKey: true }))).toBeNull();
    expect(panelForKey(key('s', { tag: 'INPUT' }))).toBeNull();
    expect(panelForKey(key('o', { tag: 'TEXTAREA' }))).toBeNull();
    expect(panelForKey(key('o', { tag: 'BUTTON' }))).toBe('overlays');
  });
});

describe('panelForKey with odd key events', () => {
  const base = { ctrlKey: false, altKey: false, metaKey: false, target: null };
  it('ignores a keydown that has no key (browser autofill dispatches these)', () => {
    expect(panelForKey({ ...base, key: undefined as unknown as string })).toBeNull();
  });
  it('ignores keys typed into a contenteditable element', () => {
    expect(panelForKey({ ...base, key: 'c', target: { tagName: 'DIV', isContentEditable: true } })).toBeNull();
  });
  it('does not map inherited object property names to a panel', () => {
    expect(panelForKey({ ...base, key: 'constructor' })).toBeNull();
  });
});

describe('collapsedPanelCss', () => {
  it('folds each panel to its title only while collapsed and not opened by ?panel=', () => {
    const css = collapsedPanelCss();
    for (const id of ['inspector', 'chronicle', 'statistics', 'overlays']) {
      expect(css).toContain(
        `body[data-collapsed~="${id}"]:not([data-panel="${id}"]) #${id} .observer-panel > :not(h2)`,
      );
    }
  });
});
