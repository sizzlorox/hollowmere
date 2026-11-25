import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  init,
  tick,
  ecologyYearlyRecords,
  getState,
  world,
} from '../src/worker/index.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';
import type { EcologyYearlyRecord, EcologyState } from '../src/sim/ecology.js';
import { Ecology } from '../src/sim/ecology.js';
import type { ClimateSnapshot } from '../src/sim/climate.js';
import { generateWorld } from '../src/sim/worldgen.js';
const YEARS = 20;
const TICKS = YEARS * TICKS_PER_YEAR;

/** Run the headless worker for `years` years and return the yearly ecology records. */
function runWorld(seed: number, years: number = YEARS): EcologyYearlyRecord[] {
  init(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    tick();
  }
  return ecologyYearlyRecords();
}

/** Hash of a full world state. Keys are emitted in a fixed order, so the hash is reproducible. */
function hashState(state: unknown): string {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

function total(ns: number[]): number {
  let s = 0;
  for (const n of ns) s += n;
  return s;
}

describe('ecology: 20-year headless run, zero settlers', () => {
  it('emits one yearly record per simulated year with well-formed fields', () => {
    const records = runWorld(42);
    expect(records).toHaveLength(YEARS);
    for (let i = 0; i < YEARS; i++) {
      const r = records[i];
      expect(r.year).toBe(i + 1);
      expect(typeof r.treesTotal).toBe('number');
      expect(Array.isArray(r.treesByStage) && r.treesByStage.length).toBeGreaterThan(0);
      expect(typeof r.treeBirths).toBe('number');
      expect(typeof r.treeDeaths).toBe('number');
      expect(Array.isArray(r.animalsBySpecies) && r.animalsBySpecies.length).toBe(4);
      expect(typeof r.animalBirths).toBe('number');
      expect(typeof r.animalDeaths).toBe('number');
      expect(typeof r.fishMin).toBe('number');
      expect(typeof r.fishMean).toBe('number');
      expect(typeof r.fishMax).toBe('number');
      // No negative populations or stocks.
      expect(r.treesTotal).toBeGreaterThanOrEqual(0);
      for (const n of r.treesByStage) expect(n).toBeGreaterThanOrEqual(0);
      for (const n of r.animalsBySpecies) expect(n).toBeGreaterThanOrEqual(0);
      expect(r.fishMin).toBeGreaterThanOrEqual(0);
      expect(r.fishMax).toBeGreaterThanOrEqual(r.fishMean - 1e-9);
    }
    // Tree stage counts sum to the total.
    for (const r of records) {
      expect(total(r.treesByStage)).toBe(r.treesTotal);
    }
  });

  it('is deterministic: same seed gives identical yearly records and state hash', () => {
    const a = runWorld(42);
    const b = runWorld(42);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));

    init(42);
    for (let t = 0; t < TICKS; t++) tick();
    const ha = hashState(getState());

    init(42);
    for (let t = 0; t < TICKS; t++) tick();
    const hb = hashState(getState());
    expect(ha).toBe(hb);
  });

  it('diverges for different seeds', () => {
    expect(JSON.stringify(runWorld(42))).not.toEqual(JSON.stringify(runWorld(7)));
  });

  it('keeps every animal species alive and the forest standing after 20 years (no extinction)', () => {
    const w = world();
    const records = runWorld(42);
    const last = records[YEARS - 1];

    expect(last.treesTotal).toBeGreaterThan(0);
    expect(last.treesTotal).toBeLessThan(w.tiles.length); // one tree per tile at most: no explosion

    // Species order: rabbit, deer, boar, wolf.
    for (const count of last.animalsBySpecies) {
      expect(count).toBeGreaterThan(0);
    }

    // Fish stocks: never extinct, never above capacity (1.0).
    expect(last.fishMin).toBeGreaterThan(0);
    expect(last.fishMax).toBeLessThanOrEqual(1.0);
  });

  it('keeps populations within their species caps (no explosion)', () => {
    const records = runWorld(42);
    const caps = [1200, 300, 150, 50]; // must match data/sim.json ecology.animal.capBySpecies
    for (const r of records) {
      for (let s = 0; s < 4; s++) {
        expect(r.animalsBySpecies[s]).toBeLessThanOrEqual(caps[s]);
      }
    }
  });

  it('shows plausible population cycles: mechanics run (births and deaths occur) and rabbit numbers oscillate', () => {
    const records = runWorld(42);

    let treeBirths = 0;
    let treeDeaths = 0;
    let animalBirths = 0;
    let animalDeaths = 0;
    const rabbits: number[] = [];
    for (const r of records) {
      treeBirths += r.treeBirths;
      treeDeaths += r.treeDeaths;
      animalBirths += r.animalBirths;
      animalDeaths += r.animalDeaths;
      rabbits.push(r.animalsBySpecies[0]);
    }
    expect(treeBirths).toBeGreaterThan(0); // seeding recruits new trees
    expect(treeDeaths).toBeGreaterThan(0); // old age and winter take trees
    expect(animalBirths).toBeGreaterThan(0);
    expect(animalDeaths).toBeGreaterThan(0);

    const minRabbits = Math.min(...rabbits);
    const maxRabbits = Math.max(...rabbits);
    expect(minRabbits).toBeGreaterThan(0);
    expect(maxRabbits).toBeGreaterThan(2 * minRabbits); // breeding pulses and winter culls oscillate
  });

  it('recruits seedlings and retains mature trees by year 20 (seed, grow, compete, die)', () => {
    const records = runWorld(42);
    const first = records[0];
    const last = records[YEARS - 1];

    // Recruitment keeps producing seedlings across the 20 years.
    let totalSeedlings = 0;
    for (const r of records) {
      totalSeedlings += r.treesByStage[0];
    }
    expect(totalSeedlings).toBeGreaterThan(0);

    // The forest retains structure: mature-plus trees persist (old-growth continuity).
    const lastMaturePlus =
      last.treesByStage[3] + last.treesByStage[4] + last.treesByStage[5];
    expect(lastMaturePlus).toBeGreaterThan(0);

    // Forest area is stable, not collapsing or carpeting the map.
    expect(last.treesTotal).toBeGreaterThan(first.treesTotal * 0.25);
    expect(last.treesTotal).toBeLessThan(first.treesTotal * 4);
  });
});

