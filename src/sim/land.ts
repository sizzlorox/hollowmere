/**
 * The land a town is founded on: its climate and its ecology, day 0 already
 * lived through. The worker and the headless balance runs found theirs here,
 * so both towns fell the same forest.
 */
import { coveredTiles } from './built-tiles.js';
import { Climate } from './climate.js';
import { Ecology } from './ecology.js';
import { MATURE_STAGE } from './ecology-trees.js';
import type { ObservedTown } from './observed-town.js';
import type { World } from './worldgen.js';

export interface Land {
  readonly climate: Climate;
  readonly ecology: Ecology;
}

export function foundLand(seed: number, world: World): Land {
  const climate = new Climate(seed);
  const ecology = new Ecology(seed, world);
  // Two climate days, then the ecology's day 0, before the first tick.
  climate.advanceDay();
  climate.advanceDay();
  ecology.advanceDay(climate.snapshot());
  return { climate, ecology };
}

/** One game day of the land with no worker to run it (headless runs). */
export function liveDay({ climate, ecology }: Land, town?: ObservedTown): void {
  climate.advanceDay();
  ecology.advanceDay(climate.snapshot());
  if (town) ecology.trees.clearGround(townGround(town));
}

/** How far from the camp fire a run counts the trees its loggers thin. */
export const FOREST_RADIUS = 25;

/** Mature trees standing within FOREST_RADIUS tiles of `at`. */
export function matureNear(stages: ArrayLike<number>, width: number, at: { x: number; y: number }): number {
  let n = 0;
  for (let i = 0; i < stages.length; i++) {
    if (stages[i] >= MATURE_STAGE && Math.hypot((i % width) - at.x, Math.floor(i / width) - at.y) <= FOREST_RADIUS) n++;
  }
  return n;
}

/** Every tile the town has taken (building sites, fields, roads), where no
 *  tree stands; repeats allowed. */
export function* townGround(town: ObservedTown): Generator<{ x: number; y: number }> {
  for (const b of town.getBuildingSites()) yield* coveredTiles(b);
  for (const f of town.getFields()) yield* f.tiles;
  for (const key of town.getRoadTiles()) {
    const [x, y] = key.split(',').map(Number);
    yield { x, y };
  }
}
