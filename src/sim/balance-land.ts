/**
 * The land under a headless balance run: the town founded on its live forest,
 * the land's days lived along with the town's, and how far logging thinned the
 * trees near the camp.
 */
import { TICKS_PER_DAY } from './config.js';
import { foundLand, liveDay, matureNear } from './land.js';
import { Settlement } from './settlement.js';
import { loggingOf } from './systems/logging.js';
import type { World } from './worldgen.js';

/** Trees the loggers felled, and the mature trees near the camp (matureNear)
 *  at the start and the end of a run. */
export interface ForestThinning {
  felled: number;
  nearStart: number;
  nearEnd: number;
}

export interface TownOnLand {
  readonly settlement: Settlement;
  /** One town tick, and the land's day when it ends one. */
  tick(): void;
  thinning(): ForestThinning;
}

export function foundTownOnLand(seed: number, world: World): TownOnLand {
  const land = foundLand(seed, world);
  const settlement = new Settlement(seed, world, { forest: land.ecology.trees });
  const nearCamp = (): number => matureNear(land.ecology.treeStages(), world.width, settlement.getCamp());
  const nearStart = nearCamp();
  return {
    settlement,
    tick() {
      settlement.tick();
      if (settlement.getTickCount() % TICKS_PER_DAY === 0) liveDay(land, settlement);
    },
    thinning: () => ({ felled: loggingOf(settlement)?.felled ?? 0, nearStart, nearEnd: nearCamp() }),
  };
}
