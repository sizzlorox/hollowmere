/**
 * The land under a headless balance run: the town founded on its live forest,
 * the land's days lived along with the town's, and how far logging thinned the
 * trees near the camp.
 */
import { buildingType } from './building.js';
import { TICKS_PER_DAY } from './config.js';
import { FOREST_RADIUS, foundLand, liveDay, matureNear } from './land.js';
import { Settlement } from './settlement.js';
import { gatheringOf } from './systems/gathering.js';
import { loggingOf } from './systems/logging.js';
import type { World } from './worldgen.js';

/** Trees the loggers felled, and the mature trees near the camp (matureNear)
 *  at the start and the end of a run. */
export interface ForestThinning {
  felled: number;
  nearStart: number;
  nearEnd: number;
  /** Fish and wild food the huts gathered, by good; absent in checkpoints from before them. */
  gatheredKg?: Record<string, number>;
  /** Houses standing at the end, by building type; absent in checkpoints from before stone ones. */
  houses?: Record<string, number>;
}

/** The report's lines on what each town took from its land. */
export function landLines(perSeed: ReadonlyArray<{ seed: number; forest?: ForestThinning }>): string[] {
  return perSeed.flatMap(({ seed, forest: f }) => {
    if (!f) return [];
    const kg = Object.entries(f.gatheredKg ?? {}).map(([good, n]) => `${good} ${n.toFixed(0)} kg`);
    const houses = Object.entries(f.houses ?? {}).map(([typeId, n]) => `${typeId} ${n}`);
    return [
      `logging seed ${seed}: ${f.felled} trees felled; mature trees within ${FOREST_RADIUS} tiles of the camp ${f.nearStart} -> ${f.nearEnd}`,
      ...(kg.length > 0 ? [`gathering seed ${seed}: ${kg.join(', ')}`] : []),
      ...(houses.length > 0 ? [`houses seed ${seed}: ${houses.join(', ')}`] : []),
    ];
  });
}

export interface TownOnLand {
  readonly settlement: Settlement;
  /** One town tick, and the land's day when it ends one. */
  tick(): void;
  thinning(): ForestThinning;
}

export function foundTownOnLand(seed: number, world: World): TownOnLand {
  const land = foundLand(seed, world);
  const settlement = new Settlement(seed, world, {
    forest: land.ecology.trees,
    waters: land.ecology.fish,
    climate: land.climate,
  });
  const nearCamp = (): number => matureNear(land.ecology.treeStages(), world.width, settlement.getCamp());
  const nearStart = nearCamp();
  return {
    settlement,
    tick() {
      settlement.tick();
      if (settlement.getTickCount() % TICKS_PER_DAY === 0) liveDay(land, settlement);
    },
    thinning: () => ({
      felled: loggingOf(settlement)?.felled ?? 0,
      nearStart,
      nearEnd: nearCamp(),
      gatheredKg: { ...gatheringOf(settlement)?.brought },
      houses: Object.fromEntries(
        [...settlement.workingBuildingCounts()].filter(([typeId]) => buildingType(typeId).category === 'housing'),
      ),
    }),
  };
}
