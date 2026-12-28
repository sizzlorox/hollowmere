import { describe, it, expect } from 'vitest';
import {
  dateLabel,
  monthIndexLabel,
  hudDateLabel,
  tickDateLabel,
  tickDayLabel,
  yearLabel,
} from '../src/ui/calendar.js';
import { chronicleHtml, buildChronicleEntries } from '../src/ui/chronicle.js';
import { gatherAll } from '../src/ui/statistics.js';
import { SimFeed, type SimRenderState } from '../src/renderer/sim-feed.js';
import type { RendererContext } from '../src/renderer/Renderer.js';
import type { SimBindings, StatsHistory } from '../src/ui/types.js';
import { GameClock } from '../src/sim/clock.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../src/sim/config.js';

/**
 * One calendar on every surface. The HUD, the chronicle and the statistics
 * axis all print the same date for the same tick, in the human calendar:
 * the first year is Y1, the first month M1, the first day 1 (BRIEF: 12 months
 * x 30 days). The sim keeps 0-based fields (Clock.year = floor(ticks/year)).
 *
 * Before this test, day 495 of seed 42 read "Y2 M5" in the chronicle,
 * "Y1 M5" on the statistics axis and "Year 1 day 15/4" in the HUD
 * (docs/devlog/29-acceptance-final.md, UI re-verification).
 */

// Day 495, 12:00: the season-shot date. 0-based: year 1, month 4, day 15.
const TICK = 495 * TICKS_PER_DAY + 12 * 60;

function clockAt(tick: number): GameClock {
  const c = new GameClock({ ticksPerDay: TICKS_PER_DAY, daysPerMonth: DAYS_PER_MONTH, monthsPerYear: MONTHS_PER_YEAR });
  c.ticks = tick;
  return c;
}

describe('calendar labels', () => {
  it('day 495 is Y2 M5, day 16, by the sim clock', () => {
    const c = clockAt(TICK);
    expect([c.year, c.month, c.dayOfMonth]).toEqual([1, 4, 15]);
    expect(dateLabel(c.year, c.month)).toBe('Y2 M5');
    expect(hudDateLabel(c.year, c.month, c.dayOfMonth)).toBe('Year 2  M5 day 16');
  });

  it('the first minute of the world is Y1 M1 day 1, the last of year 1 is Y1 M12 day 30', () => {
    expect(hudDateLabel(0, 0, 0)).toBe('Year 1  M1 day 1');
    const last = clockAt(TICKS_PER_YEAR - 1);
    expect(hudDateLabel(last.year, last.month, last.dayOfMonth)).toBe('Year 1  M12 day 30');
    expect(yearLabel(0)).toBe('Y1');
  });

  it('a month index since world start (the statistics x axis) maps to the same label', () => {
    expect(monthIndexLabel(0)).toBe('Y1 M1');
    expect(monthIndexLabel(16)).toBe('Y2 M5');
    expect(monthIndexLabel(16.6)).toBe('Y2 M5');
  });
});

describe('the date of a tick', () => {
  it('prints the day and the minute a tick falls on', () => {
    expect(tickDateLabel(TICKS_PER_YEAR - 1)).toBe('Y1 M12 D30 23:59');
    expect(tickDayLabel(TICKS_PER_YEAR)).toBe('Y2 M1 D1');
  });
});

describe('HUD, chronicle and statistics agree on the date', () => {
  it('the HUD line prints the human date', () => {
    const c = clockAt(TICK);
    const feed = new SimFeed();
    feed.accept({
      tickCount: TICK,
      season: c.season,
      year: c.year,
      month: c.month,
      dayOfMonth: c.dayOfMonth,
      timeOfDay: 720,
      population: 0,
      food: 0,
      climate: { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 },
      villagers: [],
      buildings: [],
      animals: [],
      trees: { full: true, tiles: [] },
      fires: [],
      fields: [],
      wind: { dx: 0, dy: 0 },
    } as SimRenderState);
    const hud = feed.onOverlay({} as RendererContext, []).join('\n');
    expect(hud).toContain('Year 2  M5 day 16');
  });

  it('a chronicle entry on that tick is dated Y2 M5', () => {
    const html = chronicleHtml('all', [
      {
        tick: TICK,
        year: 1,
        month: 4,
        category: 'births',
        decision: 'Perrin is born',
        reasons: [],
        subject: null,
        x: null,
        y: null,
      },
    ]);
    expect(html).toContain('>Y2 M5<');
  });

  it('a yearly record lands at the end of its own year, not the year after', () => {
    const sim = {
      chronicle: () => [],
      disasterEvents: () => [],
      villagers: () => [],
      buildings: () => [],
      yearlyRecords: () => [
        { year: 1, population: 10, births: 1, deaths: 0, food: 0 },
        { year: 2, population: 20, births: 3, deaths: 0, food: 0 },
      ],
    } as unknown as SimBindings;
    const records = buildChronicleEntries(sim, 'records');
    expect(records.map((e) => e.decision)).toContain('Year 2: record population of 20');
    for (const e of records) {
      expect(e.tick).toBe(2 * TICKS_PER_YEAR - 1);
      expect(dateLabel(e.year, e.month)).toBe('Y2 M12');
    }
  });

  it('the statistics deaths chart labels years the same way', () => {
    const none = {
      starvation: 0,
      cold: 0,
      thirst: 0,
      health: 0,
      oldAge: 0,
      infant: 0,
      fire: 0,
      disease: 0,
      famine: 0,
      storm: 0,
      flood: 0,
      wolf: 0,
      blight: 0,
      livestock: 0,
      accident: 0,
      other: 0,
    };
    const h = {
      samples: [{ monthIndex: 0 }],
      stocks: {},
      forecasts: [],
      deathsByYear: [
        { year: 0, deaths: { ...none, cold: 1 } },
        { year: 1, deaths: { ...none, oldAge: 1 } },
      ],
    } as unknown as StatsHistory;
    const sim = {
      getState: () => ({ tickCount: TICK, food: 0, genealogy: [] }),
      villagers: () => [],
      yearlyRecords: () => [],
      getDeathsByCause: () => none,
      climateSnapshot: () => ({ temperature: 12, season: 1, dayOfYear: 135 }),
      ecologyState: () => ({ animalPop: [0, 0, 0, 0], fishStock: [0, 0] }),
      statsHistory: () => h,
      animals: () => [],
    } as unknown as SimBindings;
    const deaths = gatherAll(sim).find((p) => p.id === 'deaths-by-cause')!;
    expect(deaths.stacks!.map((s) => s.label)).toEqual(['Y1', 'Y2']);
  });
});
