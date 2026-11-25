/**
 * Deterministic ecology system: trees, animals, fish.
 *
 * Advances one game day per `advanceDay()` call, driven by a dedicated
 * xoshiro128** PRNG stream and climate data. No settlers: no logging,
 * no hunting, no fishing - purely natural dynamics.
 *
 * Model:
 *  - Trees: at most one per tile, age stages 0..5 (seedling -> ancient).
 *    Seedlings recruit from mature-tree seeding; trees grow in the
 *    growing season; compete for space (crowding kills); die of old
 *    age and winter. Old-growth returns over decades.
 *  - Animals: rabbit, deer, boar, wolf. Herbivores breed and starve
 *    relative to carrying capacity; wolves predate on herbivores and
 *    starve without food. Simple predator/prey population dynamics.
 *  - Fish: one stock per water tile, logistic growth with seasonal
 *    variation and winter depletion.
 *
 * Fully deterministic for a given seed: no Math.random, no Date.now,
 * no iteration-order dependence.
 */

import { Xoshiro128StarStar } from './rng.js';
import type { Tile, World } from './worldgen.js';
import type { ClimateSnapshot } from './climate.js';
import simData from '../../data/sim.json';
import type { SimEcology } from '../../data/sim.d.js';
import type { DisasterEffect } from './disasters.js';
const TREE_NONE = -1;
const TREE_STAGE_COUNT = 6; // seedling, sapling, young, mature, old, ancient

const SPECIES_RABBIT = 0;
const SPECIES_DEER = 1;
const SPECIES_BOAR = 2;
const SPECIES_WOLF = 3;
const SPECIES_COUNT = 4;

const DAYS_PER_YEAR = 360;
const DAYS_PER_SEASON = 90;

interface EcologyTuning extends SimEcology {}

const tuning = simData.ecology as unknown as EcologyTuning;

export interface EcologyYearlyRecord {
  year: number; // 1-indexed completed year
  treesTotal: number;
  treesByStage: number[]; // length TREE_STAGE_COUNT, sums to treesTotal
  treeBirths: number; // seedlings recruited this year
  treeDeaths: number; // trees lost this year
  animalsBySpecies: number[]; // [rabbit, deer, boar, wolf]
  animalBirths: number;
  animalDeaths: number;
  fishMin: number; // 0..1
  fishMean: number; // 0..1
  fishMax: number; // 0..1
}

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
  fishStock: number[]; // per water tile, 0..1
  waterTileIndices: number[];
  rng: [number, number, number, number];
  records: EcologyYearlyRecord[];
}

function getTuningTree(): EcologyTuning['tree'] {
  return tuning.tree;
}

function getTuningAnimal(): EcologyTuning['animal'] {
  return tuning.animal;
}

function getTuningFish(): EcologyTuning['fish'] {
  return tuning.fish;
}

/**
 * Ecology simulation. One instance per world; advances in lockstep with
 * the game clock (one day per 1440 ticks).
 */
export class Ecology {
  private readonly rng: Xoshiro128StarStar;
  private readonly tiles: ReadonlyArray<Tile>;
  private readonly width: number;
  private readonly height: number;
  private waterTileIndices: number[];

  // Tree stage per tile: TREE_NONE = no tree, 0..TREE_STAGE_COUNT-1 = age stage.
  private treeStage: Int8Array;
  // Animal populations: [rabbit, deer, boar, wolf].
  private animalPop: number[];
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
    this.height = world.height;

    // Water tiles host fish stocks.
    const water: number[] = [];
    for (let i = 0; i < this.tiles.length; i++) {
      const tile = this.tiles[i];
      if (tile.river || tile.lake) {
        water.push(i);
      }
    }
    this.waterTileIndices = water;

    const size = this.tiles.length;
    this.treeStage = new Int8Array(size);
    for (let i = 0; i < size; i++) {
      this.treeStage[i] = TREE_NONE;
    }

