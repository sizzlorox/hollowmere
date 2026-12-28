/**
 * src/renderer/hud.ts: the HUD strip. It used to be every system's debug
 * line run together and clamped to two lines with an ellipsis, so the date
 * and population were cut off. Now it shows one short status line and the
 * controls; the debug detail is behind a key.
 */
import { describe, expect, it } from 'vitest';
import { HUD_CONTROLS, HUD_SEP, HUD_STATUS_MAX_CHARS, hudStatus, hudStocks, hudText } from '../../src/renderer/hud.js';
import { gameClockLabel } from '../../src/ui/calendar.js';
import { townPeople, townStocks } from '../../src/worker/render-town.js';
import { renderClimate, type SimRenderState } from '../../src/worker/render-state.js';
import { LIVESTOCK_ID_BASE } from '../../src/worker/render-livestock.js';

function state(over: Partial<SimRenderState> = {}): SimRenderState {
  return {
    tickCount: 5040,
    season: 0,
    year: 0,
    month: 0,
    dayOfMonth: 3,
    timeOfDay: 12 * 60,
    population: 8,
    food: 1993.4,
    climate: { ...renderClimate(null), temperature: -2.7, precipitation: 0 },
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
    ...over,
  } as SimRenderState;
}

describe('hudStatus', () => {
  it('reads the date, season, time, weather and town counts in one line', () => {
    const line = hudStatus(
      state({ buildings: [{}, {}] as SimRenderState['buildings'], animals: new Array(414).fill({}) }),
      13503,
    );
    expect(line).not.toContain('\n');
    expect(line).toContain('Year 1  M1 day 4');
    expect(line).toContain('Spring');
    expect(line).toContain('12:00');
    expect(line).toContain('-3 °C');
    expect(line).toContain('8 people');
    // Food is with the other stocks, on their own row (hudStocks below).
    expect(line).not.toContain('food');
    expect(line).toContain('2 buildings');
    expect(line).toContain('414 animals');
    expect(line).toContain('13503 trees (standing)');
  });

  // The wild animal and tree totals are the whole map's (a 256x256 forest has
  // 20k+ trees while the town has 13 people), not the town's: the label says
  // so, after the town counts, so '356 animals, 20268 trees' does not read as
  // the town owning them.
  it("labels the animal and tree totals as the whole map's, after the town counts", () => {
    const line = hudStatus(state({ population: 13, animals: new Array(356).fill({ id: 3 }) }), 20268);
    const segments = line.split(HUD_SEP);
    const people = segments.indexOf('13 people');
    const map = segments.findIndex((s) => s.startsWith('map: '));
    expect(people).toBeGreaterThanOrEqual(0);
    expect(map).toBeGreaterThan(people);
    expect(segments[map]).toBe('map: 356 animals');
    expect(segments[map + 1]).toBe('20268 trees (standing)');
  });

  it("counts wild animals (the Wildlife chart's total) apart from the settlers' herd", () => {
    const wild = new Array(5).fill({ id: 3, species: 'deer' });
    const herd = [0, 1, 2].map((k) => ({ id: LIVESTOCK_ID_BASE + k, species: 'chicken' }));
    const line = hudStatus(state({ animals: [...wild, ...herd] as SimRenderState['animals'] }), 0);
    expect(line).toContain('5 animals, 3 herd');
    expect(hudStatus(state({ animals: wild as SimRenderState['animals'] }), 0)).not.toContain('herd');
  });

  it('names what is falling: snow below freezing, rain above, nothing when dry', () => {
    const wet = (temperature: number) => state({ climate: { ...renderClimate(null), temperature, precipitation: 2 } });
    expect(hudStatus(wet(-4), 0)).toMatch(/°C snow/);
    expect(hudStatus(wet(6), 0)).toMatch(/°C rain/);
    expect(hudStatus(state(), 0)).not.toMatch(/snow|rain/);
  });

  it('fits the one-line budget even for a big late town', () => {
    const big = state({
      year: 49,
      month: 11,
      dayOfMonth: 29,
      season: 3,
      timeOfDay: 23 * 60 + 59,
      population: 500,
      food: 123_456.7,
      climate: { ...renderClimate(null), temperature: -25.3, precipitation: 4 },
      // 999 drawn buildings: standing, sites, 3 tents and the stockpile yard.
      buildings: [...new Array(900).fill({ stage: 'active' }), ...new Array(95).fill({ stage: 'under construction' })],
      camp: {
        fire: { x: 0, y: 0 },
        fireState: 'lit',
        tents: new Array(3).fill({ x: 0, y: 0 }),
        stockpile: { x: 0, y: 0 },
      },
      animals: [...new Array(9999).fill({ id: 1 }), ...new Array(99).fill({ id: LIVESTOCK_ID_BASE })],
      people: { adults: 380, children: 120 },
    });
    const line = hudStatus(big, 65_536);
    expect(line).toContain('Year 50  M12 day 30');
    expect(line).toContain('500 people (380 adults, 120 children)');
    // The full row has no room for the sites detail; the total stays.
    expect(line).toContain(`${HUD_SEP}999 buildings${HUD_SEP}`);
    expect(line.length).toBeLessThanOrEqual(HUD_STATUS_MAX_CHARS);
  });

  it("counts the camp's tents and yard as buildings and names sites apart while there is room", () => {
    const camp = {
      fire: { x: 0, y: 0 },
      fireState: 'lit' as const,
      tents: new Array(3).fill({ x: 0, y: 0 }),
      stockpile: { x: 0, y: 0 },
    };
    const sites = [{ stage: 'planned' }, { stage: 'materials delivered' }] as SimRenderState['buildings'];
    const standing = [{ stage: 'active' }, { stage: 'damaged' }, { stage: 'ruin' }] as SimRenderState['buildings'];
    expect(hudStatus(state({ camp }), 0)).toContain(`${HUD_SEP}4 buildings${HUD_SEP}`);
    expect(hudStatus(state({ camp, buildings: sites }), 0)).toContain('6 buildings (2 sites)');
    expect(hudStatus(state({ camp, buildings: [...standing, sites[0]] }), 0)).toContain('8 buildings (1 site)');
    expect(hudStatus(state({ buildings: [standing[0]] }), 0)).toContain(`${HUD_SEP}1 building${HUD_SEP}`);
  });

  it('breaks the total into adults and children, not counting the dead', () => {
    // Grown up at 13 years of 360 days.
    const records = [
      [40 * 360, false],
      [13 * 360, false],
      [13 * 360 - 1, false],
      [70 * 360, true],
      [3 * 360, true],
    ] as const;
    const people = townPeople(records.map(([ageDays, dead]) => ({ ageDays, dead })));
    const line = hudStatus(state({ population: 3, people }), 0);
    expect(line).toContain(`${HUD_SEP}3 people (2 adults, 1 child)${HUD_SEP}`);
  });

  it("drops the map's counts, never the town's, when the row cannot hold both", () => {
    const line = hudStatus(
      state({
        year: 9999,
        month: 11,
        dayOfMonth: 29,
        population: 100_000,
        people: { adults: 60_000, children: 40_000 },
        buildings: new Array(20_000).fill({ stage: 'planned' }),
        animals: new Array(10_000).fill({ id: 1 }),
      }),
      1e20,
    );
    expect(line.length).toBeLessThanOrEqual(HUD_STATUS_MAX_CHARS);
    expect(line).toContain('100000 people (60000 adults, 40000 children)');
    expect(line).toContain('20000 buildings');
    expect(line).not.toContain('trees');
  });
});

