import { describe, it, expect, beforeAll } from 'vitest';
import { Ecology, type EcologyState } from '../src/sim/ecology.js';
import type { AnimalView } from '../src/sim/animals.js';
import type { ClimateSnapshot } from '../src/sim/climate.js';
import { generateWorld, type World } from '../src/sim/worldgen.js';
import simData from '../data/tuning.js';
import { SPECIES_BOAR, speciesCaps, stepPopulations } from '../src/sim/animal-population.js';
import { Xoshiro128StarStar } from '../src/sim/rng.js';

const SPECIES = ['rabbit', 'deer', 'boar', 'wolf'] as const;
const tuning = simData.ecology.animal.individual;

/** Climate for a given day: winter (season 3) is colder so winter mortality runs. */
function climate(day: number): ClimateSnapshot {
  const dayOfYear = day % 360;
  const season = Math.floor(dayOfYear / 90);
  return {
    dayOfYear,
    month: Math.floor(dayOfYear / 30),
    dayOfMonth: dayOfYear % 30,
    season,
    year: Math.floor(day / 360),
    temperature: season === 3 ? -5 : 12,
    dayLengthFraction: 0.5,
    daylightTicks: 720,
    precipitation: 0,
    snowCover: 0,
    soilMoisture: 0,
    growingDegreeDays: 0,
    frostDates: { lastFrost: 100, firstFrost: 280 },
  };
}

function run(eco: Ecology, days: number, onDay?: (eco: Ecology, day: number) => void): void {
  for (let d = 0; d < days; d++) {
    eco.advanceDay(climate(d));
    onDay?.(eco, d);
  }
}

function countBySpecies(list: readonly AnimalView[]): number[] {
  const counts = [0, 0, 0, 0];
  for (const a of list) counts[SPECIES.indexOf(a.species)] += 1;
  return counts;
}

function isWater(world: World, x: number, y: number): boolean {
  const t = world.tiles[y * world.width + x];
  return t.terrain === 'water' || t.river || t.lake;
}

/**
 * Walk the herd minute by minute, as the worker does, from `fromMinute` for
 * `minutes` game minutes: per minute, how many animals set off (their tile
 * changed), and every gap (minutes) between two moves of the same animal.
 */
function watchMoveStarts(
  eco: Ecology,
  minutes: number,
  fromMinute = 0,
): { starts: number[]; intervals: number[]; count: number } {
  const count = eco.animals().length;
  const at = new Map(eco.animals().map((a) => [a.id, a.x * 100_000 + a.y]));
  const lastMove = new Map<number, number>();
  const starts: number[] = [];
  const intervals: number[] = [];
  for (let m = fromMinute; m < fromMinute + minutes; m++) {
    eco.moveAnimals(m);
    let n = 0;
    for (const a of eco.animals()) {
      const p = a.x * 100_000 + a.y;
      if (at.get(a.id) === p) continue;
      at.set(a.id, p);
      n += 1;
      const prev = lastMove.get(a.id);
      if (prev !== undefined) intervals.push(m - prev);
      lastMove.set(a.id, m);
    }
    starts.push(n);
  }
  return { starts, intervals, count };
}

/** How synchronised a herd's movement is: the largest share of animals that
 *  set off in one minute, the largest autocorrelation of the per-minute start
 *  counts at any lag up to half the window (a fixed period shows near 1), and
 *  the share of move-to-move gaps that have the single most common length. */
function pulseReport(
  starts: readonly number[],
  intervals: readonly number[],
  count: number,
): { maxShare: number; maxAutocorrelation: number; modalIntervalShare: number } {
  const maxShare = Math.max(...starts) / count;
  const mean = starts.reduce((a, b) => a + b, 0) / starts.length;
  const dev = starts.map((s) => s - mean);
  const variance = dev.reduce((a, d) => a + d * d, 0);
  let maxAutocorrelation = 0;
  for (let lag = 1; lag <= starts.length / 2; lag++) {
    let sum = 0;
    for (let t = 0; t + lag < dev.length; t++) sum += dev[t] * dev[t + lag];
    maxAutocorrelation = Math.max(maxAutocorrelation, variance === 0 ? 0 : sum / variance);
  }
  const freq = new Map<number, number>();
  for (const g of intervals) freq.set(g, (freq.get(g) ?? 0) + 1);
  const modal = Math.max(0, ...freq.values());
  return { maxShare, maxAutocorrelation, modalIntervalShare: intervals.length === 0 ? 0 : modal / intervals.length };
}

