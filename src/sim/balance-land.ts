/**
 * What a balance run's town takes from its land: how far logging thinned the
 * trees near the camp, what the huts gathered and the houses built of it.
 */
import { buildingType } from './building.js';
import { FOREST_RADIUS, matureNear } from './land.js';
import { gatheringOf } from './systems/gathering.js';
import { loggingOf } from './systems/logging.js';
import type { Valley } from './valley.js';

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

/** Count the trees of a valley just founded; the returned function says what
 *  its town has taken since. */
export function watchLand({ settlement, ecology, world }: Valley): () => ForestThinning {
  const nearCamp = (): number => matureNear(ecology.treeStages(), world.width, settlement.getCamp());
  const nearStart = nearCamp();
  return () => ({
    felled: loggingOf(settlement)?.felled ?? 0,
    nearStart,
    nearEnd: nearCamp(),
    gatheredKg: { ...gatheringOf(settlement)?.brought },
    houses: Object.fromEntries(
      [...settlement.workingBuildingCounts()].filter(([typeId]) => buildingType(typeId).category === 'housing'),
    ),
  });
}
