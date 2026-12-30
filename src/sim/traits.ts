/**
 * What people are like (BRIEF: "genetic-ish personality traits ... partly
 * inherited from parents"). A villager's traits follow from the town's seed,
 * the villager's genealogy id and the parents alone, so drawing them moves no
 * other dice of the town.
 */
import simData from '../../data/tuning.js';
import type { SimVillager } from '../../data/sim.d.js';
import { Xoshiro128StarStar } from './rng.js';
import type { TraitSet } from './villager.js';

const { traitMin, traitMax, traitDrift }: SimVillager = simData.villager;

/** Every trait, in the order they are drawn. */
export const TRAITS: ReadonlyArray<keyof TraitSet> = ['diligence', 'sociability', 'bravery', 'frugality'];

/** True when a saved `value` can be a trait's amount. */
export const isTraitAmount = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

function traitSet(of: (trait: keyof TraitSet) => number): TraitSet {
  return Object.fromEntries(TRAITS.map((trait) => [trait, of(trait)])) as unknown as TraitSet;
}

const diceOf = (seed: number, id: number): Xoshiro128StarStar =>
  new Xoshiro128StarStar(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(id + 1, 0x85ebca6b));

/** The traits genealogy record `id`, who came from elsewhere, brings along. */
export function settlerTraits(seed: number, id: number): TraitSet {
  const dice = diceOf(seed, id);
  return traitSet(() => traitMin + dice.nextFloat() * (traitMax - traitMin));
}

/** The traits record `id` is born with: halfway between its parents', give or
 *  take `traitDrift`. */
export function childTraits(seed: number, id: number, mother: TraitSet, father: TraitSet): TraitSet {
  const dice = diceOf(seed, id);
  return traitSet((trait) => {
    const drift = (dice.nextFloat() * 2 - 1) * traitDrift;
    return Math.min(1, Math.max(0, (mother[trait] + father[trait]) / 2 + drift));
  });
}
