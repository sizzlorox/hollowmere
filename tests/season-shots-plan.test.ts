/**
 * scripts/season-shots-plan.js: the shot list for `npm run season-shots` and
 * the zero-placeholder verdict. Season days are checked against the sim's own
 * GameClock, so a wrong calendar sum in the plan fails here.
 */
import { describe, expect, it } from 'vitest';
import { placeholderFailures, seasonShots, shotReport } from '../scripts/season-shots-plan.js';
import { GameClock } from '../src/sim/clock.js';
import simData from '../data/sim.json';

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

describe('placeholderFailures', () => {
  it('is empty when every frame reports zero placeholders', () => {
    expect(placeholderFailures([{ name: 'a', placeholderCount: 0 }, { name: 'b', placeholderCount: 0 }])).toEqual([]);
  });

  it('names a frame with placeholders', () => {
    expect(placeholderFailures([{ name: 'a', placeholderCount: 0 }, { name: 'b', placeholderCount: 3 }])).toEqual([
      'b: 3 placeholders drawn',
    ]);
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
