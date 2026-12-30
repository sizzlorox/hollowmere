/**
 * How the council's personality (elders.ts) bends its planning: how full the
 * town may get, how much it wants in store, and which of two needs as urgent
 * it answers first. A personality of 0.5 bends nothing, and none outranks a
 * crisis: any council helps a starving or freezing town the same way.
 */
import simData from '../../data/tuning.js';
import type { SimElders } from '../../data/sim.d.js';
import type { CouncilPersonality, Problem } from './council.js';
import { leaning } from './elders.js';

const { rankLean, housingLean, reserveLean }: SimElders = simData.council.elders;

/** The camp's foundations (2.7 and up) and crises (3) rank from here up. */
const PRESSING_SEVERITY = 2.7;
/** How near to them the elders' wishes can lift anything else. */
const MOST_WISHED_FOR = PRESSING_SEVERITY - 0.01;

/** Housing occupancy from which the council calls for houses: an expansionist
 *  one builds ahead of its people, and none leaves them without a bed longer. */
export const occupancyWanted = (threshold: number, { expansionism }: CouncilPersonality): number =>
  threshold - Math.max(0, expansionism - 0.5) * housingLean;

/** The stock the council wants, in times what the town will use: a cautious
 *  one lays in more. */
export const reserveWanted = (margin: number, { caution }: CouncilPersonality): number =>
  margin * (1 + (caution - 0.5) * reserveLean);

/** True when the council would rather sow than hunt. */
export const farmsFirst = ({ farmingFirst }: CouncilPersonality): boolean => leaning(farmingFirst) > 0;

/** The problems each `side` of an `axis` of the personality cares about most. */
const CARES: ReadonlyArray<{
  readonly about: RegExp;
  readonly axis: keyof CouncilPersonality;
  readonly side: -1 | 1;
  readonly reason: string;
}> = [
  { about: /^(food|grain)-shortfall$/, axis: 'farmingFirst', side: 1, reason: 'the elders put farming first' },
  { about: /^gather-/, axis: 'farmingFirst', side: -1, reason: 'the elders put hunting and gathering first' },
  { about: /^housing-shortage$/, axis: 'expansionism', side: 1, reason: 'the elders want the town to grow' },
  { about: /^(storage-|firewood-shortfall$)/, axis: 'caution', side: 1, reason: 'the elders want to be safe' },
];

/** `problems` with those the elders care about moved up among their equals,
 *  and those they care little about moved down. */
export function rankByStyle(problems: readonly Problem[], personality: CouncilPersonality): Problem[] {
  return problems.map((problem) => {
    const care = CARES.find(({ about }) => about.test(problem.id));
    if (!care || problem.severity >= PRESSING_SEVERITY) return problem;
    const wish = (personality[care.axis] - 0.5) * care.side * rankLean;
    return {
      ...problem,
      severity: Math.min(MOST_WISHED_FOR, problem.severity + wish),
      reasons: leaning(personality[care.axis]) === care.side ? [...problem.reasons, care.reason] : problem.reasons,
    };
  });
}
