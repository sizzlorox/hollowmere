import { describe, it, expect } from 'vitest';
import type { ClimateSnapshot } from '../src/sim/climate.js';
import { Climate, dayHours, sunTimes } from '../src/sim/climate.js';
import simData from '../data/tuning.js';
import { generateWorld, type Tile, type World } from '../src/sim/worldgen.js';
import { campOrigin } from '../src/sim/camp.js';
import { renderClimate } from '../src/worker/render-state.js';
import { groundSnowCover, weatherKind } from '../src/renderer/systems/weather.js';
import { worldGroundGrid } from '../src/renderer/terrain-tiles.js';
import { drawnSnowCover } from '../src/renderer/systems/terrain-state.js';
import { SEASONS } from '../src/renderer/frame-types.js';

const DAYS_PER_YEAR = 360;
/** The longest day and the shortest. */
const MIDSUMMER = 90;
const MIDWINTER = 270;

/** Contract from data/sim.json climate tuning. If retuning, update both files. */
const SEASON_TEMPERATURE_BOUNDS: [number, number][] = [
  [-20, 24], // Spring
  [-5, 34], // Summer
  [-5, 34], // Autumn
  [-20, 24], // Winter
];

/** One deterministic run: one snapshot per simulated day. */
function runYears(seed: number, years: number): ClimateSnapshot[] {
  const climate = new Climate(seed);
  const days: ClimateSnapshot[] = [];
  for (let y = 0; y < years; y++) {
    for (let d = 0; d < DAYS_PER_YEAR; d++) {
      climate.advanceDay();
      days.push(climate.snapshot());
    }
  }
  return days;
}

