/** The council and the town's stores: when it orders a storehouse or a cellar,
 *  and why. What the stores hold and expect is on the board
 *  (systems/stores.ts). */
import simData from '../../data/tuning.js';
import type { SimStoreKeeping } from '../../data/sim.d.js';
import type { Problem, StorageKnowledge, TownBoardKnowledge } from './council.js';
import { storeToBuild } from './storage.js';

const tuning: SimStoreKeeping = simData.storeKeeping;

interface Order {
  readonly projectId: string;
  /** How the order reads in the chronicle. */
  readonly sentence: string;
}
/** What answers a storage problem, by problem id: a store that keeps goods
 *  cold or one that does not, and why. */
const ANSWERS: Readonly<Record<string, { readonly cold: boolean; readonly because: string }>> = {
  'storage-full': { cold: false, because: 'the stores are filling up' },
  'storage-rot': { cold: true, because: 'food is spoiling' },
};
export const isStorageProblem = (problem: Problem): boolean => Object.hasOwn(ANSWERS, problem.id);

/** The order that answers a storage problem; null when it has no price. */
export function storageProject(problem: Problem, costs: ReadonlyMap<string, number>): Order | null {
  const { cold, because } = ANSWERS[problem.id];
  const projectId = storeToBuild(cold);
  return projectId !== undefined && costs.has(projectId)
    ? { projectId, sentence: `Council orders a ${projectId}: ${because}` }
    : null;
}

/** Above every workshop's shortfall (2), below the well and the foundations:
 *  what comes in now is lost. */
const FULL_SEVERITY = 2.4;
/** Below the shortfalls that cannot wait (2), above a store that shrinks (1). */
const FILLING_SEVERITY = 1.6;
/** Below every shortfall, above the civic buildings (0.5). */
const ROT_SEVERITY = 0.6;

const kg = (n: number): string => `${Math.round(n)} kg`;

/** A storehouse when the stock expected by the next harvest nearly fills the
 *  room there is and is being built; a cellar once it would keep a fair share
 *  of the town's meals from rotting. None for a board without the stores. */
export function storageProblems({ storage, population, consumptionPerMonth }: TownBoardKnowledge): Problem[] {
  if (storage === undefined || population <= 0) return [];
  const out: Problem[] = [];
  const room = storage.capacityKg + storage.orderedKg;
  if (storage.expectedKg >= room * tuning.nearlyFullShare) {
    const full = storage.storedKg >= room * tuning.fullShare;
    out.push({
      id: 'storage-full',
      severity: full ? FULL_SEVERITY : FILLING_SEVERITY,
      reasons: [fillReason(storage, room)],
    });
  }
  const saves = storage.cellarSavesKgPerMonth;
  const eaten = consumptionPerMonth.get('food') ?? 0;
  if (population >= tuning.cellarMinPopulation && saves > 0 && saves >= eaten * tuning.cellarSavesShare) {
    out.push({
      id: 'storage-rot',
      severity: ROT_SEVERITY,
      reasons: [
        `food is spoiling: a ${storeToBuild(true)} would keep ${kg(saves)} a month from rotting, and the town eats ${kg(eaten)}`,
      ],
    });
  }
  return out;
}

function fillReason({ storedKg, expectedKg }: StorageKnowledge, room: number): string {
  const now = `${kg(storedKg)} of goods and room for ${kg(room)}`;
  return expectedKg > storedKg ? `${now}; ${kg(expectedKg)} expected by the next harvest` : now;
}
