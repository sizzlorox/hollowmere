/**
 * Deterministic ecology system: trees, animals, fish.
 *
 * Advances one game day per `advanceDay()` call, driven by a dedicated
 * xoshiro128** PRNG stream and climate data.
 *
 * Model:
 *  - Trees (ecology-trees.ts): at most one per tile, age stages 0..5
 *    (seedling -> ancient); seeding, growth, crowding, old age and winter.
 *  - Animals: species populations (animal-population.ts) breed, starve and
 *    are predated relative to carrying capacity; every counted animal is an
 *    individual with its own position and behaviour (animals.ts), moving on
 *    its own PRNG stream.
 *  - Fish: one stock per water tile, logistic growth with seasonal
 *    variation and winter depletion.
 *
 * Fully deterministic for a given seed: no Math.random, no Date.now,
 * no iteration-order dependence.
 */

import { Xoshiro128StarStar } from './rng.js';
import { TICKS_PER_DAY } from './config.js';
import type { Tile, World } from './worldgen.js';
import type { ClimateSnapshot } from './climate.js';
import simData from '../../data/sim.json';
import type { SimEcology } from '../../data/sim.d.js';
import type { DisasterEffect } from './disasters.js';
import {
  campClearing,
  clearTreeGround,
  initTrees,
  updateTrees,
  countTrees,
  fellTree,
  parseTreeStage,
  takenTiles,
  type Forest,
  type TreeGrid,
} from './ecology-trees.js';
import { SPECIES_COUNT, initPopulations, stepPopulations } from './animal-population.js';
import { Animals, type AnimalView, type AnimalsState } from './animals.js';
import {
  type EcologyYearlyRecord,
  intInRange,
  parseAnimalPop,
  parseFish,
  parseRecords,
  parseTakenGround,
  parseYearCounts,
  type EcologyYearCounts,
} from './ecology-state.js';

export type { AnimalView, AnimalsState } from './animals.js';
export type { EcologyYearlyRecord } from './ecology-state.js';

const DAYS_PER_YEAR = 360;
const DAYS_PER_SEASON = 90;

const fishTuning = (simData.ecology as unknown as SimEcology).fish;

export interface EcologySnapshot {
  dayOfYear: number;
  year: number;
  season: number; // 0..3
  treesTotal: number;
  treesByStage: number[];
  animalsBySpecies: number[];
  fishMin: number;
  fishMean: number;
  fishMax: number;
}

export interface EcologyState {
  dayOfYear: number;
  year: number;
  treeStage: number[]; // per tile, TREE_NONE = no tree
  animalPop: number[]; // per species
  /** Every individual animal; per-species counts equal animalPop. */
  animals: AnimalsState;
  fishStock: number[]; // per water tile, 0..1
  waterTileIndices: number[];
  rng: [number, number, number, number];
  records: EcologyYearlyRecord[];
  /** Tiles the town has taken (clearGround), where nothing sprouts. */
  takenGround?: number[];
  /** Births and deaths since the last yearly record. */
  thisYear?: EcologyYearCounts;
}

/**
 * Ecology simulation. One instance per world; advances in lockstep with
 * the game clock (one day per 1440 ticks).
 */
export class Ecology implements Forest {
  private readonly rng: Xoshiro128StarStar;
  private readonly tiles: ReadonlyArray<Tile>;
  private readonly width: number;
  private waterTileIndices: number[];

  // Tree stage per tile: TREE_NONE = no tree, 0..5 = age stage.
  private treeStage: Int8Array;
  private treeRevision = 0;
  // Where the tree layer lives: the world grid and the founders' clearing.
  private readonly treeGrid: TreeGrid;
  // Animal populations: [rabbit, deer, boar, wolf].
  private animalPop: number[];
  // The individuals behind animalPop.
  private readonly herd: Animals;
  // Fish stock per water tile: 0..1.
  private fishStock: Float64Array;

  private dayOfYear = -1;
  private year = 0;

  private treeBirths = 0;
  private treeDeaths = 0;
  private animalBirths = 0;
  private animalDeaths = 0;
  private readonly records: EcologyYearlyRecord[] = [];

