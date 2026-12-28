/**
 * Save and restore of who lives where. camp.ts spreadHomes keeps each
 * villager in its current home when it can, so homes are state: rebuilt
 * from scratch after a load, the town sat in other tents and houses than in
 * a continuous run, and births (a free slot at home) drifted apart.
 * The rebalance keys (population, houses, which houses stand at the last
 * rebalance) are saved too, so a load rebalances exactly when the
 * continuous run would.
 */

/** Homes in a save: one home index (or null) per genealogy record. */
export interface SavedHomes {
  of: Array<number | null>;
  /** Null when the next tick forces a rebalance (NaN in memory). */
  population: number | null;
  houses: number | null;
  standing: string;
}

function fail(message: string): never {
  throw new RangeError(`settlement.setState: ${message}`);
}

const key = (value: unknown, what: string): number | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    fail(`homes.${what} must be a non-negative integer or null`);
  return value;
};

/** Validate a saved `homes` field: undefined (older saves) or one home per
 *  genealogy record. Throws a RangeError before any mutation. */
export function readHomesSave(value: unknown, villagers: number): SavedHomes | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) fail('homes must be an object');
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.of)) fail('homes.of must be an array');
  if (v.of.length !== villagers)
    fail(`homes.of has ${v.of.length} entries but the genealogy has ${villagers} villagers`);
  const of = v.of.map((h: unknown, i) => key(h, `of[${i}]`));
  if (typeof v.standing !== 'string' || !/^[01]*$/.test(v.standing)) fail('homes.standing must be a string of 0 and 1');
  return { of, population: key(v.population, 'population'), houses: key(v.houses, 'houses'), standing: v.standing };
}

/** A rebalance key for a save: NaN (force a rebalance) becomes null. */
export const saveKey = (n: number): number | null => (Number.isNaN(n) ? null : n);

/** A rebalance key from a save: null becomes NaN. */
export const loadKey = (n: number | null): number => (n === null ? NaN : n);