    // Initialise trees from worldgen forest density and age.
    const t = getTuningTree();
    const maxDensity = t.maxForestDensity ?? 0.6;
    for (let i = 0; i < size; i++) {
      const tile = this.tiles[i];
      if (tile.terrain === 'water') {
        continue; // no trees on water
      }
      if (this.rng.nextFloat() < tile.forestDensity * maxDensity) {
        let stage = 0;
        const age = tile.forestAge;
        if (age > 0.8) {
          stage = 5; // ancient
        } else if (age > 0.6) {
          stage = 4; // old
        } else if (age > 0.4) {
          stage = 3; // mature
        } else if (age > 0.2) {
          stage = 2; // young
        } else if (age > 0.05) {
          stage = 1; // sapling
        } else {
          stage = 0; // seedling
        }
        this.treeStage[i] = stage;
      }
    }

    // Initialise animal populations at a fraction of carrying capacity.
    const a = getTuningAnimal();
    const caps = a.capBySpecies ?? [1200, 300, 150, 50];
    this.animalPop = new Array(SPECIES_COUNT);
    for (let s = 0; s < SPECIES_COUNT; s++) {
      let pop = Math.floor(caps[s] * (0.1 + 0.2 * this.rng.nextFloat()));
      if (pop < 1) {
        pop = 1;
      }
      this.animalPop[s] = pop;
    }

    // Initialise fish stocks mid-range.
    this.fishStock = new Float64Array(water.length);
    for (let i = 0; i < water.length; i++) {
      this.fishStock[i] = 0.5 + 0.3 * this.rng.nextFloat();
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
    const temperature = climate.temperature;
    const winter = season === 3;
    const inGrowingSeason =
      climate.frostDates.lastFrost !== null &&
      climate.frostDates.firstFrost !== null &&
      this.dayOfYear > climate.frostDates.lastFrost &&
      this.dayOfYear < climate.frostDates.firstFrost;

    this.updateTrees(season, temperature, inGrowingSeason, winter);
    this.updateAnimals(season, temperature, winter);
    this.updateFish(season, temperature, winter);
  }