describe('hudStocks', () => {
  const stocksRow = (food: number, stocks: Record<string, number>, population: number): string =>
    hudStocks({ stocks: townStocks(new Map(Object.entries({ food, ...stocks })), population) })!;

  it('groups food, firewood, building materials, tools and clothing', () => {
    // Food is the pool plus what is edible (bread, not herbs or cloth).
    const row = stocksRow(
      1993.4,
      { bread: 6, herbs: 50, cloth: 9, firewood: 60, log: 40, stone: 12.4, clay: 7, tool: 2, clothing: 8 },
      8,
    );
    expect(row.split(HUD_SEP)).toEqual([
      'food 1999 kg',
      'firewood 60 kg (75 winter days)',
      'building materials 52 kg (log 40, plank 0, iron 0, stone 12)',
      'tools 2',
      'clothing 8',
    ]);
  });

  it('shows firewood running short: the same pile lasts a bigger town fewer days', () => {
    expect(stocksRow(0, { firewood: 60 }, 40)).toContain('firewood 60 kg (15 winter days)');
    expect(stocksRow(0, {}, 40)).toContain('firewood 0 kg (0 winter days)');
    expect(stocksRow(0, { firewood: 60 }, 0)).toContain(`firewood 60 kg${HUD_SEP}`);
  });

  it('fits one row for a rich late town: the material split gives way, no group does', () => {
    const row = stocksRow(
      1_234_567,
      {
        firewood: 999_999,
        log: 999_999,
        plank: 999_999,
        stone: 999_999,
        iron: 999_999,
        tool: 99_999,
        clothing: 99_999,
      },
      500,
    );
    expect(row.length).toBeLessThanOrEqual(HUD_STATUS_MAX_CHARS);
    expect(row).toContain(`${HUD_SEP}building materials 3999996 kg${HUD_SEP}tools 99999${HUD_SEP}clothing 99999`);
  });

  it('counts one winter day of firewood in the singular', () => {
    // 60 kg heats 500 people for just over a day at 0.1 kg each.
    expect(stocksRow(0, { firewood: 60 }, 500)).toContain('firewood 60 kg (1 winter day)');
  });

  it('is absent, not zero, for a state without stocks', () => {
    expect(hudStocks({})).toBeNull();
  });
});

describe('gameClockLabel', () => {
  it('prints game minutes as HH:MM', () => {
    expect(gameClockLabel(0)).toBe('00:00');
    expect(gameClockLabel(8 * 60 + 5)).toBe('08:05');
    expect(gameClockLabel(23 * 60 + 59.9)).toBe('23:59');
  });
});

describe('hudText', () => {
  const debug = ['Hollowmere — isometric render (PixiJS v8)', 'camera (130,129) zoom 1x', 'sprites 1871'];

  it('shows the status and the controls, not the debug lines', () => {
    const text = hudText(['Year 1  M1 day 4  ·  Spring'], debug, false);
    expect(text.split('\n')).toEqual(['Year 1  M1 day 4  ·  Spring', HUD_CONTROLS]);
    expect(text).not.toContain('camera');
    expect(text).not.toContain('…');
  });

  it('tells the viewer how to open the debug detail', () => {
    expect(HUD_CONTROLS).toMatch(/` debug/);
    expect(HUD_CONTROLS.length).toBeLessThanOrEqual(HUD_STATUS_MAX_CHARS);
  });

  it('shows every debug line, one per row, when the detail is open', () => {
    const text = hudText(['Year 1'], debug, true);
    expect(text.split('\n')).toEqual(['Year 1', ...debug]);
  });

  it('falls back to the debug lines when no system reports a status (bench world)', () => {
    expect(hudText([], debug, false).split('\n')).toEqual([...debug, HUD_CONTROLS]);
  });
});
