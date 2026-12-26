/**
 * Deterministic ecology system: trees, animals, fish.
 *
 * Advances one game day per `advanceDay()` call, driven by climate data and
 * dedicated xoshiro128** PRNG streams: one for trees and fish, one for animal
 * births and deaths.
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
import { inGrowingSeason, type ClimateSnapshot } from './climate.js';
import type { DisasterEffect } from './disasters.js';
import {
  campClearing,
  countTrees,
  parseTreeStage,
  takenTiles,
  type TreeGrid,
} from './ecology-trees.js';
import { TreeLayer } from './tree-layer.js';
import { FishWaters } from './wild-stock.js';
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
  /** The stream of animal births and deaths; missing in a save from before
   *  they had their own. */
  populationRng?: [number, number, number, number];
  records: EcologyYearlyRecord[];
  /** Tiles the town has taken (clearGround), where nothing sprouts. */
  takenGround?: number[];
  /** Births and deaths since the last yearly record. */
  thisYear?: EcologyYearCounts;
}

/** The stream of animal births and deaths that belongs to the ecology stream
 *  at `words`. */
const populationStream = (words: readonly number[]): Xoshiro128StarStar =>
  new Xoshiro128StarStar(Math.imul(words[0] ^ 0x3c6ef372, 0x9e3779b1) >>> 0);

/**
 * Ecology simulation. One instance per world; advances in lockstep with
 * the game clock (one day per 1440 ticks).
 */
export class Ecology {
  private readonly rng: Xoshiro128StarStar;
  /** Births and deaths of the animals. Apart from the trees' draws: a tree the
   *  town fells changes how many those are, and would reroll the wildlife. */
  private readonly populationRng: Xoshiro128StarStar;
  private readonly tiles: ReadonlyArray<Tile>;

  readonly trees: TreeLayer;
  // Where the tree layer lives: the world grid and the founders' clearing.
  private readonly treeGrid: TreeGrid;
  // Animal populations: [rabbit, deer, boar, wolf].
  private animalPop: number[];
  // The individuals behind animalPop.
  private readonly herd: Animals;
  /** The fish of every water tile, which the town's fishers draw on. */
  readonly fish: FishWaters;

  private dayOfYear = -1;
  private year = 0;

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
    this.populationRng = populationStream(this.rng.getState());
    this.tiles = world.tiles;

    // Water tiles host fish stocks.
    const water: number[] = [];
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.tiles[i].river || this.tiles[i].lake) water.push(i);
    }

    this.treeGrid = {
      tiles: world.tiles,
      width: world.width,
      height: world.height,
      clearing: campClearing(world),
      taken: new Uint8Array(world.tiles.length),
    };
    this.trees = new TreeLayer(this.treeGrid, this.rng);
    this.animalPop = initPopulations(this.rng);
    this.fish = new FishWaters(water, this.rng);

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
    this.trees.advanceDay(this.rng, inGrowingSeason(climate.frostDates, this.dayOfYear), winter);

    this.herd.moveDay(season);
    const day = stepPopulations(this.animalPop, this.populationRng, winter);
    this.animalPop = day.pop;
    this.animalBirths += day.births;
    this.animalDeaths += day.died.reduce((a, b) => a + b, 0);
    this.herd.applyDay(day.died, day.eaten, day.pop);

    this.fish.advanceDay(season);
  }

  /** Flush the just-completed year into the records. */
  private flushYear(recordYear: number): void {
    this.records.push({
      year: recordYear,
      ...countTrees(this.trees.treeStages()),
      treeBirths: this.trees.births,
      treeDeaths: this.trees.deaths,
      animalsBySpecies: [...this.animalPop],
      animalBirths: this.animalBirths,
      animalDeaths: this.animalDeaths,
      ...this.fish.stats(),
    });
    this.trees.births = 0;
    this.trees.deaths = 0;
    this.animalBirths = 0;
    this.animalDeaths = 0;
  }

  /** Current snapshot (pure read, no mutation). */
  snapshot(): EcologySnapshot {
    const { treesTotal, treesByStage } = countTrees(this.trees.treeStages());
    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      season: Math.floor(this.dayOfYear / DAYS_PER_SEASON),
      treesTotal,
      treesByStage,
      animalsBySpecies: [...this.animalPop],
      ...this.fish.stats(),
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
    return this.trees.treeStages();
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
      treeStage: Array.from(this.trees.treeStages()),
      animalPop: [...this.animalPop],
      animals: this.herd.getState(),
      ...this.fish.getState(),
      rng: this.rng.getState(),
      populationRng: this.populationRng.getState(),
      records: this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] })),
      takenGround: takenTiles(this.treeGrid),
      thisYear: {
        treeBirths: this.trees.births,
        treeDeaths: this.trees.deaths,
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
    const populationWords =
      state.populationRng === undefined
        ? populationStream(rngWords).getState()
        : Xoshiro128StarStar.validateState(state.populationRng as [number, number, number, number]);

    // Apply atomically: every field validated above, then mutate.
    this.dayOfYear = dayOfYear;
    this.year = year;
    this.trees.restore(treeStage, thisYear.treeBirths, thisYear.treeDeaths);
    // The town's ground stays bare from the first midnight on: re-taken only
    // after it, a seedling could sprout there and shift every later draw.
    const taken = this.treeGrid.taken;
    if (taken) {
      taken.fill(0);
      for (const i of takenGround) taken[i] = 1;
    }
    this.animalPop = animalPop;
    this.herd.applyParsed(animals);
    this.fish.restore(fishStock, waterTileIndices);
    this.rng.setState(rngWords);
    this.populationRng.setState(populationWords);
    this.records.length = 0;
    this.records.push(...records);
    this.animalBirths = thisYear.animalBirths;
    this.animalDeaths = thisYear.animalDeaths;
  }

  /** Completed yearly records (copies). */
  yearlyRecords(): EcologyYearlyRecord[] {
    return this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] }));
  }

  /** Apply a disaster effect to trees, animals, or fish. Returns true when state changed. */
  applyDisasterEffect(kind: DisasterEffect['kind'], x: number, y: number, amount: number): boolean {
    if (kind === 'treeLoss') return this.trees.fellTree(x, y);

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
