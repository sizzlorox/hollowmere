/**
 * Validation of serialised ecology state (save files). Each parser throws on
 * bad input without side effects, so Ecology.setState can validate every field
 * before mutating anything.
 */

import { SPECIES_COUNT, speciesCaps } from './animal-population.js';

/** One completed year of ecology history. */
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

export function intInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

export function parseAnimalPop(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== SPECIES_COUNT) {
    throw new TypeError(`ecology.setState: animalPop must be an array of ${SPECIES_COUNT} numbers`);
  }
  const caps = speciesCaps();
  const pop: number[] = [];
  for (let s = 0; s < SPECIES_COUNT; s++) {
    const v: unknown = value[s];
    if (!intInRange(v, 0, Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`ecology.setState: animalPop[${s}] must be a non-negative integer`);
    }
    if (v > caps[s]) {
      throw new RangeError(`ecology.setState: animalPop[${s}] must not exceed carrying capacity ${caps[s]}, got ${v}`);
    }
    pop.push(v);
  }
  return pop;
}

export function parseFish(
  stockValue: unknown,
  indexValue: unknown,
  tileCount: number,
): { fishStock: Float64Array; waterTileIndices: number[] } {
  if (!Array.isArray(stockValue)) {
    throw new TypeError('ecology.setState: fishStock must be an array');
  }
  const fishStock = new Float64Array(stockValue.length);
  for (let i = 0; i < stockValue.length; i++) {
    const v: unknown = stockValue[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new RangeError(`ecology.setState: fishStock[${i}] must be a non-negative number`);
    }
    fishStock[i] = v;
  }
  if (!Array.isArray(indexValue)) {
    throw new TypeError('ecology.setState: waterTileIndices must be an array');
  }
  const waterTileIndices: number[] = [];
  for (let i = 0; i < indexValue.length; i++) {
    const v: unknown = indexValue[i];
    if (!intInRange(v, 0, Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`ecology.setState: waterTileIndices[${i}] must be a non-negative integer`);
    }
    if (v >= tileCount) {
      throw new RangeError(
        `ecology.setState: waterTileIndices[${i}] must be a tile index below ${tileCount}, got ${v}`,
      );
    }
    waterTileIndices.push(v);
  }
  if (fishStock.length !== waterTileIndices.length) {
    throw new RangeError(
      `ecology.setState: fishStock must have exactly one entry per water tile (${waterTileIndices.length}), got ${fishStock.length}`,
    );
  }
  return { fishStock, waterTileIndices };
}

export function parseRecords(value: unknown): EcologyYearlyRecord[] {
  if (!Array.isArray(value)) {
    throw new TypeError('ecology.setState: records must be an array');
  }
  return value.map((r: EcologyYearlyRecord, i) => {
    if (typeof r !== 'object' || r === null) {
      throw new RangeError(`ecology.setState: invalid record ${i}`);
    }
    return {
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
    };
  });
}