describe('climate (deterministic calendar + weather)', () => {
  it('keeps temperature within seasonal bounds, with noise and a seasonal curve', () => {
    const days = runYears(42, 3);
    for (const d of days) {
      const [min, max] = SEASON_TEMPERATURE_BOUNDS[d.season];
      expect(d.temperature).toBeGreaterThanOrEqual(min);
      expect(d.temperature).toBeLessThanOrEqual(max);
    }

    // Winters are clearly colder than summers; spring and autumn lie between.
    // A constant or season-agnostic temperature fails this.
    const mean = (season: number) =>
      days
        .filter((d) => d.season === season)
        .map((d) => d.temperature)
        .reduce((a, b) => a + b, 0) / days.filter((d) => d.season === season).length;
    expect(mean(3)).toBeLessThan(mean(0));
    expect(mean(3)).toBeLessThan(mean(2));
    expect(mean(0)).toBeLessThan(mean(1));
    expect(mean(2)).toBeLessThan(mean(1));

    // Temperature moves day to day: noise plus cold snaps / heat waves.
    let varied = false;
    for (let i = 1; i < days.length; i++) {
      if (Math.abs(days[i].temperature - days[i - 1].temperature) > 2) {
        varied = true;
        break;
      }
    }
    expect(varied).toBe(true);

    // Frost and summer heat both occur.
    expect(Math.min(...days.map((d) => d.temperature))).toBeLessThan(0);
    expect(Math.max(...days.map((d) => d.temperature))).toBeGreaterThan(20);
  });

  it('accumulates growing-degree-days only in the frost-bounded growing season', () => {
    const days = runYears(42, 3);
    let annualGDD = 0;

    for (let i = 1; i < days.length; i++) {
      const prev = days[i - 1];
      const d = days[i];
      if (d.dayOfYear === 0) {
        annualGDD = 0; // GDD resets at the year boundary
        continue;
      }

      const delta = d.growingDegreeDays - prev.growingDegreeDays;
      expect(delta).toBeGreaterThanOrEqual(0);

      if (delta > 0) {
        // Only growing days (temperature above base) add GDD...
        expect(d.temperature).toBeGreaterThan(5);
        // ...and only within the frost-bounded growing season (last spring frost
        // to first autumn frost). Frost dates vary year to year, so this is a
        // real constraint, not a calendar month check.
        const fd = d.frostDates;
        const growing =
          (fd.lastFrost === null || d.dayOfYear > fd.lastFrost) &&
          (fd.firstFrost === null || d.dayOfYear < fd.firstFrost);
        expect(growing).toBe(true);
        annualGDD += delta;
      }
    }

    // Growth actually happens in a simulated year.
    expect(annualGDD).toBeGreaterThan(0);
  });

  it('has frost dates that differ between years, but are deterministic for a seed', () => {
    const years = 6;
    const days = runYears(42, years);

    // Frost dates are final on the last day of each year.
    const yearEndFrost: [number | null, number | null][] = [];
    for (let y = 0; y < years; y++) {
      const end = days[(y + 1) * DAYS_PER_YEAR - 1];
      yearEndFrost.push([end.frostDates.lastFrost, end.frostDates.firstFrost]);
    }

    // Winter exists in this climate.
    expect(yearEndFrost.every((fd) => fd[0] !== null && fd[1] !== null)).toBe(true);

    // Dates vary from year to year.
    let differs = false;
    for (let y = 1; y < years; y++) {
      if (yearEndFrost[y][0] !== yearEndFrost[0][0] || yearEndFrost[y][1] !== yearEndFrost[0][1]) {
        differs = true;
        break;
      }
    }
    expect(differs).toBe(true);

    // Same seed reproduces the identical history.
    expect(runYears(42, years)).toEqual(days);
  });

  it('day length varies by season', () => {
    const days = runYears(7, 1);
    const bySeason = (season: number) => days.find((d) => d.season === season)!.dayLengthFraction;

    expect(bySeason(3)).toBeGreaterThan(0);
    expect(bySeason(3)).toBeLessThan(bySeason(0));
    expect(bySeason(0)).toBe(bySeason(2));
    expect(bySeason(0)).toBeLessThan(bySeason(1));

    for (const d of days) {
      expect(d.dayLengthFraction).toBeGreaterThan(0);
      expect(d.dayLengthFraction).toBeLessThan(1);
      expect(d.daylightTicks).toBe(1440 * d.dayLengthFraction);
    }
  });

  it('sunrise and sunset by day of the year are the ones the renderer darkens by', () => {
    for (const d of runYears(7, 1)) {
      const sky = renderClimate(d);
      expect(sunTimes(d.dayOfYear), `day ${d.dayOfYear}`).toEqual({ sunrise: sky.sunrise, sunset: sky.sunset });
    }
    expect(sunTimes(MIDSUMMER)).toEqual({ sunrise: 3 * 60, sunset: 21 * 60 });
    expect(sunTimes(MIDWINTER)).toEqual({ sunrise: 9 * 60, sunset: 15 * 60 });
  });

  it('the working day follows the light: it ends at sunset and is hours shorter in winter', () => {
    const { startBeforeSunriseMinutes, earliestStartHour } = simData.dayRhythm;
    const summer = dayHours(MIDSUMMER);
    const winter = dayHours(MIDWINTER);
    expect(summer.dusk - summer.dawn).toBeGreaterThan(winter.dusk - winter.dawn + 6 * 60);
    for (let day = 0; day < DAYS_PER_YEAR; day++) {
      const { sunrise, sunset } = sunTimes(day);
      const { dawn, dusk } = dayHours(day);
      expect(dusk, `day ${day}`).toBe(sunset);
      // Up at first light, but nobody rises at 03:00 for the midsummer sun.
      expect(dawn, `day ${day}`).toBe(Math.max(earliestStartHour * 60, sunrise - startBeforeSunriseMinutes));
    }
  });

  it('bedtime leaves an evening after dusk, before midnight and never before the tavern closes', () => {
    for (let day = 0; day < DAYS_PER_YEAR; day++) {
      const { dusk, bedtime } = dayHours(day);
      expect(bedtime - dusk, `day ${day}`).toBeGreaterThanOrEqual(60);
      expect(bedtime, `day ${day}`).toBeLessThan(24 * 60);
      expect(bedtime, `day ${day}`).toBeGreaterThanOrEqual(simData.tavern.closeHour * 60);
    }
    expect(dayHours(MIDWINTER).bedtime).toBeLessThan(dayHours(MIDSUMMER).bedtime);
  });

  it('produces precipitation and snow cover', () => {
    const days = runYears(42, 3);
    let anyPrecipitation = false;
    let anyWinterSnow = false;

    for (const d of days) {
      expect(d.precipitation).toBeGreaterThanOrEqual(0);
      expect(d.snowCover).toBeGreaterThanOrEqual(0);
      if (d.precipitation > 0) anyPrecipitation = true;
      if (d.season === 3 && d.snowCover > 0) anyWinterSnow = true;
      // Summer months: no snow on the ground.
      if (d.month >= 3 && d.month <= 5) expect(d.snowCover).toBe(0);
    }

    expect(anyPrecipitation).toBe(true);
    expect(anyWinterSnow).toBe(true);
  });

  it('is deterministic: same seed gives an identical series, different seeds diverge', () => {
    expect(runYears(11, 2)).toEqual(runYears(11, 2));
    expect(JSON.stringify(runYears(1, 2))).not.toEqual(JSON.stringify(runYears(2, 2)));
  });
});