  /** Tree dynamics: growth, seeding, competition, old-age and winter death. */
  private updateTrees(
    _season: number,
    _temperature: number,
    inGrowingSeason: boolean,
    winter: boolean,
  ): void {
    const t = getTuningTree();
    const growChance = t.growChancePerDay ?? 0.02;
    const seedChance = t.seedChancePerMatureTreePerDay ?? 0.001;
    const seedDistance = t.seedMaxDistance ?? 2;
    const competeChance = t.competeDeathChance ?? 0.0005;
    const oldAgeChance = t.oldAgeDeathChance ?? 0.0002;
    const winterChance = t.winterDeathChance ?? 0.0001;
    const maxDensity = t.maxForestDensity ?? 0.6;

    const size = this.tiles.length;

    // Pass 1: growth and death.
    for (let i = 0; i < size; i++) {
      const stage = this.treeStage[i];
      if (stage === TREE_NONE) {
        continue;
      }

      if (winter) {
        if (this.rng.nextFloat() < winterChance) {
          this.treeStage[i] = TREE_NONE;
          this.treeDeaths += 1;
          continue;
        }
      } else if (inGrowingSeason && this.rng.nextFloat() < growChance) {
        if (stage < TREE_STAGE_COUNT - 1) {
          this.treeStage[i] = stage + 1;
        }
      }

      // Old age: risk rises for old and ancient trees.
      if (stage >= 4 && this.rng.nextFloat() < oldAgeChance * (stage - 3)) {
        this.treeStage[i] = TREE_NONE;
        this.treeDeaths += 1;
        continue;
      }

      // Competition: crowded neighbourhoods thin the forest.
      if (this.rng.nextFloat() < competeChance) {
        if (this.countTreesNearby(i, seedDistance) > 4) {
          this.treeStage[i] = TREE_NONE;
          this.treeDeaths += 1;
          continue;
        }
      }
    }

    // Pass 2: seeding - mature trees drop seedlings on empty nearby tiles.
    for (let i = 0; i < size; i++) {
      const stage = this.treeStage[i];
      if (stage < 3 || stage > 5) {
        continue; // only mature, old, ancient seed
      }
      if (this.rng.nextFloat() > seedChance) {
        continue;
      }

      const tx = i % this.width;
      const ty = Math.floor(i / this.width);
      for (let attempt = 0; attempt < 3; attempt++) {
        const dx = this.rng.nextInt(-seedDistance, seedDistance);
        const dy = this.rng.nextInt(-seedDistance, seedDistance);
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) {
          continue;
        }
        const ni = ny * this.width + nx;
        if (this.treeStage[ni] !== TREE_NONE) {
          continue;
        }
        const tile = this.tiles[ni];
        if (tile.terrain === 'water') {
          continue;
        }
        if (this.rng.nextFloat() > tile.forestDensity * maxDensity) {
          continue;
        }
        this.treeStage[ni] = 0; // seedling
        this.treeBirths += 1;
        break;
      }
    }
  }

  /** Count trees (any stage) within Chebyshev distance of a tile. */
  private countTreesNearby(centerIdx: number, distance: number): number {
    const cx = centerIdx % this.width;
    const cy = Math.floor(centerIdx / this.width);
    let count = 0;
    for (let dy = -distance; dy <= distance; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= this.height) {
        continue;
      }
      const base = ny * this.width;
      for (let dx = -distance; dx <= distance; dx++) {
        const nx = cx + dx;
        if (nx < 0 || nx >= this.width) {
          continue;
        }
        if (this.treeStage[base + nx] !== TREE_NONE) {
          count += 1;
        }
      }
    }
    return count;
  }

  /** Animal dynamics: breeding, starvation, predation, winter mortality. */
  private updateAnimals(
    _season: number,
    _temperature: number,
    winter: boolean,
  ): void {
    const a = getTuningAnimal();
    const caps = a.capBySpecies ?? [1200, 300, 150, 50];
    const breedChance = a.breedChancePerDay ?? [0.02, 0.008, 0.006, 0.02];
    const starveChance = a.starveChancePerDay ?? [0.005, 0.003, 0.003, 0.005];
    const winterDeathRate = a.winterDeathRate ?? [0.005, 0.003, 0.003, 0.003];
    const predation = a.predation ?? {
      wolfEatsRabbit: 0.0002,
      wolfEatsDeer: 0.0001,
      wolfEatsBoar: 0.00005,
    };

    const newPop = [...this.animalPop];

    // Herbivores: rabbit, deer, boar.
    for (let s = 0; s < SPECIES_WOLF; s++) {
      const pop = this.animalPop[s];
      const cap = caps[s];
      const density = pop / cap;

      // Breeding: more likely when below carrying capacity.
      const breedProb = breedChance[s] * (1 - density);
      let births = 0;
      for (let i = 0; i < pop; i++) {
        if (this.rng.nextFloat() < breedProb) {
          births += 1;
        }
      }
      newPop[s] += births;
      this.animalBirths += births;

      // Starvation: more likely near/above carrying capacity.
      const starveProb = starveChance[s] * Math.max(0, density - 0.5) * 2;
      let deaths = 0;
      for (let i = 0; i < newPop[s]; i++) {
        if (this.rng.nextFloat() < starveProb) {
          deaths += 1;
        }
      }
      newPop[s] = Math.max(0, newPop[s] - deaths);
      this.animalDeaths += deaths;

      // Winter mortality.
      if (winter) {
        const winterDeaths = Math.floor(newPop[s] * winterDeathRate[s]);
        newPop[s] = Math.max(0, newPop[s] - winterDeaths);
        this.animalDeaths += winterDeaths;
      }

      // Hard cap at carrying capacity.
      if (newPop[s] > cap) {
        newPop[s] = cap;
      }
    }

    // Wolves: predators. Eat herbivores; breed on food; starve without it.
    const wolfPop = this.animalPop[SPECIES_WOLF];
    const wolfCap = caps[SPECIES_WOLF];
    const preyIndices = [SPECIES_RABBIT, SPECIES_DEER, SPECIES_BOAR];
    const preyKeys = ['wolfEatsRabbit', 'wolfEatsDeer', 'wolfEatsBoar'];

    let totalEaten = 0;
    for (let p = 0; p < preyIndices.length; p++) {
      const prey = preyIndices[p];
      const rate = predation[preyKeys[p] as keyof typeof predation];
      const eaten = Math.floor(this.animalPop[prey] * rate * wolfPop);
      const actual = Math.min(eaten, this.animalPop[prey], newPop[prey]);
      newPop[prey] = Math.max(0, newPop[prey] - actual);
      totalEaten += actual;
    }

    // Food factor: 0 = starving, 1 = well fed.
    const foodFactor = Math.min(1, totalEaten / Math.max(1, wolfPop * 2));

    // Wolf breeding scales with food and distance from cap.
    const breedProb =
      breedChance[SPECIES_WOLF] * foodFactor * (1 - wolfPop / wolfCap);
    let wolfBirths = 0;
    for (let i = 0; i < wolfPop; i++) {
      if (this.rng.nextFloat() < breedProb) {
        wolfBirths += 1;
      }
    }

    // Wolf starvation scales with lack of food.
    const starveProb = starveChance[SPECIES_WOLF] * (1 - foodFactor);
    let wolfDeaths = 0;
    for (let i = 0; i < wolfPop; i++) {
      if (this.rng.nextFloat() < starveProb) {
        wolfDeaths += 1;
      }
    }

    newPop[SPECIES_WOLF] = Math.max(0, newPop[SPECIES_WOLF] + wolfBirths - wolfDeaths);
    if (newPop[SPECIES_WOLF] > wolfCap) {
      newPop[SPECIES_WOLF] = wolfCap;
    }
    this.animalBirths += wolfBirths;
    this.animalDeaths += wolfDeaths;

    // Winter mortality for wolves.
    if (winter) {
      const wd = Math.floor(newPop[SPECIES_WOLF] * winterDeathRate[SPECIES_WOLF]);
      newPop[SPECIES_WOLF] = Math.max(0, newPop[SPECIES_WOLF] - wd);
      this.animalDeaths += wd;
    }

    this.animalPop = newPop;
  }

  /** Fish dynamics: logistic growth, seasonal variation, winter depletion. */
  private updateFish(
    season: number,
    _temperature: number,
    winter: boolean,
  ): void {
    const f = getTuningFish();
    const growthRate = f.growthRate ?? 0.01;
    const capacity = f.carryingCapacity ?? 1.0;
    const winterDepletion = f.winterDepletion ?? 0.001;

    // Seasonal growth multiplier: summer best, winter worst.
    let seasonalFactor = 0.7;
    if (season === 1) {
      seasonalFactor = 1.0; // summer
    } else if (season === 0 || season === 2) {
      seasonalFactor = 0.7; // spring / autumn
    } else {
      seasonalFactor = 0.4; // winter
    }

    for (let i = 0; i < this.fishStock.length; i++) {
      let stock = this.fishStock[i];
      // Logistic growth.
      const growth =
        growthRate * seasonalFactor * stock * (1 - stock / capacity);
      stock += growth;

      // Winter depletion.
      if (winter) {
        stock -= winterDepletion;
      }

      // Keep a small positive floor so stocks can never hit absolute zero
      // and fail to recover; still allows genuine depletion.
      this.fishStock[i] = Math.min(capacity, Math.max(0.001, stock));
    }
  }

  /** Flush the just-completed year into the records. */
  private flushYear(recordYear: number): void {
    let treesTotal = 0;
    const treesByStage = new Array(TREE_STAGE_COUNT).fill(0);
    for (let i = 0; i < this.treeStage.length; i++) {
      const stage = this.treeStage[i];
      if (stage !== TREE_NONE) {
        treesTotal += 1;
        treesByStage[stage] += 1;
      }
    }

    let fishMin = 1.0;
    let fishMax = 0.0;
    let fishSum = 0;
    for (let i = 0; i < this.fishStock.length; i++) {
      const s = this.fishStock[i];
      if (s < fishMin) {
        fishMin = s;
      }
      if (s > fishMax) {
        fishMax = s;
      }
      fishSum += s;
    }
    if (this.fishStock.length === 0) {
      fishMin = 0;
      fishMax = 0;
      fishSum = 0;
    }
    const fishMean = fishSum / this.fishStock.length;

    this.records.push({
      year: recordYear,
      treesTotal,
      treesByStage,
      treeBirths: this.treeBirths,
      treeDeaths: this.treeDeaths,
      animalsBySpecies: [...this.animalPop],
      animalBirths: this.animalBirths,
      animalDeaths: this.animalDeaths,
      fishMin,
      fishMean,
      fishMax,
    });

    this.treeBirths = 0;
    this.treeDeaths = 0;
    this.animalBirths = 0;
    this.animalDeaths = 0;
  }

  /** Current snapshot (pure read, no mutation). */
  snapshot(): EcologySnapshot {
    let treesTotal = 0;
    const treesByStage = new Array(TREE_STAGE_COUNT).fill(0);
    for (let i = 0; i < this.treeStage.length; i++) {
      const stage = this.treeStage[i];
      if (stage !== TREE_NONE) {
        treesTotal += 1;
        treesByStage[stage] += 1;
      }
    }

    let fishMin = 1.0;
    let fishMax = 0.0;
    let fishSum = 0;
    for (let i = 0; i < this.fishStock.length; i++) {
      const s = this.fishStock[i];
      if (s < fishMin) {
        fishMin = s;
      }
      if (s > fishMax) {
        fishMax = s;
      }
      fishSum += s;
    }
    if (this.fishStock.length === 0) {
      fishMin = 0;
      fishMax = 0;
      fishSum = 0;
    }

    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      season: Math.floor(this.dayOfYear / DAYS_PER_SEASON),
      treesTotal,
      treesByStage,
      animalsBySpecies: [...this.animalPop],
      fishMin,
      fishMean: fishSum / this.fishStock.length,
      fishMax,
    };
  }

  /** Full serialisable state: everything that affects future ticks. */
  getState(): EcologyState {
    return {
      dayOfYear: this.dayOfYear,
      year: this.year,
      treeStage: Array.from(this.treeStage),
      animalPop: [...this.animalPop],
      fishStock: Array.from(this.fishStock),
      waterTileIndices: [...this.waterTileIndices],
      rng: this.rng.getState(),
      records: this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] })),
    };
  }

  /** Restore state produced by getState(). Rejects invalid state. */
  setState(state: EcologyState): void {
    if (typeof state !== 'object' || state === null) {
      throw new TypeError('ecology.setState: state must be an object');
    }

    const dayOfYear = state.dayOfYear;
    if (
      typeof dayOfYear !== 'number' ||
      !Number.isFinite(dayOfYear) ||
      Math.floor(dayOfYear) !== dayOfYear ||
      dayOfYear < -1 ||
      dayOfYear >= DAYS_PER_YEAR
    ) {
      throw new RangeError(
        `ecology.setState: dayOfYear must be an integer in [-1, ${DAYS_PER_YEAR - 1}], got ${dayOfYear}`,
      );
    }

    const year = state.year;
    if (
      typeof year !== 'number' ||
      !Number.isFinite(year) ||
      Math.floor(year) !== year ||
      year < 0
    ) {
      throw new RangeError(`ecology.setState: year must be a non-negative integer, got ${year}`);
    }

    const treeStageValue = state.treeStage;
    if (!Array.isArray(treeStageValue)) {
      throw new TypeError('ecology.setState: treeStage must be an array');
    }
    if (treeStageValue.length !== this.tiles.length) {
      throw new RangeError(
        `ecology.setState: treeStage must have exactly one entry per world tile (${this.tiles.length}), got ${treeStageValue.length}`,
      );
    }
    const treeStage = new Int8Array(treeStageValue.length);
    for (let i = 0; i < treeStageValue.length; i++) {
      const v = treeStageValue[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.floor(v) !== v) {
        throw new RangeError(`ecology.setState: treeStage[${i}] must be an integer`);
      }
      if (v < -1 || v > TREE_STAGE_COUNT - 1) {
        throw new RangeError(
          `ecology.setState: treeStage[${i}] must be in [-1, ${TREE_STAGE_COUNT - 1}], got ${v}`,
        );
      }
      treeStage[i] = v;
    }

    const animalPopValue = state.animalPop;
    if (!Array.isArray(animalPopValue) || animalPopValue.length !== SPECIES_COUNT) {
      throw new TypeError(
        `ecology.setState: animalPop must be an array of ${SPECIES_COUNT} numbers`,
      );
    }
    const animalPop: number[] = [];
    const animalCaps = getTuningAnimal().capBySpecies ?? [1200, 300, 150, 50];
    for (let s = 0; s < SPECIES_COUNT; s++) {
      const v = animalPopValue[s];
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.floor(v) !== v || v < 0) {
        throw new RangeError(`ecology.setState: animalPop[${s}] must be a non-negative integer`);
      }
      if (v > animalCaps[s]) {
        throw new RangeError(
          `ecology.setState: animalPop[${s}] must not exceed carrying capacity ${animalCaps[s]}, got ${v}`,
        );
      }
      animalPop[s] = v;
    }

    const fishStockValue = state.fishStock;
    if (!Array.isArray(fishStockValue)) {
      throw new TypeError('ecology.setState: fishStock must be an array');
    }
    const fishStock = new Float64Array(fishStockValue.length);
    for (let i = 0; i < fishStockValue.length; i++) {
      const v = fishStockValue[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
        throw new RangeError(`ecology.setState: fishStock[${i}] must be a non-negative number`);
      }
      fishStock[i] = v;
    }

    const waterTileIndicesValue = state.waterTileIndices;
    if (!Array.isArray(waterTileIndicesValue)) {
      throw new TypeError('ecology.setState: waterTileIndices must be an array');
    }
    const waterTileIndices: number[] = [];
    for (let i = 0; i < waterTileIndicesValue.length; i++) {
      const v = waterTileIndicesValue[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.floor(v) !== v || v < 0) {
        throw new RangeError(`ecology.setState: waterTileIndices[${i}] must be a non-negative integer`);
      }
      if (v >= this.tiles.length) {
        throw new RangeError(
          `ecology.setState: waterTileIndices[${i}] must be a tile index below ${this.tiles.length}, got ${v}`,
        );
      }
      waterTileIndices[i] = v;
    }

    if (fishStock.length !== waterTileIndices.length) {
      throw new RangeError(
        `ecology.setState: fishStock must have exactly one entry per water tile (${waterTileIndices.length}), got ${fishStock.length}`,
      );
    }

    const recordsValue = state.records;
    if (!Array.isArray(recordsValue)) {
      throw new TypeError('ecology.setState: records must be an array');
    }
    const records: EcologyYearlyRecord[] = [];
    for (let i = 0; i < recordsValue.length; i++) {
      const r = recordsValue[i];
      if (typeof r !== 'object' || r === null) {
        throw new RangeError(`ecology.setState: invalid record ${i}`);
      }
      records.push({
        year: r.year,
        treesTotal: r.treesTotal,
        treesByStage: [...r.treesByStage],
        treeBirths: r.treeBirths,
        treeDeaths: r.treeDeaths,
        animalsBySpecies: [...r.animalsBySpecies],
        animalBirths: r.animalBirths,
        animalDeaths: r.animalDeaths,
        fishMin: r.fishMin,
        fishMean: r.fishMean,
        fishMax: r.fishMax,
      });
    }

    // Validate rng state before any mutation so a rejected setState leaves the
    // ecology completely unmodified (atomic apply). The input is validated
    // exactly once and the validated words are reused for the assignment, so a
    // (potentially hostile) state vector is never re-read after mutation begins.
    const rngWords = Xoshiro128StarStar.validateState(state.rng as [number, number, number, number]);

    // Apply atomically: every field validated above, then mutate.
    this.dayOfYear = dayOfYear;
    this.year = year;
    this.treeStage = treeStage;
    this.animalPop = animalPop;
    this.fishStock = fishStock;
    this.waterTileIndices = waterTileIndices;
    this.rng.setState(rngWords);
    this.records.length = 0;
    this.records.push(...records);
    this.treeBirths = 0;
    this.treeDeaths = 0;
    this.animalBirths = 0;
    this.animalDeaths = 0;
  }

  /** Completed yearly records (copies). */
  yearlyRecords(): EcologyYearlyRecord[] {
    return this.records.map((r) => ({ ...r, treesByStage: [...r.treesByStage] }));
  }
  /** Apply a disaster effect to trees, animals, or fish. Returns true when state changed. */
  applyDisasterEffect(kind: DisasterEffect['kind'], x: number, y: number, amount: number): boolean {
    if (kind === 'treeLoss') {
      const index = y * this.width + x;
      if (index < 0 || index >= this.treeStage.length) return false;
      if (this.treeStage[index] !== TREE_NONE) {
        this.treeStage[index] = TREE_NONE;
        this.treeDeaths += 1;
        return true;
      }
      return false;
    }

    if (kind === 'animalLoss') {
      const total = this.animalPop.reduce((a, b) => a + b, 0);
      if (total === 0) return false;
      const loss = Math.floor(amount);
      if (loss <= 0) return false;
      for (let s = 0; s < SPECIES_COUNT; s++) {
        const share = Math.floor((loss * this.animalPop[s]) / total);
        this.animalPop[s] = Math.max(0, this.animalPop[s] - share);
        this.animalDeaths += share;
      }
      return true;
    }

    return false;
  }
}
