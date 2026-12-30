/**
 * scripts/season-shots-plan.js: the shot list for `npm run season-shots` and
 * the zero-placeholder verdict. Season days are checked against the sim's own
 * GameClock, so a wrong calendar sum in the plan fails here.
 */
import { describe, expect, it } from 'vitest';
import {
  checkShots,
  openingShots,
  placeholderFailures,
  seasonShots,
  shotReport,
  shotSet,
  shotTable,
  spliceTable,
  TABLE_END,
  TABLE_START,
  type ShotResult,
} from '../scripts/season-shots-plan.js';
import { GameClock } from '../src/sim/clock.js';
import simData from '../data/tuning.js';

const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
const calendar = simData.calendar;

function seasonAt(day: number, hour: number): string {
  const clock = new GameClock(calendar);
  clock.ticks = day * calendar.ticksPerDay + (hour * calendar.ticksPerDay) / 24;
  return SEASONS[clock.season];
}

describe('seasonShots', () => {
  const shots = seasonShots(calendar);

  it('captures seed 42 at midday in each of the four seasons', () => {
    for (const season of SEASONS) {
      const shot = shots.find((s) => s.name === `season-${season.toLowerCase()}`);
      expect(shot, season).toBeDefined();
      expect(shot!.seed).toBe(42);
      expect(shot!.hour).toBe(12);
      expect(seasonAt(shot!.day, shot!.hour)).toBe(season);
    }
  });

  it('has a night shot after sunset and a zoomed working-villager shot', () => {
    const night = shots.find((s) => s.name === 'night')!;
    expect(night.hour === null || night.hour >= 22 || night.hour <= 2).toBe(true);
    const work = shots.find((s) => s.name === 'villagers-working')!;
    expect(work.select).toMatch(/^villager:\d+$/);
    expect(work.zoom).toBeGreaterThan(1);
  });

  it('opens each UI panel: inspector, chronicle, statistics and an overlay', () => {
    const panels = shots.map((s) => s.panel);
    for (const p of ['inspector', 'chronicle', 'statistics', 'overlays']) expect(panels).toContain(p);
    const overlay = shots.find((s) => s.panel === 'overlays')!;
    expect(overlay.debug).toBeTruthy();
    const inspector = shots.find((s) => s.panel === 'inspector')!;
    expect(inspector.select).toBeTruthy();
  });

  it('gives every shot a unique file name and a seed of 42', () => {
    const names = shots.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const s of shots) expect(s.seed).toBe(42);
  });
});

describe('openingShots', () => {
  const shots = openingShots(calendar);
  const hoursIn = (s: { day: number; hour: number }) => s.day * 24 + s.hour;

  it('starts at tick 0: day 0, hour 0', () => {
    expect(shots[0].day).toBe(0);
    expect(shots[0].hour).toBe(0);
  });

  it('stays inside the first week, in spring, in time order', () => {
    for (const s of shots) {
      expect(hoursIn(s), s.name).toBeLessThan(7 * 24);
      expect(seasonAt(s.day, s.hour), s.name).toBe('Spring');
    }
    for (let i = 1; i < shots.length; i++) expect(hoursIn(shots[i])).toBeGreaterThanOrEqual(hoursIn(shots[i - 1]));
    expect(hoursIn(shots[shots.length - 1])).toBeGreaterThanOrEqual(6 * 24);
  });

  it('opens each UI panel and the statistics at both tick 0 and the end of the week', () => {
    const panels = shots.map((s) => s.panel);
    for (const p of ['inspector', 'chronicle', 'statistics', 'overlays']) expect(panels).toContain(p);
    const stats = shots.filter((s) => s.panel === 'statistics').map(hoursIn);
    expect(stats).toContain(0);
    expect(Math.max(...stats)).toBeGreaterThanOrEqual(6 * 24);
    expect(shots.find((s) => s.panel === 'overlays')!.debug).toBeTruthy();
    expect(shots.find((s) => s.panel === 'inspector')!.select).toMatch(/^villager:\d+$/);
  });

  it('has a zoomed close-up of a villager in daylight', () => {
    const work = shots.find((s) => s.zoom !== undefined && s.zoom > 1)!;
    expect(work.select).toMatch(/^villager:\d+$/);
    expect(work.hour).toBeGreaterThanOrEqual(8);
    expect(work.hour).toBeLessThanOrEqual(17);
  });

  it('gives every shot a unique file name, a seed of 42 and a caption', () => {
    const names = shots.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const s of shots) {
      expect(s.seed).toBe(42);
      expect(s.what.length).toBeGreaterThan(10);
    }
  });
});

