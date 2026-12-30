/** The council and stone: when it opens a quarry, and when a wooden house comes
 *  down for a stone one. Where the deposit lies and which house is next are on
 *  the board (systems/stonework.ts). */
import simData from '../../data/tuning.js';
import type { SimStonework } from '../../data/sim.d.js';
import { buildingType } from './building.js';
import type { CouncilDecision, Problem, TownBoardKnowledge } from './council.js';
import { goodsName } from './items.js';

const tuning: SimStonework = simData.stonework;

interface Point {
  readonly x: number;
  readonly y: number;
}
interface Work {
  readonly severity: number;
  readonly projectId: string;
  /** How the order reads in the chronicle. */
  readonly order: string;
  /** Where the board says it goes. */
  site(board: TownBoardKnowledge): Point | null | undefined;
}
/** What the council wants of stone, by problem id. Both are for a town with
 *  nothing more pressing: below its comforts (0.4). */
const WORKS: Readonly<Record<string, Work>> = {
  'stone-quarry': {
    severity: 0.3,
    projectId: 'build-quarry',
    order: 'a quarry on the stone deposit',
    site: (board) => board.quarrySite?.(),
  },
  'stone-house': {
    severity: 0.2,
    projectId: 'rebuild-stoneHouse',
    order: 'a stone house in place of the wooden one',
    site: (board) => board.oldHouse?.(),
  },
};
const workOf = (problem: Problem) => (Object.hasOwn(WORKS, problem.id) ? WORKS[problem.id] : undefined);

export const isStonework = (problem: Problem): boolean => workOf(problem) !== undefined;

/** The order that answers a stonework problem; null when it has no price. */
export function stoneworkProject(
  problem: Problem,
  costs: ReadonlyMap<string, number>,
): { projectId: string; sentence: string } | null {
  const { projectId, order } = workOf(problem)!;
  return costs.has(projectId) ? { projectId, sentence: `Council orders ${order}` } : null;
}

/** Where the board says the work goes; undefined for any other problem, or
 *  when one of this meeting's `orders`, a repair say, already has the tile for
 *  its building or road. */
export function stoneworkSite(
  problem: Problem,
  board: TownBoardKnowledge,
  orders: ReadonlyArray<CouncilDecision>,
): Point | undefined {
  const site = workOf(problem)?.site(board);
  const isTaken = orders.some(
    ({ site: at, buildingTypeId, roadTiles }) =>
      roadTiles?.includes(`${site?.x},${site?.y}`) ||
      (at &&
        buildingTypeId &&
        buildingType(buildingTypeId).footprint.some((f) => at.x + f.dx === site?.x && at.y + f.dy === site.y)),
  );
  return site && !isTaken ? site : undefined;
}

/** A quarry for a settled town with stone in reach; a stone house while the
 *  store holds all it takes. Neither while food runs short (`problems`: those
 *  already found): both take hands from the fields. */
export function stoneworkProblems(board: TownBoardKnowledge, problems: ReadonlyArray<Problem>): Problem[] {
  if (board.standing === undefined || board.population < tuning.minPopulation) return [];
  // Severity 1 is a store that shrinks but outlasts the forecast.
  if (problems.some((p) => (p.id === 'food-shortfall' && p.severity >= 2) || p.id === 'housing-shortage')) return [];
  const has = (typeId: string): boolean => (board.standing!.get(typeId) ?? 0) + (board.underway?.get(typeId) ?? 0) > 0;
  const out: Problem[] = [];
  const want = (id: keyof typeof WORKS, reasons: string[]): void => {
    if (WORKS[id].site(board)) out.push({ id, severity: WORKS[id].severity, reasons });
  };
  if (!has('quarry'))
    want('stone-quarry', [
      'stone in reach and nobody digs it',
      'wooden houses can give way to stone ones once there is stone',
    ]);
  if (
    tuning.upgradeSeasons.includes(board.season) &&
    !board.burning &&
    (board.underway?.get('stoneHouse') ?? 0) === 0
  ) {
    const materials = [...buildingType('stoneHouse').materials];
    if (materials.every(([id, qty]) => (board.stocks.get(id) ?? 0) >= qty)) {
      want('stone-house', [
        `${materials.map(([id, qty]) => `${qty} ${goodsName(id)}`).join(' and ')} in store`,
        'a stone house lasts longer and burns less firewood',
      ]);
    }
  }
  return out;
}
