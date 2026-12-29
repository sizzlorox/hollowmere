/** The council and the town's well: when it orders one, and where it is dug. */
import { buildingType } from './building.js';
import type { Problem, SiteContext, TownBoardKnowledge } from './council.js';
import { fitsOn } from './council-site.js';

/** The problem a town without a well has. */
export const WELL_PROBLEM = 'no-well';
/** Just below the survival foundations (2.7 and up): until the well is dug
 *  everyone walks to the river to drink, but the town can live that way. */
const WELL_SEVERITY = 2.6;
/** Tiles kept free between a new well and any building's corner, so people can
 *  stand all round it (the largest footprint reaches two tiles past its corner). */
const CLEARANCE = 3;

/** 'no-well' while none stands or is being dug. None for a board that does not
 *  post which buildings stand, or an empty town. */
export function wellProblems(board: TownBoardKnowledge): Problem[] {
  if (board.standing === undefined || board.population <= 0) return [];
  if ((board.standing.get('well') ?? 0) + (board.underway?.get('well') ?? 0) > 0) return [];
  return [
    {
      id: WELL_PROBLEM,
      severity: WELL_SEVERITY,
      reasons: [
        'no well stands or is being dug: everyone walks to the river to drink, and a fire would have no buckets',
      ],
    },
  ];
}

/** Where to dig: the candidate with the shortest walk from all the homes
 *  together that has room to stand round it (ties: lower x, then lower y), or
 *  null when none has. `claimed` (tileKeys): what this meeting has ordered. */
export function wellSite(context: SiteContext, claimed: ReadonlySet<number>): { x: number; y: number } | null {
  const fits = fitsOn(buildingType('well'), context, claimed);
  let best: { x: number; y: number } | null = null;
  let bestWalk = Infinity;
  for (const { x, y } of context.candidates) {
    let walk = 0;
    for (const h of context.homes) walk += Math.abs(x - h.x) + Math.abs(y - h.y);
    if (walk > bestWalk || (best !== null && walk === bestWalk && (x > best.x || (x === best.x && y > best.y))))
      continue;
    if (!fits({ x, y })) continue;
    if (context.buildings.some((b) => Math.max(Math.abs(b.x - x), Math.abs(b.y - y)) < CLEARANCE)) continue;
    best = { x, y };
    bestWalk = walk;
  }
  return best;
}
