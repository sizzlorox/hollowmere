/** The haul jobs that still have something to do. */
import type { Entity } from './ecs.js';
import type { HaulJob } from './haul.js';

type HaulRow = readonly [Entity, HaulJob];

const NONE: readonly HaulRow[] = Object.freeze([]);

/**
 * The rows of `jobs` not delivered yet, in order. Workers' load jobs stay in
 * the world between loads and a day's finished trips until midnight, so most
 * jobs are delivered on most ticks: the haul system sorts them out once a
 * tick, not once a pass.
 */
export function haulsUnderWay(jobs: Iterable<HaulRow>): readonly HaulRow[] {
  let out: HaulRow[] | null = null;
  for (const row of jobs) if (row[1].state !== 'delivered') (out ??= []).push(row);
  return out ?? NONE;
}
