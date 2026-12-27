/**
 * A town on its land: how it is founded, and what happens as its day turns.
 * The worker and the headless balance runs both play their towns through here.
 */
import { TICKS_PER_DAY } from './config.js';
import { Council, type CouncilDecision } from './council.js';
import { holdCouncil, isCouncilTick } from './council-meeting.js';
import { foundLand, liveDay, type Land } from './land.js';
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

export function foundTown(seed: number, world: World, settlers?: number): PlayedTown {
  const { climate, ecology } = foundLand(seed, world);
  const settlement = new Settlement(seed, world, { settlers, forest: ecology.trees, waters: ecology.fish });
  return { settlement, climate, ecology, council: new Council(seed), world };
}

/** The land's day, when the town's tick has ended one. Call after each town tick. */
export function turnLand(town: PlayedTown): void {
  if (town.settlement.getTickCount() % TICKS_PER_DAY === 0) liveDay(town);
}

/** The council's meeting, when this tick is due one. Call after turnLand. */
export function meetCouncil({ settlement, council, world }: PlayedTown): CouncilOutcome[] {
  if (!isCouncilTick(settlement.getTickCount())) return [];
  return holdCouncil(council, settlement, world).map((decision) => ({
    decision,
    ordered: decision.type === 'project' && Boolean(decision.projectId) && settlement.applyProject(decision),
  }));
}
