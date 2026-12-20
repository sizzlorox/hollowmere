/**
 * src/renderer/hud.ts: the HUD strip. It used to be every system's debug
 * line run together and clamped to two lines with an ellipsis, so the date
 * and population were cut off. Now it shows one short status line and the
 * controls; the debug detail is behind a key.
 */
import { describe, expect, it } from 'vitest';
import { HUD_CONTROLS, HUD_SEP, HUD_STATUS_MAX_CHARS, gameClockLabel, hudStatus, hudText } from '../../src/renderer/hud.js';
import { renderClimate, type SimRenderState } from '../../src/worker/render-state.js';
import { LIVESTOCK_ID_BASE } from '../../src/worker/render-livestock.js';

function state(over: Partial<SimRenderState> = {}): SimRenderState {
  return {
    tickCount: 5040, season: 0, year: 0, month: 0, dayOfMonth: 3, timeOfDay: 12 * 60, population: 8, food: 1993.4,
    climate: { ...renderClimate(null), temperature: -2.7, precipitation: 0 },
    villagers: [], buildings: [], animals: [], trees: { full: true, tiles: [] }, fires: [], fields: [], wind: { dx: 0, dy: 0 },
    ...over,
  } as SimRenderState;
}

describe('hudStatus', () => {
  it('reads the date, season, time, weather and town counts in one line', () => {
    const line = hudStatus(state({ buildings: [{}, {}] as SimRenderState['buildings'], animals: new Array(414).fill({}) }), 13503);
    expect(line).not.toContain('\n');
    expect(line).toContain('Year 1  M1 day 4');
    expect(line).toContain('Spring');
    expect(line).toContain('12:00');
    expect(line).toContain('-3 °C');
    expect(line).toContain('8 people');
    expect(line).toContain('food 1993 kg');
    expect(line).toContain('2 buildings');
    expect(line).toContain('414 animals');
    expect(line).toContain('13503 trees (standing)');
  });

  // The wild animal and tree totals are the whole map's (a 256x256 forest has
  // 20k+ trees while the town has 13 people), not the town's: the label says
  // so, after the town counts, so '356 animals, 20268 trees' does not read as
  // the town owning them.
  it('labels the animal and tree totals as the whole map\'s, after the town counts', () => {
    const line = hudStatus(state({ population: 13, animals: new Array(356).fill({ id: 3 }) }), 20268);
    const segments = line.split(HUD_SEP);
    const people = segments.indexOf('13 people');
    const map = segments.findIndex((s) => s.startsWith('map: '));
    expect(people).toBeGreaterThanOrEqual(0);
    expect(map).toBeGreaterThan(people);
    expect(segments[map]).toBe('map: 356 animals');
    expect(segments[map + 1]).toBe('20268 trees (standing)');
  });

  it('counts wild animals (the Wildlife chart\'s total) apart from the settlers\' herd', () => {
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
      year: 49, month: 11, dayOfMonth: 29, season: 3, timeOfDay: 23 * 60 + 59, population: 500, food: 123_456.7,
      climate: { ...renderClimate(null), temperature: -25.3, precipitation: 4 },
      // 999 drawn buildings: standing, sites, 3 tents and the stockpile yard.
      buildings: [...new Array(900).fill({ stage: 'active' }), ...new Array(95).fill({ stage: 'under construction' })],
      camp: { fire: { x: 0, y: 0 }, tents: new Array(3).fill({ x: 0, y: 0 }), stockpile: { x: 0, y: 0 } },
      animals: [...new Array(9999).fill({ id: 1 }), ...new Array(99).fill({ id: LIVESTOCK_ID_BASE })],
    });
    const line = hudStatus(big, 65_536);
    expect(line).toContain('Year 50  M12 day 30');
    // The full row has no room for the sites detail; the total stays.
    expect(line).toContain(`${HUD_SEP}999 buildings${HUD_SEP}`);
    expect(line.length).toBeLessThanOrEqual(HUD_STATUS_MAX_CHARS);
  });

  it('counts the camp\'s tents and yard as buildings and names sites apart while there is room', () => {
    const camp = { fire: { x: 0, y: 0 }, tents: new Array(3).fill({ x: 0, y: 0 }), stockpile: { x: 0, y: 0 } };
    const sites = [{ stage: 'planned' }, { stage: 'materials delivered' }] as SimRenderState['buildings'];
    const standing = [{ stage: 'active' }, { stage: 'damaged' }, { stage: 'ruin' }] as SimRenderState['buildings'];
    expect(hudStatus(state({ camp }), 0)).toContain(`${HUD_SEP}4 buildings${HUD_SEP}`);
    expect(hudStatus(state({ camp, buildings: sites }), 0)).toContain('6 buildings (2 sites)');
    expect(hudStatus(state({ camp, buildings: [...standing, sites[0]] }), 0)).toContain('8 buildings (1 site)');
    expect(hudStatus(state({ buildings: [standing[0]] }), 0)).toContain(`${HUD_SEP}1 building${HUD_SEP}`);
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
