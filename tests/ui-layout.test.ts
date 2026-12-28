import { describe, it, expect } from 'vitest';
import {
  centreRegion,
  findOverlaps,
  largestClearRect,
  measureLayout,
  panelsOverCentre,
  publishBottom,
  LAYOUT_IDS,
  type Box,
  type Rect,
} from '../src/ui/layout.js';
import { inspectorHtml } from '../src/ui/inspector.js';
import { controlsShellHtml } from '../src/ui/controls.js';
import type { SimBindings, VillagerAgentDetail } from '../src/ui/types.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';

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
    expect(largestClearRect(1280, 800, [box('hud', 10, 10, 1270, 56)])).toEqual({
      left: 0,
      top: 56,
      right: 1280,
      bottom: 800,
    });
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
    expect(largestClearRect(100, 100, [box('far', 200, 200, 300, 300)])).toEqual({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
    });
  });
});

describe('publishBottom', () => {
  it('publishes the element bottom edge as a CSS variable and follows resizes', () => {
    let bottom = 110;
    const el = {
      getBoundingClientRect: () => ({ left: 0, top: 78, right: 500, bottom, width: 500, height: bottom - 78 }),
    };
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
  type FakeEl = {
    getBoundingClientRect(): {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
  };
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

describe('panelsOverCentre: the followed villager and its work site stay in view', () => {
  it('the centre region is the middle half of the canvas', () => {
    expect(centreRegion(1280, 800)).toEqual({ left: 320, top: 200, right: 960, bottom: 600 });
  });

  it('names the top-centre speed bar and the wide inspector of the app-day495-work frames', () => {
    // Measured off app-day495-work-t30s.png (1280x800, Alden selected): the
    // speed bar sat top centre and the 322 px inspector ran from x 950.
    const boxes = [
      box('hud', 10, 10, 1270, 54),
      box('controls', 342, 78, 938, 112),
      box('inspector', 950, 62, 1272, 792),
      box('overlays', 8, 84, 130, 106),
    ];
    expect(panelsOverCentre(boxes, 1280, 800)).toEqual(['inspector']);
    // On a short canvas the centre band rises into the speed bar's row.
    expect(panelsOverCentre(boxes, 1280, 300)).toEqual(['controls', 'inspector']);
  });

  it('is clear when panels only touch the region edge or sit outside it', () => {
    expect(
      panelsOverCentre([box('inspector', 960, 62, 1272, 792), box('controls', 8, 62, 470, 200)], 1280, 800),
    ).toEqual([]);
  });
});

/** A villager with long Relationships, Memories and Life sections, as Alden in
 *  app-day495-work (seed 42, Y2 M5) whose Memories ran off the screen. */
function longVillagerSim(): SimBindings {
  const record = {
    id: 0,
    name: 'Alden',
    sex: 'male',
    ageDays: 19 * 360,
    dead: false,
    bornTick: 0,
    mother: null,
    father: null,
    spouse: 1,
    children: [],
    ageAtDeath: null,
  } as unknown as VillagerRecord;
  const spouse = { ...record, id: 1, name: 'Branwen', spouse: 0 } as unknown as VillagerRecord;
  const agent = {
    needs: [
      { id: 'hunger', value: 0.96 },
      { id: 'rest', value: 0.94 },
    ],
    diet: {
      caloriesPerDay: 900,
      foodDaysInStore: 1347,
      caloriesInStorePerHead: 516,
      variety: 6,
      foods: ['grain', 'milk'],
    },
    currentGoal: 'work',
    plan: ['work at job'],
    planStep: 0,
    home: 'woodenHouse #3',
    workplace: 'dairy',
    workProgress: 0.3,
    haulingTo: null,
    inventory: [],
    skills: { farming: 1 },
    traits: { diligence: 0.5 },
    relationships: Array.from({ length: 8 }, (_, i) => ({ name: `Friend${i}`, kind: 'acquaintance', affinity: 0.04 })),
    memories: Array.from({ length: 6 }, (_, i) => ({ tick: (490 - i * 60) * 1440, text: `Remembered thing ${i}` })),
  } as unknown as VillagerAgentDetail;
  const all = [record, spouse];
  return {
    villagers: () => all,
    villager: (id: number) => all.find((v) => v.id === id),
    villagerAgent: () => agent,
    townEvents: () => [],
  } as unknown as SimBindings;
}

describe('inspector folds its long sections', () => {
  const ctx = { sim: longVillagerSim(), selection: { kind: 'villager', id: 0, x: null, y: null } };
  const details = (html: string): { name: string; open: boolean }[] =>
    [...html.matchAll(/<details([^>]*)>/g)].map((m) => ({
      name: /data-section="([^"]+)"/.exec(m[1]!)?.[1] ?? '?',
      open: /\sopen(\s|$)/.test(m[1]!),
    }));

  it('opens with needs, goal, plan, work and carrying shown and the long sections folded', () => {
    const html = inspectorHtml(ctx);
    for (const shown of ['data-need="hunger"', 'Goal:', 'Plan:', 'Work:</b> dairy', 'Carrying:'])
      expect(html).toContain(shown);
    expect(
      details(html)
        .map((d) => d.name)
        .sort(),
    ).toEqual(['Family', 'Life', 'Memories', 'Relationships', 'Skills']);
    expect(details(html).filter((d) => d.open)).toEqual([]);
    // Folded, not dropped: the content is still there to unfold.
    expect(html).toContain('Remembered thing 5');
    expect(html).toContain('Friend7');
  });

  it("a builder's Work row reads its site's progress, anyone else's the next load", () => {
    expect(inspectorHtml(ctx)).toContain('Work:</b> dairy · next load 30.0%');
    const base = longVillagerSim();
    const builder = {
      ...base.villagerAgent!(0)!,
      workplace: 'woodenHouse',
      siteWork: 'under construction',
      workProgress: 0.459,
    };
    const html = inspectorHtml({ ...ctx, sim: { ...base, villagerAgent: () => builder } });
    expect(html).toContain('Work:</b> woodenHouse · under construction 45.9%');
    expect(html).not.toContain('next load');
    const fisher = {
      ...base.villagerAgent!(0)!,
      workplace: 'fisherHut',
      siteWork: null,
      gathering: 'fishing',
      workProgress: 0.4,
    };
    expect(inspectorHtml({ ...ctx, sim: { ...base, villagerAgent: () => fisher } })).toContain(
      'Work:</b> fisherHut · fishing 40.0%',
    );
  });

  it('keeps a section the user unfolded open across re-renders', () => {
    const html = inspectorHtml(ctx, new Set(['Memories']));
    expect(
      details(html)
        .filter((d) => d.open)
        .map((d) => d.name),
    ).toEqual(['Memories']);
  });
});

describe('control bar: a compact strip with the world actions folded', () => {
  const ctx = { getSpeed: () => 3, sim: { seed: () => 42 } } as unknown as Parameters<typeof controlsShellHtml>[0];
  const actionsHidden = (html: string): boolean => /id="observer-action-buttons"[^>]*\shidden/.test(html);

  it('shows the speeds and readout, and folds seed / New world / Save / Load behind a World toggle', () => {
    const html = controlsShellHtml(ctx, '', false);
    expect(html).toContain('data-speed="3" aria-pressed="true"');
    expect(html).toContain('3× · a day in 120 s');
    expect(html).toMatch(/data-action="world"[^>]*aria-expanded="false"/);
    expect(actionsHidden(html)).toBe(true);
    for (const a of ['new-world', 'save', 'load']) expect(html).toContain(`data-action="${a}"`);
  });

  it('unfolds the world actions when the toggle is open, and when there is a status to read', () => {
    const open = controlsShellHtml(ctx, '', true);
    expect(open).toMatch(/data-action="world"[^>]*aria-expanded="true"/);
    expect(actionsHidden(open)).toBe(false);
    const failed = controlsShellHtml(ctx, 'Load failed: bad file', false);
    expect(actionsHidden(failed)).toBe(false);
    expect(failed).toContain('Load failed: bad file');
  });
});