describe('ecology.setState: rejects invalid state', () => {
  const snap: ClimateSnapshot = {
    dayOfYear: 0,
    month: 0,
    dayOfMonth: 0,
    season: 0,
    year: 0,
    temperature: 10,
    dayLengthFraction: 0.5,
    daylightTicks: 720,
    precipitation: 0,
    snowCover: 0,
    growingDegreeDays: 0,
    frostDates: { lastFrost: 100, firstFrost: 280 },
  };

  function advancedEcology(): Ecology {
    init(3);
    for (let t = 0; t < 2000; t++) {
      tick();
    }
    const eco = new Ecology(3, world());
    for (let d = 0; d < 40; d++) {
      eco.advanceDay(snap);
    }
    return eco;
  }

  it('rejects tree stages outside the valid range [-1, 5]', () => {
    const eco = advancedEcology();
    const state: EcologyState = eco.getState();
    state.treeStage = state.treeStage.map((v) => (v === -1 ? v : 100));
    expect(() => eco.setState(state)).toThrow(RangeError);
  });

  it('leaves the ecology unmodified after a rejected setState (edge cases & invalid input)', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    const invalidRngs: unknown[] = [
      [0, 0, 0, 0], // degenerate all-zero state
      [1, 2, 3], // wrong length
      'not an array',
      null,
      [1, 2, 3, 4294967296], // word outside 32-bit range
      [1, 2, 3, 2.5], // non-integer word
    ];
    for (const rng of invalidRngs) {
      const state = { ...base, rng, dayOfYear: (base.dayOfYear + 100) % 360 } as unknown as EcologyState;
      expect(() => eco.setState(state)).toThrow(RangeError);
      // A rejected setState must not leave partial mutations behind.
      expect(eco.getState()).toEqual(base);
    }

  });

  it('validates the rng exactly once: a valid hostile input applies atomically', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    const nextDay = (base.dayOfYear + 100) % 360;
    let reads = 0;
    // A valid four-word state that throws if read more than (length + four
    // elements) times: the probe reads exactly five times and passes. Any
    // re-read after mutation begins would break the atomic-apply contract.
    const hostileRng = new Proxy([1, 2, 3, 4] as [number, number, number, number], {
      get(_target, prop) {
        if (++reads > 5) throw new RangeError('hostile rng: unreadable on re-read');
        return Reflect.get(_target, prop);
      },
    });
    const state = { ...base, rng: hostileRng, dayOfYear: nextDay } as unknown as EcologyState;
    expect(() => eco.setState(state)).not.toThrow();
    expect(eco.getState()).toEqual({ ...base, rng: [1, 2, 3, 4], dayOfYear: nextDay });
  });

  it('requires treeStage to cover every world tile', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    const size = base.treeStage.length;
    expect(() => eco.setState({ ...base, treeStage: base.treeStage.slice(0, size - 1) } as unknown as EcologyState)).toThrow(RangeError);
    expect(() => eco.setState({ ...base, treeStage: [...base.treeStage, -1] } as unknown as EcologyState)).toThrow(RangeError);
    expect(eco.getState()).toEqual(base);
  });

  it('bounds animal populations by carrying capacity', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    const overCap = { ...base, animalPop: [...base.animalPop] } as unknown as EcologyState;
    overCap.animalPop[0] = 1201; // rabbit: cap is 1200 (data/sim.json)
    expect(() => eco.setState(overCap)).toThrow(RangeError);
    // An absurd population is rejected instead of running an O(pop) breeding loop.
    expect(() => eco.setState({ ...base, animalPop: [1_000_000_000, 0, 0, 0] } as unknown as EcologyState)).toThrow(RangeError);
    expect(eco.getState()).toEqual(base);
  });

  it('requires fishStock to match waterTileIndices one-to-one', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    expect(() => eco.setState({ ...base, fishStock: base.fishStock.slice(0, base.fishStock.length - 1) } as unknown as EcologyState)).toThrow(RangeError);
    expect(eco.getState()).toEqual(base);
  });

  it('requires waterTileIndices to reference existing tiles', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    expect(() => eco.setState({ ...base, waterTileIndices: [...base.waterTileIndices, base.treeStage.length] } as unknown as EcologyState)).toThrow(RangeError);
    expect(eco.getState()).toEqual(base);
  });

  it('keeps the simulation identical after a valid restore', () => {
    const ref = new Ecology(3, generateWorld(3));
    const eco = new Ecology(3, generateWorld(3));
    for (let d = 0; d < 400; d++) {
      ref.advanceDay(snap);
      eco.advanceDay(snap);
    }
    eco.setState(ref.getState());
    for (let d = 0; d < 120; d++) {
      ref.advanceDay(snap);
      eco.advanceDay(snap);
    }
    expect(eco.getState()).toEqual(ref.getState());
  });
});
