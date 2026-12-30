/**
 * Species-level animal population dynamics: how many rabbits, deer, boar and
 * wolves are born, starve, freeze and are eaten each day.
 *
 * This decides the *numbers*; src/sim/animals.ts decides *which* individuals
 * those numbers are (the hungriest starve, prey nearest a wolf is eaten,
 * newborns appear next to a parent). Draws come from the ecology PRNG stream in
 * a fixed order, so the populations are deterministic for a given seed.
 */

import type { Xoshiro128StarStar } from './rng.js';
import simData from '../../data/tuning.js';
import type { SimEcology } from '../../data/sim.d.js';

export const SPECIES_RABBIT = 0;
export const SPECIES_DEER = 1;
export const SPECIES_BOAR = 2;
export const SPECIES_WOLF = 3;
export const SPECIES_COUNT = 4;

const tuning = (simData.ecology as unknown as SimEcology).animal;

/** Carrying capacity per species. */
export function speciesCaps(): number[] {
  return tuning.capBySpecies ?? [1200, 300, 150, 50];
}

/** Outcome of one day of population dynamics. All arrays are per species. */
export interface PopulationDay {
  /** Population at the end of the day. */
  pop: number[];
  births: number;
  /** Deaths from starvation, winter and wolf starvation (not predation). */
  died: number[];
  /** Herbivores eaten by wolves. */
  eaten: number[];
}

/** Initial populations at a fraction of carrying capacity. */
export function initPopulations(rng: Xoshiro128StarStar): number[] {
  const caps = speciesCaps();
  const pop = new Array<number>(SPECIES_COUNT);
  for (let s = 0; s < SPECIES_COUNT; s++) {
    pop[s] = Math.max(1, Math.floor(caps[s] * (0.1 + 0.2 * rng.nextFloat())));
  }
  return pop;
}

function countHits(rng: Xoshiro128StarStar, trials: number, prob: number): number {
  let hits = 0;
  for (let i = 0; i < trials; i++) {
    if (rng.nextFloat() < prob) {
      hits += 1;
    }
  }
  return hits;
}

/** One day: herbivores breed and starve against capacity; wolves eat, breed and starve. */
export function stepPopulations(current: readonly number[], rng: Xoshiro128StarStar, winter: boolean): PopulationDay {
  const caps = speciesCaps();
  const breedChance = tuning.breedChancePerDay ?? [0.02, 0.008, 0.006, 0.02];
  const starveChance = tuning.starveChancePerDay ?? [0.005, 0.003, 0.003, 0.005];
  const winterDeathRate = tuning.winterDeathRate ?? [0.005, 0.003, 0.003, 0.003];
  const predation = tuning.predation ?? { wolfEatsRabbit: 0.0002, wolfEatsDeer: 0.0001, wolfEatsBoar: 0.00005 };

  const pop = [...current];
  const died = new Array<number>(SPECIES_COUNT).fill(0);
  const eaten = new Array<number>(SPECIES_COUNT).fill(0);
  let births = 0;

  // Herbivores: rabbit, deer, boar.
  for (let s = 0; s < SPECIES_WOLF; s++) {
    const density = current[s] / caps[s];
    // Breeding: more likely when below carrying capacity.
    const born = countHits(rng, current[s], breedChance[s] * (1 - density));
    pop[s] += born;
    births += born;
    // Starvation: more likely near/above carrying capacity.
    const starved = countHits(rng, pop[s], starveChance[s] * Math.max(0, density - 0.5) * 2);
    pop[s] = Math.max(0, pop[s] - starved);
    died[s] += starved;
    if (winter) {
      const winterDeaths = Math.floor(pop[s] * winterDeathRate[s]);
      pop[s] = Math.max(0, pop[s] - winterDeaths);
      died[s] += winterDeaths;
    }
    // Hard cap at carrying capacity.
    if (pop[s] > caps[s]) {
      pop[s] = caps[s];
    }
  }

  // Wolves: predators. Eat herbivores; breed on food; starve without it.
  const wolfPop = current[SPECIES_WOLF];
  const preyKeys = ['wolfEatsRabbit', 'wolfEatsDeer', 'wolfEatsBoar'] as const;
  let totalEaten = 0;
  for (let prey = 0; prey < SPECIES_WOLF; prey++) {
    const wanted = Math.floor(current[prey] * predation[preyKeys[prey]] * wolfPop);
    const actual = Math.min(wanted, current[prey], pop[prey]);
    pop[prey] = Math.max(0, pop[prey] - actual);
    eaten[prey] = actual;
    totalEaten += actual;
  }

  // Food factor: 0 = starving, 1 = well fed.
  const foodFactor = Math.min(1, totalEaten / Math.max(1, wolfPop * 2));
  const wolfCap = caps[SPECIES_WOLF];
  const wolfBirths = countHits(rng, wolfPop, breedChance[SPECIES_WOLF] * foodFactor * (1 - wolfPop / wolfCap));
  const wolfDeaths = countHits(rng, wolfPop, starveChance[SPECIES_WOLF] * (1 - foodFactor));
  pop[SPECIES_WOLF] = Math.min(wolfCap, Math.max(0, pop[SPECIES_WOLF] + wolfBirths - wolfDeaths));
  births += wolfBirths;
  died[SPECIES_WOLF] += wolfDeaths;
  if (winter) {
    const wd = Math.floor(pop[SPECIES_WOLF] * winterDeathRate[SPECIES_WOLF]);
    pop[SPECIES_WOLF] = Math.max(0, pop[SPECIES_WOLF] - wd);
    died[SPECIES_WOLF] += wd;
  }
  return { pop, births, died, eaten };
}