describe('shotSet', () => {
  it('picks the seasonal or the opening set, each with its own default folder', () => {
    expect(shotSet('seasons', calendar)).toEqual({
      shots: seasonShots(calendar),
      out: 'docs/devlog/24-seasons',
      table: 'docs/devlog/season-shots',
    });
    expect(shotSet('opening', calendar)).toEqual({
      shots: openingShots(calendar),
      out: 'docs/devlog/tick0-first-week',
      table: 'docs/devlog/tick0-first-week-shots',
    });
  });

  it('rejects an unknown set, naming the known ones', () => {
    expect(() => shotSet('winter', calendar)).toThrow(/unknown set winter; sets: seasons, opening/);
  });
});

describe('placeholderFailures', () => {
  it('is empty when every frame reports zero placeholders', () => {
    expect(
      placeholderFailures([
        { name: 'a', placeholderCount: 0 },
        { name: 'b', placeholderCount: 0 },
      ]),
    ).toEqual([]);
  });

  it('names a frame with placeholders', () => {
    expect(
      placeholderFailures([
        { name: 'a', placeholderCount: 0 },
        { name: 'b', placeholderCount: 3 },
      ]),
    ).toEqual(['b: 3 placeholders drawn']);
  });

  it('lists the keys that fell back to the placeholder, most-drawn first', () => {
    expect(
      placeholderFailures([
        {
          name: 'b',
          placeholderCount: 3,
          placeholderKeys: { 'tree/oak/mature/Summer': 1, 'building/well/active/Summer': 2 },
        },
      ]),
    ).toEqual(['b: 3 placeholders drawn (building/well/active/Summer x2, tree/oak/mature/Summer x1)']);
  });

  it('fails a frame that never reported a count', () => {
    expect(placeholderFailures([{ name: 'a', placeholderCount: undefined }])).toEqual([
      'a: window.Hollowmere.placeholderCount was not reported',
    ]);
  });

  it('does not fail a frame for stand-in art (it is real, if unpaid, art)', () => {
    expect(placeholderFailures([{ name: 'a', placeholderCount: 0, standInCount: 12 }])).toEqual([]);
  });
});

describe('shotReport', () => {
  it('prints a stand-ins column beside placeholders, one row per frame', () => {
    const lines = shotReport([
      { name: 'season-spring', placeholderCount: 0, standInCount: 14 },
      { name: 'night', placeholderCount: 2, standInCount: 0 },
    ]);
    expect(lines[0]).toMatch(/frame\s*\|\s*placeholders\s*\|\s*stand-ins/);
    expect(lines[1].split(/\s+/).filter(Boolean)).toEqual(['season-spring', '0', '14']);
    expect(lines[2].split(/\s+/).filter(Boolean)).toEqual(['night', '2', '0']);
  });

  it('says unreported for a count the page did not publish', () => {
    const lines = shotReport([{ name: 'a', placeholderCount: 0, standInCount: undefined }]);
    expect(lines[1].split(/\s+/).filter(Boolean)).toEqual(['a', '0', 'unreported']);
  });

  it('totals the stand-in frames on screen across the set', () => {
    const lines = shotReport([
      { name: 'a', placeholderCount: 0, standInCount: 3 },
      { name: 'b', placeholderCount: 0, standInCount: 4 },
    ]);
    expect(lines.at(-1)).toMatch(/stand-in frames on screen: 7 in 2 of 2 shots/);
  });
});

/** A manifest's `assets`: two flagged stand-ins, one real entry. */
const ASSETS = {
  'animation/villager_elder/walk': { standIn: true, standInReason: 'derived from the base walk' },
  'building/smithy/active/Summer': { standIn: true, standInReason: 'pixel tools edit' },
  'terrain/grass/Summer': {},
};