describe('individual animals', () => {
  let world: World;
  beforeAll(() => {
    world = generateWorld(5);
  });

  it('starts with one individual per counted animal, each on land', () => {
    const eco = new Ecology(5, world);
    const list = eco.animals();
    expect(list.length).toBeGreaterThan(0);
    expect(countBySpecies(list)).toEqual(eco.snapshot().animalsBySpecies);
    for (const a of list) expect(isWater(world, a.x, a.y)).toBe(false);
  });

  it('keeps the individual count equal to the species population every day for two years', () => {
    const eco = new Ecology(5, world);
    let sawChange = false;
    const start = eco.snapshot().animalsBySpecies.join(',');
    run(eco, 720, (e) => {
      const pop = e.snapshot().animalsBySpecies;
      expect(countBySpecies(e.animals())).toEqual(pop);
      if (pop.join(',') !== start) sawChange = true;
    });
    // The populations actually moved, so the equality above was exercised by births and deaths.
    expect(sawChange).toBe(true);
  });

  it('counts the same animals every day whatever trees the town fells', () => {
    const wild = new Ecology(5, world);
    const logged = new Ecology(5, world);
    for (let d = 0; d < 180; d++) {
      const tree = Array.from(logged.treeStages()).findIndex((stage) => stage >= 0);
      expect(logged.trees.fellTree(tree % world.width, Math.floor(tree / world.width))).toBe(true);
      wild.advanceDay(climate(d));
      logged.advanceDay(climate(d));
      expect(logged.snapshot().animalsBySpecies, `day ${d}`).toEqual(wild.snapshot().animalsBySpecies);
    }
    expect(logged.snapshot().treesTotal).not.toBe(wild.snapshot().treesTotal);
  });

  it('counts on after a load as the town it was saved from, and loads a save from before the count had draws of its own', () => {
    const ref = new Ecology(5, world);
    run(ref, 20);
    const state = structuredClone(ref.getState());
    const copy = new Ecology(9, world);
    copy.setState(state);
    const older = structuredClone(state);
    delete older.populationRng;
    const fromOlder = [new Ecology(9, world), new Ecology(5, world)];
    for (const eco of fromOlder) eco.setState(older);
    for (const eco of [ref, copy, ...fromOlder]) run(eco, 60);
    expect(copy.getState()).toEqual(ref.getState());
    expect(fromOlder[0].getState()).toEqual(fromOlder[1].getState());
    expect(() => copy.setState({ ...state, populationRng: [1, 2, 3] as never })).toThrow();
  });

  it('never puts an animal on water', () => {
    const eco = new Ecology(5, world);
    run(eco, 400, (e, d) => {
      if (d % 5 !== 0) return;
      for (const a of e.animals()) {
        expect(isWater(world, a.x, a.y), `animal ${a.id} (${a.species}) on water at ${a.x},${a.y} day ${d}`).toBe(
          false,
        );
      }
    });
  });

  it('moves animals: most are somewhere else after ten days', () => {
    const eco = new Ecology(5, world);
    const before = new Map(eco.animals().map((a) => [a.id, `${a.x},${a.y}`]));
    run(eco, 10);
    let moved = 0;
    let survivors = 0;
    for (const a of eco.animals()) {
      const p = before.get(a.id);
      if (p === undefined) continue;
      survivors += 1;
      if (p !== `${a.x},${a.y}`) moved += 1;
    }
    expect(survivors).toBeGreaterThan(0);
    expect(moved / survivors).toBeGreaterThan(0.5);
  });

  it('walks through the day: animals move every few game minutes, not all at midnight', () => {
    const eco = new Ecology(5, world);
    run(eco, 3);
    const { starts } = watchMoveStarts(eco, 1440);
    // Somebody sets off in nearly every minute of the day, not in a few bursts.
    const busy = starts.filter((n) => n > 0).length;
    expect(busy).toBeGreaterThan(1440 * 0.9);
    // The day's steps are all taken: the day change adds no movement.
    const positions = eco.animals().map((a) => `${a.id}:${a.x},${a.y}`);
    eco.advanceDay(climate(3));
    const after = new Map(eco.animals().map((a) => [a.id, `${a.id}:${a.x},${a.y}`]));
    for (const p of positions) {
      const id = Number(p.split(':')[0]);
      if (after.has(id)) expect(after.get(id)).toBe(p);
    }
  });

  it('a walking or fleeing animal moved in its latest step; a resting one stood still', () => {
    const eco = new Ecology(5, world);
    run(eco, 3);
    let walking = 0;
    let still = 0;
    for (let minute = 0; minute < 1440; minute++) {
      const before = new Map(eco.animals().map((a) => [a.id, `${a.x},${a.y}|${a.state}`]));
      eco.moveAnimals(minute);
      for (const a of eco.animals()) {
        // Each animal keeps its own rhythm, so judge only the ones that took
        // a step this minute: those that moved, or changed what they do.
        const was = before.get(a.id)!;
        if (was === `${a.x},${a.y}|${a.state}`) continue;
        const moved = !was.startsWith(`${a.x},${a.y}|`);
        if (a.state === 'wander' || a.state === 'flee') {
          walking += 1;
          expect(moved, `${a.species} ${a.id} ${a.state} at ${a.x},${a.y}`).toBe(true);
        } else {
          still += 1;
          expect(moved, `${a.species} ${a.id} ${a.state} at ${a.x},${a.y}`).toBe(false);
        }
      }
    }
    expect(walking).toBeGreaterThan(0);
    expect(still).toBeGreaterThan(0);
  });

  it('each animal keeps its own rhythm: no shared pulse of animals setting off together', () => {
    for (const seed of [5, 42]) {
      const w = seed === 5 ? world : generateWorld(seed);
      const eco = new Ecology(seed, w);
      run(eco, 3);
      // A few game hours mid-morning: twelve of the old 30-minute pulses.
      for (let minute = 0; minute < 420; minute++) eco.moveAnimals(minute);
      const { starts, intervals, count } = watchMoveStarts(eco, 360, 420);
      const pulse = pulseReport(starts, intervals, count);
      // Never more than a fifth of the animals set off in the same minute.
      expect(pulse.maxShare, `seed ${seed}: ${JSON.stringify(pulse)}`).toBeLessThanOrEqual(0.2);
      // Starts do not repeat at a fixed period (autocorrelation of the
      // per-minute start counts stays low at every lag up to three hours) ...
      expect(pulse.maxAutocorrelation, `seed ${seed}: ${JSON.stringify(pulse)}`).toBeLessThan(0.4);
      // ... and no single gap between one animal's moves dominates.
      expect(pulse.modalIntervalShare, `seed ${seed}: ${JSON.stringify(pulse)}`).toBeLessThan(0.25);
    }
  });

  it('the pulse measure fails a herd that sets off together every 30 minutes', () => {
    // The old behaviour: 400 animals, 340 of them stepping on every 30th minute.
    const starts = Array.from({ length: 360 }, (_, m) => (m % 30 === 29 ? 340 : 0));
    const intervals = Array.from({ length: 3000 }, () => 30);
    const pulse = pulseReport(starts, intervals, 400);
    expect(pulse.maxShare).toBeGreaterThan(0.2);
    expect(pulse.maxAutocorrelation).toBeGreaterThan(0.9);
    expect(pulse.modalIntervalShare).toBe(1);
  });

  it('walking minute by minute ends the day exactly like a headless run of whole days', () => {
    const live = new Ecology(5, world);
    const headless = new Ecology(5, world);
    run(live, 2);
    run(headless, 2);
    for (let d = 2; d < 4; d++) {
      for (let minute = 0; minute < 1440; minute++) live.moveAnimals(minute);
      live.advanceDay(climate(d));
      headless.advanceDay(climate(d));
    }
    expect(live.getState()).toEqual(headless.getState());
  });

  it('a mid-day save continues exactly like the run that was not saved', () => {
    const ref = new Ecology(5, world);
    run(ref, 20);
    for (let minute = 0; minute < 700; minute++) ref.moveAnimals(minute);
    const copy = new Ecology(9, world);
    copy.setState(structuredClone(ref.getState()));
    for (const eco of [ref, copy]) {
      for (let minute = 700; minute < 1440; minute++) eco.moveAnimals(minute);
      eco.advanceDay(climate(20));
    }
    expect(copy.getState()).toEqual(ref.getState());
  });

  it('gives each animal a full state: species, sex, age, hunger, home territory and a behaviour', () => {
    const eco = new Ecology(5, world);
    run(eco, 120);
    const list = eco.animals();
    const states = new Set(list.map((a) => a.state));
    const sexes = new Set(list.map((a) => a.sex));
    expect([...sexes].sort()).toEqual(['female', 'male']);
    for (const a of list) {
      expect(['wander', 'feed', 'flee', 'breed', 'rest']).toContain(a.state);
      expect(a.hunger).toBeGreaterThanOrEqual(0);
      expect(a.hunger).toBeLessThanOrEqual(1);
      expect(Number.isInteger(a.ageDays) && a.ageDays >= 0).toBe(true);
      const radius = tuning.wanderRadius[SPECIES.indexOf(a.species)];
      // Animals roam their own territory: never far from home.
      expect(Math.max(Math.abs(a.x - a.homeX), Math.abs(a.y - a.homeY))).toBeLessThanOrEqual(
        radius + tuning.fleeRadius,
      );
    }
    expect(states.size).toBeGreaterThan(1);
  });

  it('spawns newborns near a same-species adult', () => {
    const eco = new Ecology(5, world);
    let newborns = 0;
    run(eco, 200, (e) => {
      const list = e.animals();
      for (const a of list) {
        if (a.ageDays !== 0) continue;
        newborns += 1;
        const nearParent = list.some(
          (p) =>
            p.species === a.species &&
            p.ageDays > 0 &&
            Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y)) <= tuning.spawnRadius,
        );
        expect(nearParent, `newborn ${a.id} ${a.species} at ${a.x},${a.y}`).toBe(true);
      }
    });
    expect(newborns).toBeGreaterThan(0);
  });

  it('same seed gives identical positions; a different seed differs', () => {
    const a = new Ecology(5, world);
    const b = new Ecology(5, world);
    const c = new Ecology(6, world);
    run(a, 60);
    run(b, 60);
    run(c, 60);
    const pos = (e: Ecology): string =>
      e
        .animals()
        .map((x) => `${x.id}:${x.species}:${x.x},${x.y}`)
        .join('|');
    expect(pos(a)).toBe(pos(b));
    expect(pos(a)).not.toBe(pos(c));
  });

  it('hunting removes a real individual and the species count with it', () => {
    const eco = new Ecology(5, world);
    run(eco, 5);
    const deer = eco.animals().find((a) => a.species === 'deer')!;
    const before = eco.snapshot().animalsBySpecies[1];
    expect(eco.removeAnimal(deer.id)).toBe(true);
    expect(eco.animal(deer.id)).toBeUndefined();
    expect(eco.snapshot().animalsBySpecies[1]).toBe(before - 1);
    expect(eco.removeAnimal(deer.id)).toBe(false);
    run(eco, 30);
    expect(countBySpecies(eco.animals())).toEqual(eco.snapshot().animalsBySpecies);
  });

  it('round-trips individuals through getState/setState and continues identically', () => {
    const ref = new Ecology(5, world);
    run(ref, 50);
    const copy = new Ecology(9, world);
    copy.setState(structuredClone(ref.getState()));
    expect(copy.animals()).toEqual(ref.animals());
    for (let d = 50; d < 110; d++) {
      ref.advanceDay(climate(d));
      copy.advanceDay(climate(d));
    }
    expect(copy.getState()).toEqual(ref.getState());
  });

  it('rejects a state whose individuals disagree with the species counts or stand on water', () => {
    const eco = new Ecology(5, world);
    run(eco, 10);
    const base = eco.getState();

    const missing = structuredClone(base) as EcologyState;
    missing.animals.species.pop();
    expect(() => eco.setState(missing)).toThrow(RangeError);

    const extra = structuredClone(base) as EcologyState;
    extra.animalPop[0] -= 1;
    expect(() => eco.setState(extra)).toThrow(RangeError);

    const wet = structuredClone(base) as EcologyState;
    const water = world.tiles.findIndex((t) => t.terrain === 'water' || t.river || t.lake);
    wet.animals.x[0] = water % world.width;
    wet.animals.y[0] = Math.floor(water / world.width);
    expect(() => eco.setState(wet)).toThrow(RangeError);

    expect(eco.getState()).toEqual(base);
  });

  it('a disaster animal loss removes individuals near the disaster', () => {
    const eco = new Ecology(5, world);
    run(eco, 5);
    const before = eco.animals().length;
    const a0 = eco.animals()[0];
    expect(eco.applyDisasterEffect('animalLoss', a0.x, a0.y, 20)).toBe(true);
    expect(eco.animals().length).toBeLessThan(before);
    expect(countBySpecies(eco.animals())).toEqual(eco.snapshot().animalsBySpecies);
  });
});

describe('boar population dynamics', () => {
  it('wolves hunt boar at half of the boar cap, not only once boar crowd near it', () => {
    // A daily kill is the expected count rounded down, so a too-small boar
    // predation rate means wolves only ever eat boar above some ceiling and the
    // herd sits flat under it (M1: seeds 18 and 42 showed a single boar peak).
    const pop = [600, 150, speciesCaps()[SPECIES_BOAR] / 2, 12];
    let eaten = 0;
    const rng = new Xoshiro128StarStar(7);
    for (let d = 0; d < 30; d++) eaten += stepPopulations(pop, rng, false).eaten[SPECIES_BOAR];
    expect(eaten).toBeGreaterThanOrEqual(30);
  });
});
