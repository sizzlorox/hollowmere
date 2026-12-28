import { describe, it, expect } from 'vitest';
import {
  debugMenuProblems,
  isConsoleProblem,
  panelCheckProblems,
  type DebugMenuSnapshot,
  type PanelSnapshot,
} from '../scripts/panel-check.js';
import { OVERLAY_IDS } from '../src/ui/types.js';
import { BRIEF_CHARTS } from '../src/ui/statistics.js';

const EXPECT = { overlayIds: OVERLAY_IDS, briefCharts: BRIEF_CHARTS };

/** A session where every panel opened and showed real content. */
function good(): PanelSnapshot {
  return {
    label: 'spring',
    consoleErrors: [],
    canvasShare: 0.9,
    folded: { overlays: false, chronicle: false, statistics: false, inspector: false },
    overlayButtons: [...OVERLAY_IDS],
    overlaysDrawn: Object.fromEntries(OVERLAY_IDS.map((id) => [id, 900])),
    chronicle: { entries: 12, jump: { entry: 'Alden is born', expected: 'villager:9', marker: 'villager:9' } },
    charts: BRIEF_CHARTS.map((id) => ({ id, marks: 5, noData: false })),
    overlaps: [],
  };
}

describe('isConsoleProblem', () => {
  it('counts app errors and warnings, including library deprecations', () => {
    expect(isConsoleProblem('error', 'TypeError: x is undefined')).toBe(true);
    expect(isConsoleProblem('warning', '    at buildPlaceholderAtlas (atlas.ts:553:11)')).toBe(true);
    expect(isConsoleProblem('startGroupCollapsed', '%cPixiJS Deprecation Warning: Texture.baseTexture')).toBe(true);
  });

  it('ignores logs and the GPU-stall notes the harness readback itself causes', () => {
    expect(isConsoleProblem('log', 'sim ready')).toBe(false);
    expect(
      isConsoleProblem(
        'warning',
        '[.WebGL-0x48]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels',
      ),
    ).toBe(false);
    expect(isConsoleProblem('warning', '[.WebGL-0x48]GL Driver Message (OpenGL, Error): INVALID_OPERATION')).toBe(true);
  });
});

describe('panelCheckProblems', () => {
  it('passes a session where every panel shows real content', () => {
    expect(panelCheckProblems(good(), EXPECT)).toEqual([]);
  });

  it('fails on console errors and a blank canvas', () => {
    const s = { ...good(), consoleErrors: ['TypeError: x is undefined'], canvasShare: 0.02 };
    const p = panelCheckProblems(s, EXPECT);
    expect(p.some((m) => m.includes('TypeError: x is undefined'))).toBe(true);
    expect(p.some((m) => m.includes('canvas'))).toBe(true);
  });

  it('fails when a panel stays folded after its key', () => {
    const s = { ...good(), folded: { ...good().folded, chronicle: true } };
    expect(panelCheckProblems(s, EXPECT)).toEqual(['spring: chronicle panel is still folded after its key press']);
  });

  it('fails when an overlay button is missing or the overlay tinted no tile', () => {
    const drawn = { ...good().overlaysDrawn, disease: 0 };
    delete (drawn as Record<string, number>).councilSiteScoring;
    const s = { ...good(), overlayButtons: OVERLAY_IDS.filter((id) => id !== 'jobDemand'), overlaysDrawn: drawn };
    const p = panelCheckProblems(s, EXPECT);
    expect(p).toContain('spring: overlays panel has no jobDemand button');
    expect(p).toContain('spring: overlay disease drew on 0 tiles');
    expect(p).toContain('spring: overlay councilSiteScoring never drew');
  });

  it('fails an empty chronicle and a jump that did not select the entry subject', () => {
    const empty = panelCheckProblems({ ...good(), chronicle: { entries: 0, jump: null } }, EXPECT);
    expect(empty).toEqual(['spring: chronicle lists no entries']);
    const missed = panelCheckProblems(
      { ...good(), chronicle: { entries: 3, jump: { entry: 'X dies', expected: 'villager:4', marker: null } } },
      EXPECT,
    );
    expect(missed).toEqual(['spring: chronicle click on "X dies" should mark villager:4 on the canvas, marked none']);
  });

  it('fails a BRIEF chart that is missing, empty or "no data yet"', () => {
    const charts = good()
      .charts.filter((c) => c.id !== 'mood')
      .map((c) => (c.id === 'health' ? { ...c, marks: 0 } : c.id === 'temperature' ? { ...c, noData: true } : c));
    const p = panelCheckProblems({ ...good(), charts }, EXPECT);
    expect(p).toEqual([
      'spring: statistics chart health draws no data',
      'spring: statistics chart mood is missing',
      'spring: statistics chart temperature draws no data',
    ]);
  });

  it('passes a chart with no marks only when its headline is an honest zero', () => {
    const zero = good().charts.map((c) => (c.id === 'deaths-by-cause' ? { ...c, marks: 0, value: '0' } : c));
    expect(panelCheckProblems({ ...good(), charts: zero }, EXPECT)).toEqual([]);
    const blank = good().charts.map((c) => (c.id === 'deaths-by-cause' ? { ...c, marks: 0, value: '' } : c));
    expect(panelCheckProblems({ ...good(), charts: blank }, EXPECT)).toEqual([
      'spring: statistics chart deaths-by-cause draws no data',
    ]);
  });

  it('fails when panels cover each other or the HUD', () => {
    const s = { ...good(), overlaps: [{ a: 'hud', b: 'statistics', rect: { left: 0, top: 0, right: 10, bottom: 4 } }] };
    expect(panelCheckProblems(s, EXPECT)).toEqual(['spring: #hud overlaps #statistics over 10x4 px']);
  });
});

describe('debugMenuProblems', () => {
  const DISASTERS = ['fire', 'storm'];
  /** A ?debug=1 session where every spawn was confirmed and chronicled. */
  function ok(): DebugMenuSnapshot {
    return {
      normalModeMenu: false,
      buttons: [...DISASTERS],
      spawns: DISASTERS.map((type) => ({ type, status: `Debug: spawned ${type}`, chronicled: true })),
    };
  }

  it('passes when the menu is hidden in normal mode and every spawn is chronicled', () => {
    expect(debugMenuProblems(ok(), { disasters: DISASTERS })).toEqual([]);
  });

  it('fails a menu that shows in normal mode (no god powers)', () => {
    expect(debugMenuProblems({ ...ok(), normalModeMenu: true }, { disasters: DISASTERS })).toEqual([
      'debug menu: shown in normal mode, without ?debug=1',
    ]);
  });

  it('fails a missing disaster button and a spawn the chronicle never lists', () => {
    const s = {
      ...ok(),
      buttons: ['fire'],
      spawns: [{ type: 'fire', status: 'Debug: spawned Fire', chronicled: false }],
    };
    expect(debugMenuProblems(s, { disasters: DISASTERS })).toEqual([
      'debug menu: no storm button',
      'debug menu: spawned fire, but the chronicle disasters filter does not list it',
    ]);
  });

  it('fails a spawn the control bar did not confirm', () => {
    const s = { ...ok(), spawns: [{ type: 'fire', status: '', chronicled: true }, ok().spawns[1]!] };
    expect(debugMenuProblems(s, { disasters: DISASTERS })).toEqual([
      'debug menu: clicking fire did not report a spawn',
    ]);
  });
});
