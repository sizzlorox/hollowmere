/**
 * A town on its land: how it is founded, and what happens as its day turns.
 * The worker and the headless balance runs both play their towns through here.
 */
import { TICKS_PER_DAY } from './config.js';
import { Council, type CouncilDecision } from './council.js';
import { holdCouncil, isCouncilTick } from './council-meeting.js';
import { foundLand, liveDay, townGround, type Land } from './land.js';
import { Settlement } from './settlement.js';
import type { World } from './worldgen.js';

export interface PlayedTown extends Land {
  readonly settlement: Settlement;
  readonly council: Council;
  readonly world: World;
}

/** What the council decided, and whether the town took it up. */
export interface CouncilOutcome {
  readonly decision: CouncilDecision;
  readonly ordered: boolean;
}

/** Fell the trees on the building sites, fields and roads, or a house could go
 *  up inside a grove and draw through its trees. */
function clearTownGround({ ecology, settlement }: PlayedTown): void {
  ecology.trees.clearGround(townGround(settlement));
}

export function foundTown(seed: number, world: World, settlers?: number): PlayedTown {
  const { climate, ecology } = foundLand(seed, world);
  const settlement = new Settlement(seed, world, { settlers, forest: ecology.trees, waters: ecology.fish });
  const town = { settlement, climate, ecology, council: new Council(seed), world };
  clearTownGround(town);
  return town;
}

/**
 * What follows the settlement's own tick: as a day turns, the land's day, then
 * the council, then the felling, so neither a seedling of the day nor a tree on
 * a site just ordered stands on taken ground. Call once after each tick.
 */
export function turnDay(town: PlayedTown): CouncilOutcome[] {
  const { settlement, council, world } = town;
  const tick = settlement.getTickCount();
  const dayTurns = tick % TICKS_PER_DAY === 0;
  if (dayTurns) liveDay(town);
  const outcomes = (isCouncilTick(tick) ? holdCouncil(council, settlement, world) : []).map((decision) => ({
    decision,
    ordered: decision.type === 'project' && Boolean(decision.projectId) && settlement.applyProject(decision),
  }));
  if (dayTurns) clearTownGround(town);
  return outcomes;
}
