/**
 * The whole game: a town, the land it stands on and the council that runs it,
 * and the one way they go through time together. The browser's worker
 * (worker/lifecycle.ts), `npm run sim`, `npm run balance` and the headless
 * checks all found their game here and tick it here, so a seed has one history.
 */
import type { Climate } from './climate.js';
import { TICKS_PER_DAY } from './config.js';
import { Council, type CouncilDecision } from './council.js';
import { holdCouncil, holdElection, isCouncilTick } from './council-meeting.js';
import type { Ecology } from './ecology.js';
import { foundLand, liveDay, townGround } from './land.js';
import { Settlement } from './settlement.js';
import { generateWorld, type World } from './worldgen.js';

export interface Valley {
  readonly world: World;
  readonly climate: Climate;
  readonly ecology: Ecology;
  readonly settlement: Settlement;
  readonly council: Council;
}

/** One thing the council decided, or the election of its elders, and whether
 *  the town took it up. It does not take up what the council put off, nor what
 *  its store cannot pay for, and an election leaves nothing to take up. */
export interface CouncilOrder {
  readonly decision: CouncilDecision;
  readonly applied: boolean;
}

/**
 * Found the game of `seed`: its map, day 0's weather and wildlife, the
 * settlers and their council, before the first tick.
 * @param options.settlers as Settlement's: 0 for a land with no one on it.
 */
export function foundValley(seed: number, options: { settlers?: number } = {}): Valley {
  const world = generateWorld(seed);
  const { climate, ecology } = foundLand(seed, world);
  const settlement = new Settlement(seed, world, {
    settlers: options.settlers,
    forest: ecology.trees,
    waters: ecology.fish,
    climate,
  });
  const valley = { world, climate, ecology, settlement, council: new Council(seed) };
  clearTownGround(valley);
  return valley;
}

const NONE: readonly CouncilOrder[] = [];

/**
 * One game minute: the town's, then the animals' walk through it. As a day
 * turns the land lives its day; then the council meets, if it is due. Returns
 * what the council decided, in order.
 */
export function tickValley(valley: Valley): readonly CouncilOrder[] {
  const { settlement, ecology } = valley;
  const minuteOfDay = settlement.getTickCount() % TICKS_PER_DAY;
  settlement.tick();
  ecology.moveAnimals(minuteOfDay);
  const tick = settlement.getTickCount();
  const dayTurned = tick % TICKS_PER_DAY === 0;
  if (dayTurned) liveDay(valley);
  const orders = isCouncilTick(tick) ? meet(valley) : NONE;
  if (dayTurned) {
    clearTownGround(valley);
    chillClimate(valley);
  }
  return orders;
}

function meet({ council, settlement, world }: Valley): CouncilOrder[] {
  const decisions = [...holdElection(council, settlement), ...holdCouncil(council, settlement, world)];
  return decisions.map((decision) => ({
    decision,
    applied: decision.type === 'project' && settlement.applyProject(decision),
  }));
}

/** The town fells the trees on the ground it takes, or a house could go up
 *  inside a grove and draw through its trees. Last in the day, so no seedling
 *  of the day, nor a tree on a site just ordered, stands in the next frame. */
function clearTownGround({ ecology, settlement }: Valley): void {
  ecology.trees.clearGround(townGround(settlement));
}

/** While a forced cold snap is on, the valley's weather is that cold too. */
export function chillClimate({ climate, settlement }: Pick<Valley, 'climate' | 'settlement'>): void {
  const snapC = settlement.coldSnapC();
  if (snapC === null) return;
  const state = climate.getState();
  if (state.temperature > snapC) climate.setState({ ...state, temperature: snapC });
}
