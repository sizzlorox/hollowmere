import { describe, it, expect, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import { init, tick, ecologyYearlyRecords, getState, world } from '../src/worker/index.js';
import { TICKS_PER_YEAR } from '../src/sim/config.js';
import type { EcologyYearlyRecord, EcologyState } from '../src/sim/ecology.js';
import { Ecology } from '../src/sim/ecology.js';
import type { ClimateSnapshot } from '../src/sim/climate.js';
import { generateWorld } from '../src/sim/worldgen.js';
import simData from '../data/tuning.js';
const YEARS = 20;
// Determinism and seed divergence are checked over a shorter prefix of the run.
// Every ecology mechanic (seeding, growth, tree death, breeding, culls, fish) is
// active from year 1 (the year-1 record already has births and deaths of trees
// and animals), so a nondeterministic path shows within five years.
const DETERMINISM_YEARS = 5;

// Cost (2026-12-22): a zero-settler worker year is ~2 s of CPU in Node, more under
// vitest and load (this file: 186 s on the busy gate machine). It must stay unsettled:
// when migrants moved in, the 20-year run simulated a growing town and never finished
// in 400 s. The run is done once in beforeAll and shared by every long-run test below.

/** Start a zero-settler world: the BRIEF M1 ecology acceptance run. */
function initEcologyWorld(seed: number): void {
  init(seed, { settlers: 0 });
}

/** Run a zero-settler world for `years` years and return the yearly ecology records. */
function runWorld(seed: number, years: number): EcologyYearlyRecord[] {
  initEcologyWorld(seed);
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
  // Seed 42, one 20-year run, shared. The state hash is taken at DETERMINISM_YEARS on the way.
  let run42: EcologyYearlyRecord[];
  let hash42Early: string;
  let tileCount: number;
  let landTiles: number;
  let populationAtEnd: number;

  beforeAll(() => {
    initEcologyWorld(42);
    tileCount = world().tiles.length;
    landTiles = world().tiles.filter((t) => t.terrain !== 'water').length;
    for (let t = 0; t < YEARS * TICKS_PER_YEAR; t++) {
      tick();
      if (t + 1 === DETERMINISM_YEARS * TICKS_PER_YEAR) hash42Early = hashState(getState());
    }
    run42 = structuredClone(ecologyYearlyRecords());
    populationAtEnd = getState().population;
  }, 5 * 60_000);

  it('stays unsettled for all 20 years (BRIEF M1: no settlers)', () => {
    expect(populationAtEnd).toBe(0);
  });

  it('emits one yearly record per simulated year with well-formed fields', () => {
    const records = run42;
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
    // A second run of the same seed, compared with the shared run's first years.
    const again = runWorld(42, DETERMINISM_YEARS);
    expect(again).toHaveLength(DETERMINISM_YEARS);
    expect(JSON.stringify(again)).toEqual(JSON.stringify(run42.slice(0, DETERMINISM_YEARS)));

    const hashAgain = hashState(getState());
    expect(hashAgain).toBe(hash42Early);
  });

  it('diverges for different seeds', () => {
    // Worldgen differs per seed, so the very first yearly record already differs.
    expect(JSON.stringify(runWorld(7, 1))).not.toEqual(JSON.stringify(run42.slice(0, 1)));
  });

  it('keeps every animal species alive and the forest standing after 20 years (no extinction)', () => {
    const records = run42;
    const last = records[YEARS - 1];

    expect(last.treesTotal).toBeGreaterThan(0);
    expect(last.treesTotal).toBeLessThan(tileCount); // one tree per tile at most: no explosion

    // Species order: rabbit, deer, boar, wolf.
    for (const count of last.animalsBySpecies) {
      expect(count).toBeGreaterThan(0);
    }

    // Fish stocks: never extinct, never above capacity (1.0).
    expect(last.fishMin).toBeGreaterThan(0);
    expect(last.fishMax).toBeLessThanOrEqual(1.0);
  });

  // The HUD's 'map: N animals' is the wild total (350-ish next to 13 people):
  // it is bounded by the species caps, so it cannot run away like a missing cap would.
  it('keeps populations within their species caps, and the map-wide animal total within their sum (no explosion)', () => {
    const records = run42;
    const caps = simData.ecology.animal.capBySpecies;
    expect(caps).toHaveLength(4);
    const totalCap = caps.reduce((a, b) => a + b, 0);
    for (const r of records) {
      for (let s = 0; s < 4; s++) {
        expect(r.animalsBySpecies[s], `year ${r.year} species ${s}`).toBeLessThanOrEqual(caps[s]);
      }
      const total = r.animalsBySpecies.reduce((a, b) => a + b, 0);
      expect(total, `year ${r.year}`).toBeGreaterThan(0);
      expect(total, `year ${r.year}`).toBeLessThanOrEqual(totalCap);
    }
  });

  // The HUD's map-wide tree count (20k+ on a 256x256 map while the town has 13
  // people) is the whole forest, not a runaway: seeding is held back by
  // crowding. A tree with more than crowdingNeighbours trees in its
  // (2*seedMaxDistance+1)^2 neighbourhood dies, so the forest cannot stay
  // denser than (crowdingNeighbours+1) / neighbourhood of the land.
  it('caps the forest: never denser than the crowding rule allows, and saturated (not still growing) by year 10', () => {
    const tree = simData.ecology.tree;
    const side = 2 * tree.seedMaxDistance + 1;
    const ceiling = (landTiles * (tree.crowdingNeighbours + 1)) / (side * side);
    for (const r of run42) {
      expect(r.treesTotal, `year ${r.year}`).toBeLessThanOrEqual(ceiling);
    }
    // Years 11..20: no year adds more than 1% of the forest (a plateau, not growth).
    const late = run42.slice(10).map((r) => r.treesTotal);
    for (let i = 1; i < late.length; i++) {
      expect(late[i] - late[i - 1], `year ${11 + i}`).toBeLessThan(late[i - 1] * 0.01);
    }
  });

  it('shows plausible population cycles: mechanics run (births and deaths occur) and rabbit numbers oscillate', () => {
    const records = run42;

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
    const records = run42;
    const first = records[0];
    const last = records[YEARS - 1];

    // Recruitment keeps producing seedlings across the 20 years.
    let totalSeedlings = 0;
    for (const r of records) {
      totalSeedlings += r.treesByStage[0];
    }
    expect(totalSeedlings).toBeGreaterThan(0);

    // The forest retains structure: mature-plus trees persist (old-growth continuity).
    const lastMaturePlus = last.treesByStage[3] + last.treesByStage[4] + last.treesByStage[5];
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
    soilMoisture: 0,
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
    expect(() =>
      eco.setState({ ...base, treeStage: base.treeStage.slice(0, size - 1) } as unknown as EcologyState),
    ).toThrow(RangeError);
    expect(() => eco.setState({ ...base, treeStage: [...base.treeStage, -1] } as unknown as EcologyState)).toThrow(
      RangeError,
    );
    expect(eco.getState()).toEqual(base);
  });

  it('bounds animal populations by carrying capacity', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    const overCap = { ...base, animalPop: [...base.animalPop] } as unknown as EcologyState;
    overCap.animalPop[0] = 1201; // rabbit: cap is 1200 (data/sim.json)
    expect(() => eco.setState(overCap)).toThrow(RangeError);
    // An absurd population is rejected instead of running an O(pop) breeding loop.
    expect(() => eco.setState({ ...base, animalPop: [1_000_000_000, 0, 0, 0] } as unknown as EcologyState)).toThrow(
      RangeError,
    );
    expect(eco.getState()).toEqual(base);
  });

  it('requires fishStock to match waterTileIndices one-to-one', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    expect(() =>
      eco.setState({
        ...base,
        fishStock: base.fishStock.slice(0, base.fishStock.length - 1),
      } as unknown as EcologyState),
    ).toThrow(RangeError);
    expect(eco.getState()).toEqual(base);
  });

  it('requires waterTileIndices to reference existing tiles', () => {
    const eco = advancedEcology();
    const base = eco.getState();
    expect(() =>
      eco.setState({
        ...base,
        waterTileIndices: [...base.waterTileIndices, base.treeStage.length],
      } as unknown as EcologyState),
    ).toThrow(RangeError);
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
