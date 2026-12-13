import { describe, it, expect } from 'vitest';
import { findOverlaps, largestClearRect, measureLayout, publishBottom, LAYOUT_IDS, type Box, type Rect } from '../src/ui/layout.js';

const box = (id: string, left: number, top: number, right: number, bottom: number): Box => ({
  id,
  rect: { left, top, right, bottom },
});

describe('findOverlaps', () => {
  it('reports the speed bar covering the statistics panel, with the shared area', () => {
    // The 24-final bug 3 geometry: toolbar 78..112 over a panel starting at 100.
    const out = findOverlaps([box('controls', 380, 78, 900, 112), box('statistics', 8, 100, 940, 712)]);
    expect(out).toEqual([{ a: 'controls', b: 'statistics', rect: { left: 380, top: 100, right: 900, bottom: 112 } }]);
  });

  it('reports the HUD running under the inspector', () => {
    const out = findOverlaps([box('hud', 10, 10, 1270, 60), box('inspector', 950, 56, 1272, 700)]);
    expect(out.map((o) => [o.a, o.b])).toEqual([['hud', 'inspector']]);
  });

  it('treats boxes that only touch edges as clear', () => {
    expect(findOverlaps([box('hud', 10, 10, 1270, 56), box('inspector', 950, 56, 1272, 700)])).toEqual([]);
    expect(findOverlaps([box('a', 0, 0, 10, 10), box('b', 10, 0, 20, 10)])).toEqual([]);
  });

  it('checks every pair, not just neighbours', () => {
    const out = findOverlaps([box('a', 0, 0, 100, 100), box('b', 200, 200, 300, 300), box('c', 50, 50, 250, 250)]);
    expect(out.map((o) => `${o.a}/${o.b}`)).toEqual(['a/c', 'b/c']);
  });
});

describe('largestClearRect', () => {
  const area = (r: Rect): number => (r.right - r.left) * (r.bottom - r.top);

  it('is the whole screen when nothing covers it', () => {
    expect(largestClearRect(1280, 800, [])).toEqual({ left: 0, top: 0, right: 1280, bottom: 800 });
  });

  it('starts below a full-width HUD strip', () => {
    expect(largestClearRect(1280, 800, [box('hud', 10, 10, 1270, 56)])).toEqual({ left: 0, top: 56, right: 1280, bottom: 800 });
  });

  it('avoids every panel of the 1280x800 page and is the biggest such rectangle', () => {
    const boxes = [
      box('hud', 10, 10, 1270, 56),
      box('controls', 352, 78, 928, 112),
      box('overlays', 8, 84, 150, 262),
      box('inspector', 950, 62, 1272, 400),
      box('chronicle', 8, 470, 450, 792),
      box('statistics', 460, 486, 940, 792),
    ];
    const clear = largestClearRect(1280, 800, boxes);
    expect(findOverlaps([...boxes, { id: 'clear', rect: clear }])).toEqual(findOverlaps(boxes));
    // The map between the overlays and inspector, under the controls, above
    // the bottom panels: 800 x 358.
    expect(clear).toEqual({ left: 150, top: 112, right: 950, bottom: 470 });
    expect(area(clear)).toBeGreaterThan(area({ left: 0, top: 262, right: 950, bottom: 470 }));
  });

  it('ignores boxes off the screen', () => {
    expect(largestClearRect(100, 100, [box('far', 200, 200, 300, 300)])).toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
  });
});

describe('publishBottom', () => {
  it('publishes the element bottom edge as a CSS variable and follows resizes', () => {
    let bottom = 110;
    const el = { getBoundingClientRect: () => ({ left: 0, top: 78, right: 500, bottom, width: 500, height: bottom - 78 }) };
    const vars: Record<string, string> = {};
    const root = { style: { setProperty: (k: string, v: string) => void (vars[k] = v) } };
    let onResize: () => void = () => {};
    const observe = (_el: unknown, cb: () => void) => void (onResize = cb);
    publishBottom(el, '--controls-bottom', root, observe);
    expect(vars['--controls-bottom']).toBe('110px');
    bottom = 139; // the debug menu row or a status line made the bar taller
    onResize();
    expect(vars['--controls-bottom']).toBe('139px');
  });
});

describe('measureLayout', () => {
  type FakeEl = { getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number } };
  const el = (left: number, top: number, w: number, h: number): FakeEl => ({
    getBoundingClientRect: () => ({ left, top, right: left + w, bottom: top + h, width: w, height: h }),
  });

  it('measures every on-screen element and skips missing or hidden ones', () => {
    const els: Record<string, FakeEl> = {
      hud: el(10, 10, 1260, 44),
      inspector: el(950, 60, 322, 300),
      statistics: el(460, 400, 480, 0), // display:none / :empty: zero size
    };
    const doc = { getElementById: (id: string) => els[id] ?? null };
    const boxes = measureLayout(doc);
    expect(boxes.map((b) => b.id)).toEqual(['hud', 'inspector']);
    expect(boxes[0]!.rect).toEqual({ left: 10, top: 10, right: 1270, bottom: 54 });
  });

  it('covers the HUD and every observer panel', () => {
    expect([...LAYOUT_IDS].sort()).toEqual(['chronicle', 'controls', 'hud', 'inspector', 'overlays', 'statistics']);
  });
});