describe('checkShots: the season set against the manifest', () => {
  const clean = {
    name: 'season-spring',
    placeholderCount: 0,
    placeholderKeys: {},
    standInCount: 3,
    standInKeys: { 'animation/villager_elder/walk': 2, 'building/smithy/active/Summer': 1 },
  };

  it('passes a shot with no placeholders and only flagged stand-ins, and lists them on screen', () => {
    const night = { ...clean, name: 'night', standInCount: 2, standInKeys: { 'animation/villager_elder/walk': 2 } };
    const r = checkShots([clean, night], ASSETS);
    expect(r.errors).toEqual([]);
    expect(r.onScreen).toEqual([
      { key: 'animation/villager_elder/walk', frames: 4, shots: ['season-spring', 'night'] },
      { key: 'building/smithy/active/Summer', frames: 1, shots: ['season-spring'] },
    ]);
  });

  it('fails on an unflagged placeholder, naming its key', () => {
    const r = checkShots(
      [{ ...clean, placeholderCount: 1, placeholderKeys: { 'building/well/active/Summer': 1 } }],
      ASSETS,
    );
    expect(r.errors).toEqual(['season-spring: 1 placeholders drawn (building/well/active/Summer x1)']);
  });

  it('fails when a key drawn as a stand-in is real art in the manifest (unflagged)', () => {
    const r = checkShots([{ ...clean, standInCount: 1, standInKeys: { 'terrain/grass/Summer': 1 } }], ASSETS);
    expect(r.errors).toEqual([
      'season-spring: drew terrain/grass/Summer as a stand-in but the manifest does not flag it',
    ]);
  });

  it('fails when a stand-in key is not in the manifest at all', () => {
    const r = checkShots([{ ...clean, standInCount: 1, standInKeys: { 'tree/ghost/old/Summer': 1 } }], ASSETS);
    expect(r.errors).toEqual(['season-spring: drew tree/ghost/old/Summer, which is not in the manifest']);
  });

  it('fails when the stand-in keys do not add up to the stand-in count', () => {
    const r = checkShots([{ ...clean, standInCount: 5 }], ASSETS);
    expect(r.errors).toEqual(['season-spring: standInCount is 5 but standInKeys add up to 3']);
  });

  it('fails a shot whose stand-in count or keys were never reported', () => {
    const r = checkShots([{ name: 'a', placeholderCount: 0, placeholderKeys: {} }], ASSETS);
    expect(r.errors).toEqual([
      'a: window.Hollowmere.standInCount was not reported',
      'a: window.Hollowmere.standInKeys was not reported',
    ]);
  });
});

describe('shotTable: docs/devlog/season-shots.md', () => {
  const results: ShotResult[] = [
    {
      name: 'season-spring',
      placeholderCount: 0,
      placeholderKeys: {},
      standInCount: 3,
      standInKeys: { 'animation/villager_elder/walk': 2, 'building/smithy/active/Summer': 1 },
    },
    { name: 'night', placeholderCount: 0, placeholderKeys: {}, standInCount: 0, standInKeys: {} },
  ];
  const md = shotTable('seasons', results, checkShots(results, ASSETS)).join('\n');
  /** The body rows of the markdown table whose header starts with `header`. */
  const rows = (text: string, header: string): string[][] => {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith(`| ${header}`));
    expect(at, `table with header ${header}`).toBeGreaterThanOrEqual(0);
    const out: string[][] = [];
    for (const l of lines.slice(at + 2)) {
      if (!l.startsWith('|')) break;
      out.push(
        l
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim()),
      );
    }
    return out;
  };

  it('has one row per shot: placeholders, stand-in frames and the stand-in keys drawn', () => {
    expect(rows(md, 'Shot')).toEqual([
      ['season-spring', '0', '3', '`animation/villager_elder/walk` x2, `building/smithy/active/Summer` x1'],
      ['night', '0', '0', 'none'],
    ]);
  });

  it('lists every flagged stand-in on screen with the shots that drew it', () => {
    expect(rows(md, 'Flagged stand-in')).toEqual([
      ['`animation/villager_elder/walk`', '2', 'season-spring'],
      ['`building/smithy/active/Summer`', '1', 'season-spring'],
    ]);
  });

  it('states the verdict: unflagged placeholders 0, PASS', () => {
    expect(md).toMatch(/Unflagged placeholders: \*\*0\*\* in 2 shots: \*\*PASS\*\*/);
  });

  it('says FAIL with the errors, and the placeholder keys in the row, when a shot drew a placeholder', () => {
    const bad = [{ ...results[0], placeholderCount: 2, placeholderKeys: { 'crop/grain/ripe': 2 } }];
    const text = shotTable('seasons', bad, checkShots(bad, ASSETS)).join('\n');
    expect(text).toMatch(/Unflagged placeholders: \*\*2\*\* in 1 shots: \*\*FAIL\*\*/);
    expect(text).toContain('- season-spring: 2 placeholders drawn (crop/grain/ripe x2)');
  });
});

describe('spliceTable: the table goes into the devlog, its notes stay', () => {
  const block = (lines: string[]) => [TABLE_START, ...lines, TABLE_END].join('\n');

  it('appends the marked table to a doc that has none, keeping the notes', () => {
    expect(spliceTable('# Notes\n\nhand-written\n', ['| a |'])).toBe(
      `# Notes\n\nhand-written\n\n${block(['| a |'])}\n`,
    );
  });

  it('replaces only the marked table on a re-run', () => {
    const doc = `# Notes\n\n${block(['| old |', '| rows |'])}\n\n## After\n\nmore notes\n`;
    expect(spliceTable(doc, ['| new |'])).toBe(`# Notes\n\n${block(['| new |'])}\n\n## After\n\nmore notes\n`);
  });

  it('writes just the table when the doc does not exist yet', () => {
    expect(spliceTable(null, ['| a |'])).toBe(`${block(['| a |'])}\n`);
  });
});