/** A strip of grass tiles at elevation 0.0 .. 0.9: how much ground is white. */
function slope(): World {
  const tiles: Tile[] = [];
  for (let x = 0; x < 10; x++) {
    tiles.push({
      x,
      y: 0,
      elevation: x / 10,
      terrain: 'grass',
      river: false,
      lake: false,
      fertility: 0.5,
      moisture: 0.5,
      forestDensity: 0,
      forestAge: 0,
      deposit: 'none',
      meadow: false,
      wildFood: false,
    });
  }
  return { seed: 0, width: 10, height: 1, tiles, getTile: (x, y) => (y === 0 ? tiles[x] : undefined) };
}

/** Tiles of the slope the renderer draws as snow ground on this day: the
 *  same chain as the live game (render state -> terrain-state -> autotiler). */
function snowTiles(d: ClimateSnapshot): number {
  const snowCover = drawnSnowCover(renderClimate(d), SEASONS[d.season]);
  const grid = worldGroundGrid(slope(), { season: SEASONS[d.season], snowCover, entities: [], roads: new Set() });
  let n = 0;
  for (let x = 0; x < 10; x++) if (grid.ground(x, 0) === 'snow') n += 1;
  return n;
}

/** Share of the seed's real map (land tiles) the autotiler draws as snow;
 *  with `near`, only tiles within that many tiles of the camp (the view the
 *  game opens on). */
function landSnowShare(seed: number, d: ClimateSnapshot, near?: number, melt = true): number {
  const world = generateWorld(seed);
  const camp = campOrigin(world);
  const snowCover = melt ? drawnSnowCover(renderClimate(d), SEASONS[d.season]) : groundSnowCover(renderClimate(d));
  const grid = worldGroundGrid(world, { season: SEASONS[d.season], snowCover, entities: [], roads: new Set() });
  let land = 0;
  let snow = 0;
  for (const t of world.tiles) {
    if (t.lake || t.river) continue;
    if (near !== undefined && (Math.abs(t.x - camp.x) > near || Math.abs(t.y - camp.y) > near)) continue;
    land += 1;
    if (grid.ground(t.x, t.y) === 'snow') snow += 1;
  }
  return snow / land;
}

