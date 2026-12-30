/** The council and the wild food near the town: when it orders a fisher's or a
 *  forager's hut, and why. Where one can stand is on the board
 *  (systems/gathering.ts `gatheringSite`). */
import simData from '../../data/tuning.js';
import type { SimGathering } from '../../data/sim.d.js';
import { buildingType } from './building.js';
import { footprintFits } from './built-tiles.js';
import type { Problem, TownBoardKnowledge } from './council.js';
import { tileKey } from './position.js';

/** Problems are 'gather-<hut type id>'. */
const GATHER_PREFIX = 'gather-';
const hutOf = (problem: Problem): string => problem.id.slice(GATHER_PREFIX.length);
export const isGathering = (problem: Problem): boolean => problem.id.startsWith(GATHER_PREFIX);

/** The order that answers a gathering problem; null when it has no price. */
export function gatheringProject(
  problem: Problem,
  costs: ReadonlyMap<string, number>,
): { projectId: string; sentence: string } | null {
  const projectId = `build-${hutOf(problem)}`;
  return costs.has(projectId) ? { projectId, sentence: `Council orders ${projectId}: ${problem.reasons[0]}` } : null;
}

/** Where the board says the hut stands, by its water or meadow; undefined for
 *  any other problem, or when this meeting's orders took its ground (`claimed`,
 *  tileKeys). */
export function gatheringSite(
  problem: Problem,
  board: TownBoardKnowledge,
  claimed: ReadonlySet<number>,
): { readonly x: number; readonly y: number } | undefined {
  const site = isGathering(problem) ? board.gatheringSite?.(hutOf(problem)) : undefined;
  if (!site) return undefined;
  const { footprint } = buildingType(hutOf(problem));
  return footprintFits({ x: site.x, y: site.y, footprint }, (x, y) => !claimed.has(tileKey(x, y))) ? site : undefined;
}

const tuning: SimGathering = simData.gathering;
const {
  groups,
  groupOf,
  minVarietyForHealth,
}: { groups: string[]; groupOf: Record<string, string>; minVarietyForHealth: number } = simData.needs.food;

/** For a town short of food: below the camp's foundations (2.7 and up) and a
 *  town already starving (3), above every workshop's shortfall (2). */
const HUNGER_SEVERITY = 2.5;
/** For a dull diet: below every shortfall (1), above the civic buildings. */
const VARIETY_SEVERITY = 0.7;

/** Food groups (data/tuning.ts needs.food.groups) of which the store holds a
 *  day's food for `population`. */
function foodGroupsInStore(stocks: ReadonlyMap<string, number>, population: number): string[] {
  const kgOf = new Map<string, number>();
  for (const [id, kg] of stocks)
    if (groupOf[id] !== undefined) kgOf.set(groupOf[id], (kgOf.get(groupOf[id]) ?? 0) + kg);
  return [...kgOf]
    .filter(([, kg]) => kg >= population * simData.settlement.foodPerPersonPerDay)
    .map(([group]) => group);
}

/** A hut for each kind of wild food in reach that the town has no hut for,
 *  while food runs short or the table is dull. `problems`: those already found. */
export function gatheringProblems(board: TownBoardKnowledge, problems: ReadonlyArray<Problem>): Problem[] {
  if (board.standing === undefined || board.population <= 0) return [];
  // Severity 1 is a store that shrinks but outlasts the forecast.
  const hungry = problems.some((p) => p.id === 'food-shortfall' && p.severity >= 2);
  const variety = foodGroupsInStore(board.stocks, board.population).length;
  const dull = board.population >= tuning.minPopulation && variety < groups.length * minVarietyForHealth;
  if (!hungry && !dull) return [];
  const out: Problem[] = [];
  Object.entries(tuning.huts).forEach(([hut, { ground }], rank) => {
    if ((board.standing!.get(hut) ?? 0) + (board.underway?.get(hut) ?? 0) > 0) return;
    if (!board.gatheringSite?.(hut)) return;
    const why = hungry
      ? 'the store will not last, and wild food needs no harvest'
      : `only ${variety} of ${groups.length} food groups in store: a dull diet wears health and mood`;
    out.push({
      id: `${GATHER_PREFIX}${hut}`,
      severity: (hungry ? HUNGER_SEVERITY : VARIETY_SEVERITY) - rank * 0.01,
      reasons: [`${ground} in reach and nobody works it`, why],
    });
  });
  return out;
}