  constructor(seed: number, world: World) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      let seedRepr: string;
      try {
        seedRepr = String(seed);
      } catch {
        seedRepr = `<${typeof seed}>`;
      }
      throw new RangeError(`ecology: seed must be a finite non-negative integer, got ${seedRepr}`);
    }
    // Decorrelated stream: master seed offset so ecology draws differ from
    // settlement, climate, worldgen, etc.
    this.rng = new Xoshiro128StarStar((seed * 2654435761) | 0);
    this.tiles = world.tiles;
    this.width = world.width;

    // Water tiles host fish stocks.
    const water: number[] = [];
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.tiles[i].river || this.tiles[i].lake) water.push(i);
    }
    this.waterTileIndices = water;

    this.treeGrid = {
      tiles: world.tiles,
      width: world.width,
      height: world.height,
      clearing: campClearing(world),
      taken: new Uint8Array(world.tiles.length),
    };
    this.treeStage = initTrees(this.treeGrid, this.rng);
    this.animalPop = initPopulations(this.rng);
    this.fishStock = new Float64Array(water.length);
    for (let i = 0; i < water.length; i++) {
      this.fishStock[i] = 0.5 + 0.3 * this.rng.nextFloat();
    }

    this.herd = new Animals(seed, world, this.animalPop);
    if (this.herd.landTiles === 0) {
      this.animalPop = new Array<number>(SPECIES_COUNT).fill(0); // nowhere to stand
    }
  }

  /** Advance the simulation by exactly one game day. Never skips a day. */
  advanceDay(climate: ClimateSnapshot): void {
    this.dayOfYear += 1;
    if (this.dayOfYear >= DAYS_PER_YEAR) {
      this.dayOfYear = 0;
      this.year += 1;
      this.flushYear(this.year); // 1-indexed completed year
    }

    const season = Math.floor(this.dayOfYear / DAYS_PER_SEASON);
    const winter = season === 3;
    const inGrowingSeason =
      climate.frostDates.lastFrost !== null &&
      climate.frostDates.firstFrost !== null &&
      this.dayOfYear > climate.frostDates.lastFrost &&
      this.dayOfYear < climate.frostDates.firstFrost;

    const trees = updateTrees(this.treeGrid, this.treeStage, this.rng, inGrowingSeason, winter);
    this.treeBirths += trees.births;
    this.treeDeaths += trees.deaths;
    this.treeRevision += 1;

    this.herd.moveDay(season);
    const day = stepPopulations(this.animalPop, this.rng, winter);
    this.animalPop = day.pop;
    this.animalBirths += day.births;
    this.animalDeaths += day.died.reduce((a, b) => a + b, 0);
    this.herd.applyDay(day.died, day.eaten, day.pop);

    this.updateFish(season, winter);
  }

  /** Fish dynamics: logistic growth, seasonal variation, winter depletion. */
  private updateFish(season: number, winter: boolean): void {
    const growthRate = fishTuning.growthRate ?? 0.01;
    const capacity = fishTuning.carryingCapacity ?? 1.0;
    const winterDepletion = fishTuning.winterDepletion ?? 0.001;
    // Seasonal growth multiplier: summer best, winter worst.
    const seasonalFactor = season === 1 ? 1.0 : season === 3 ? 0.4 : 0.7;
    for (let i = 0; i < this.fishStock.length; i++) {
      let stock = this.fishStock[i];
      stock += growthRate * seasonalFactor * stock * (1 - stock / capacity);
      if (winter) {
        stock -= winterDepletion;
      }
      // Keep a small positive floor so stocks can never hit absolute zero
      // and fail to recover; still allows genuine depletion.
      this.fishStock[i] = Math.min(capacity, Math.max(0.001, stock));
    }
  }

  private fishStats(): { fishMin: number; fishMean: number; fishMax: number } {
    if (this.fishStock.length === 0) {
      return { fishMin: 0, fishMean: NaN, fishMax: 0 };
    }
    let fishMin = 1.0;
    let fishMax = 0.0;
    let fishSum = 0;
    for (const s of this.fishStock) {
      fishMin = Math.min(fishMin, s);
      fishMax = Math.max(fishMax, s);
      fishSum += s;
    }
    return { fishMin, fishMean: fishSum / this.fishStock.length, fishMax };
  }

  /** Flush the just-completed year into the records. */
  private flushYear(recordYear: number): void {
    this.records.push({
      year: recordYear,
      ...countTrees(this.treeStage),
      treeBirths: this.treeBirths,
      treeDeaths: this.treeDeaths,
      animalsBySpecies: [...this.animalPop],
      animalBirths: this.animalBirths,
      animalDeaths: this.animalDeaths,
      ...this.fishStats(),
    });
    this.treeBirths = 0;
    this.treeDeaths = 0;
    this.animalBirths = 0;
    this.animalDeaths = 0;
  }

  /** Current snapshot (pure read, no mutation). */
  snapshot(): EcologySnapshot {
    const { treesTotal, treesByStage } = countTrees(this.treeStage);
    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      season: Math.floor(this.dayOfYear / DAYS_PER_SEASON),
      treesTotal,
      treesByStage,
      animalsBySpecies: [...this.animalPop],
      ...this.fishStats(),
    };
  }

  /**
   * Let the animals walk through the game day as it passes: the herd takes
   * the behaviour steps due by the end of game minute `minuteOfDay`
   * (0..TICKS_PER_DAY-1) of the day that the next advanceDay() completes;
   * advanceDay() takes any left over. The worker calls this every tick, so
   * animals never stand for a day and then jump (the last step lands in the
   * day's last minute); headless runs that only call advanceDay() move the
   * same way, all at once.
   */
  moveAnimals(minuteOfDay: number): void {
    const nextDay = (this.dayOfYear + 1) % DAYS_PER_YEAR;
    this.herd.moveUntil(Math.floor(nextDay / DAYS_PER_SEASON), (minuteOfDay + 1) / TICKS_PER_DAY);
  }

  /** Per-tile tree stage (TREE_NONE = no tree): the live array, read-only and
   *  uncopied, for readers that run every frame. It changes as the ecology
   *  does, so copy it to keep it. getState() copies everything for a save. */
  treeStages(): ArrayLike<number> {
    return this.treeStage;
  }

  /** Goes up whenever a tree may have grown, sprouted or gone, so a reader
   *  with a copy of treeStages() knows when to look again. */
  treesRevision(): number {
    return this.treeRevision;
  }

  /** Fell the tree on tile (x, y), counted as a tree death. False when none
   *  stands there. */
  fellTree(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || !fellTree(this.treeStage, y * this.width + x)) return false;
    this.treeDeaths += 1;
    this.treeRevision += 1;
    return true;
  }

  /** Every individual animal (copies). */
  animals(): AnimalView[] {
    return this.herd.list();
  }

  /** One animal by id, or undefined when it does not exist (or has died). */
  animal(id: number): AnimalView | undefined {
    return this.herd.get(id);
  }

  /** Kill one animal (hunting). Returns false when there is no animal with this id. */
  removeAnimal(id: number): boolean {
    const s = this.herd.remove(id);
    if (s < 0) return false;
    this.animalPop[s] -= 1;
    this.animalDeaths += 1;
    return true;
  }

  /** Full serialisable state: everything that affects future ticks. */
  getState(): EcologyState {
    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      treeStage: Array.from(this.treeStage),
      animalPop: [...this.animalPop],
      animals: this.herd.getState(),
      fishStock: Array.from(this.fishStock),
      waterTileIndices: [...this.waterTileIndices],
      rng: this.rng.getState(),
      records: this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] })),
      takenGround: takenTiles(this.treeGrid),
      thisYear: {
        treeBirths: this.treeBirths,
        treeDeaths: this.treeDeaths,
        animalBirths: this.animalBirths,
        animalDeaths: this.animalDeaths,
      },
    };
  }

  /** Restore state produced by getState(). Rejects invalid state without modifying anything. */
  setState(state: EcologyState): void {
    if (typeof state !== 'object' || state === null) {
      throw new TypeError('ecology.setState: state must be an object');
    }
    const { dayOfYear, year } = state;
    if (!intInRange(dayOfYear, -1, DAYS_PER_YEAR - 1)) {
      throw new RangeError(
        `ecology.setState: dayOfYear must be an integer in [-1, ${DAYS_PER_YEAR - 1}], got ${dayOfYear}`,
      );
    }
    if (!intInRange(year, 0, Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`ecology.setState: year must be a non-negative integer, got ${year}`);
    }
    const treeStage = parseTreeStage(state.treeStage, this.tiles.length);
    const animalPop = parseAnimalPop(state.animalPop);
    const animals = this.herd.parseState(state.animals);
    const individuals = new Array<number>(SPECIES_COUNT).fill(0);
    for (let i = 0; i < animals.columns.n; i++) individuals[animals.columns.species[i]] += 1;
    for (let s = 0; s < SPECIES_COUNT; s++) {
      if (individuals[s] !== animalPop[s]) {
        throw new RangeError(
          `ecology.setState: species ${s} has ${individuals[s]} individual animals but animalPop says ${animalPop[s]}`,
        );
      }
    }
    const { fishStock, waterTileIndices } = parseFish(state.fishStock, state.waterTileIndices, this.tiles.length);
    const records = parseRecords(state.records);
    const takenGround = parseTakenGround(state.takenGround, this.tiles.length);
    const thisYear = parseYearCounts(state.thisYear);
    // The input rng is validated exactly once and the validated words are reused,
    // so a (potentially hostile) state vector is never re-read after mutation begins.
    const rngWords = Xoshiro128StarStar.validateState(state.rng as [number, number, number, number]);

    // Apply atomically: every field validated above, then mutate.
    this.dayOfYear = dayOfYear;
    this.year = year;
    this.treeStage = treeStage;
    this.treeRevision += 1;
    // The town's ground stays bare from the first midnight on: re-taken only
    // after it, a seedling could sprout there and shift every later draw.
    const taken = this.treeGrid.taken;
    if (taken) {
      taken.fill(0);
      for (const i of takenGround) taken[i] = 1;
    }
    this.animalPop = animalPop;
    this.herd.applyParsed(animals);
    this.fishStock = fishStock;
    this.waterTileIndices = waterTileIndices;
    this.rng.setState(rngWords);
    this.records.length = 0;
    this.records.push(...records);
    this.treeBirths = thisYear.treeBirths;
    this.treeDeaths = thisYear.treeDeaths;
    this.animalBirths = thisYear.animalBirths;
    this.animalDeaths = thisYear.animalDeaths;
  }

  /** Completed yearly records (copies). */
  yearlyRecords(): EcologyYearlyRecord[] {
    return this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] }));
  }

  /** The town has taken these tiles (building sites, fields, roads): fell
   *  the trees on them (counted as tree deaths) and keep seedlings off them
   *  from now on. Returns how many trees were felled. */
  clearGround(tiles: Iterable<{ x: number; y: number }>): number {
    const felled = clearTreeGround(this.treeGrid, this.treeStage, tiles);
    this.treeDeaths += felled;
    if (felled > 0) this.treeRevision += 1;
    return felled;
  }

  /** Apply a disaster effect to trees, animals, or fish. Returns true when state changed. */
  applyDisasterEffect(kind: DisasterEffect['kind'], x: number, y: number, amount: number): boolean {
    if (kind === 'treeLoss') return this.fellTree(x, y);

    if (kind === 'animalLoss') {
      const total = this.animalPop.reduce((a, b) => a + b, 0);
      if (total === 0) return false;
      const loss = Math.floor(amount);
      if (loss <= 0) return false;
      // Each species loses its share; the animals nearest the disaster die.
      for (let s = 0; s < SPECIES_COUNT; s++) {
        const share = Math.floor((loss * this.animalPop[s]) / total);
        const removed = this.herd.removeNear(s, x, y, share);
        this.animalPop[s] -= removed;
        this.animalDeaths += removed;
      }
      return true;
    }

    return false;
  }
}