describe('temperature to weather and ground art: what falls lands on matching ground', () => {
  const SEEDS = [1, 3, 7, 42, 99];

  it('Y1 M1 day 2 (Spring) is a thaw: mostly grass, the last snow melting with the warmth', () => {
    // The app-t30s complaint: HUD "Spring" over an all-white map at 0 C; then
    // the app.png one: flat white diamonds over green grass at 6 C in rain.
    // Judged on real maps with the renderer's own autotiler, not the slope.
    for (const seed of [1, 3, 18, 42, 99]) {
      const c = new Climate(seed);
      c.advanceDay();
      const first = c.snapshot();
      expect(landSnowShare(seed, first), `seed ${seed}: day 1 mostly grass`).toBeLessThan(0.5);
      c.advanceDay();
      const d = c.snapshot();
      expect([d.year, d.month, d.dayOfMonth, d.season]).toEqual([0, 0, 1, 0]);
      expect(d.temperature, `seed ${seed}`).toBeGreaterThan(0);
      expect(d.snowCover, `seed ${seed}: the sim still has opening drifts`).toBeGreaterThan(0);
      const share = landSnowShare(seed, d);
      const unmelted = landSnowShare(seed, d, undefined, false);
      expect(share, `seed ${seed}: mostly grass`).toBeLessThan(0.3);
      // Around the camp too, whether it sits in a valley or on a rise.
      const camp = landSnowShare(seed, d, 20);
      expect(camp, `seed ${seed}: mostly grass at the camp`).toBeLessThan(0.3);
      if (d.temperature > 5) {
        expect(share, `seed ${seed} at ${d.temperature} C: no snow drawn`).toBe(0);
      } else {
        expect(share, `seed ${seed} at ${d.temperature} C: patches fading`).toBeLessThan(unmelted);
      }
    }
    // Seed 3 opens at 2.9 C then 6.9 C: a cool day still shows the last drifts.
    const c = new Climate(3);
    c.advanceDay();
    expect(landSnowShare(3, c.snapshot()), 'seed 3 day 1 at 2.9 C: patches left').toBeGreaterThan(0.005);
  });

  it('the opening drifts shrink day by day and are gone within the first week', () => {
    for (const seed of SEEDS) {
      const week = runYears(seed, 1)
        .slice(0, 8)
        .map((d) => d.snowCover);
      for (let i = 1; i < week.length; i++) {
        if (week[i - 1] > 0) expect(week[i], `seed ${seed} d${i}`).toBeLessThan(week[i - 1]);
      }
      expect(week[7], `seed ${seed}`).toBe(0);
    }
  });

  it('the Y1 thaw holds through Spring M1-M2: 5-10 C on average, no frost, no new snow', () => {
    for (const seed of SEEDS) {
      const m12 = runYears(seed, 1).filter((d) => d.month < 2);
      const mean = m12.reduce((a, d) => a + d.temperature, 0) / m12.length;
      expect(mean, `seed ${seed}`).toBeGreaterThanOrEqual(5);
      expect(mean, `seed ${seed}`).toBeLessThanOrEqual(10);
      expect(
        m12.every((d) => d.temperature > 0),
        `seed ${seed}`,
      ).toBe(true);
      expect(
        m12.filter((d) => d.dayOfYear >= 7).every((d) => d.snowCover === 0),
        `seed ${seed}`,
      ).toBe(true);
    }
  });

  it('only Year 1 opens in the thaw: a later March 1 is still a frontier spring under snow', () => {
    for (const seed of SEEDS) {
      const y2 = runYears(seed, 2).find((d) => d.year === 1 && d.dayOfYear === 0)!;
      expect(y2.snowCover, `seed ${seed}`).toBeGreaterThan(2);
    }
  });

  it('snowflakes fall only at or below freezing and always onto snowy ground; rain only above freezing', () => {
    let snowDays = 0;
    let rainDays = 0;
    for (const seed of SEEDS) {
      for (const d of runYears(seed, 3)) {
        const falls = weatherKind(renderClimate(d));
        if (falls === 'snow') {
          snowDays += 1;
          expect(d.temperature).toBeLessThanOrEqual(0);
          expect(snowTiles(d), `seed ${seed} y${d.year} d${d.dayOfYear}: flakes over bare ground`).toBeGreaterThan(0);
        } else if (falls === 'rain') {
          rainDays += 1;
          expect(d.temperature).toBeGreaterThan(0);
        }
      }
    }
    expect(snowDays).toBeGreaterThan(0);
    expect(rainDays).toBeGreaterThan(0);
  });

  it('freezing point matches the climate: precipitation at exactly 0 C settles as snow, so it falls as snow', () => {
    const at = (temperature: number) =>
      weatherKind({ sunrise: 360, sunset: 1080, temperature, precipitation: 2, snowCover: 0 });
    expect(at(0)).toBe('snow');
    expect(at(-0.1)).toBe('snow');
    expect(at(0.1)).toBe('rain');
  });

  it('the Y1 snowpack thaws in Spring: green ground through Spring M3', () => {
    for (const seed of SEEDS) {
      const m3 = runYears(seed, 1).filter((d) => d.month === 2);
      expect(m3.length).toBe(30);
      expect(
        m3.map(snowTiles).every((n) => n === 0),
        `seed ${seed}`,
      ).toBe(true);
    }
  });
});
