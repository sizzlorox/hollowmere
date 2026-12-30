/**
 * When the council meets, and what it has to spend when it does.
 *
 * It meets every week, and between weeks as soon as the order it put off can be
 * paid for and manned. Its planning budget comes in day by day, so orders are
 * spread through the month, and only a small reserve can be saved up. It opens
 * no more sites than the town has builders for.
 */
import simData from '../../data/tuning.js';
import type { SimCouncil } from '../../data/sim.d.js';
import type { Council, CouncilDecision, TownBoardKnowledge } from './council.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from './config.js';
import { grownUps } from './elders.js';
import { buildSiteContext, type SiteSource } from './site-context.js';
import type { Town } from './town.js';
import type { World } from './worldgen.js';

const { meetingIntervalDays, planningReserve, builderShare } = simData.council as unknown as SimCouncil;
const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH;

/** What the last meeting left behind. */
export interface LastMeeting {
  readonly tick: number;
  /** Planning budget not spent. */
  readonly budget: number;
  /** Budget the first order put off is waiting for; null when none was. */
  readonly waitingFor: number | null;
  /** Tick until which repairs leave the budget to a put-off order; null when
   *  none holds them back. */
  readonly repairsHeldUntil?: number | null;
}

/** Check a saved meeting, copying it. Throws a RangeError when malformed. */
export function readLastMeeting(value: unknown): LastMeeting | null {
  // Saves from before the council kept a budget have none: it starts afresh.
  if (value === undefined || value === null) return null;
  const { tick, budget, waitingFor, repairsHeldUntil = null } = value as Record<string, unknown>;
  const amount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (
    !amount(tick) ||
    !amount(budget) ||
    (waitingFor !== null && !amount(waitingFor)) ||
    (repairsHeldUntil !== null && !amount(repairsHeldUntil))
  ) {
    throw new RangeError('council.setState: lastMeeting is malformed');
  }
  return { tick, budget, waitingFor, repairsHeldUntil };
}

/** Repairs take their share of the budget at every meeting until an order is
 *  put off; then once a week, or meetings held for that order would spend what
 *  it is saving on one more repair each time. */
export function repairsHeld(last: LastMeeting | null, tick: number): boolean {
  return tick < (last?.repairsHeldUntil ?? 0);
}

/** `LastMeeting.repairsHeldUntil` after a meeting at `tick`. */
export function repairHold(last: LastMeeting | null, tick: number, putOff: boolean): number | null {
  if (repairsHeld(last, tick)) return last!.repairsHeldUntil!;
  return putOff ? tick + meetingIntervalDays * TICKS_PER_DAY : null;
}

/** A save from when the council met once a month counts each project under way
 *  in meetings, not ticks: wait `waitTicks` from the month it was ordered in. */
export function waitsFromMonthlyCouncil(
  saved: ReadonlyArray<readonly [string, number]>,
  chronicle: ReadonlyArray<{ readonly projectId?: string; readonly tick: number }>,
  waitTicks: number,
): Map<string, number> {
  const waiting = new Set(saved.map(([projectId]) => projectId));
  const waits = new Map<string, number>();
  // Oldest first, so each project keeps its latest order.
  for (const { projectId, tick } of chronicle) {
    if (projectId !== undefined && waiting.has(projectId))
      waits.set(projectId, Math.floor(tick / TICKS_PER_MONTH) * TICKS_PER_MONTH + waitTicks);
  }
  return waits;
}

/** The planning budget in hand at `tick`. A new council starts with a full reserve. */
export function budgetInHand(last: LastMeeting | null, tick: number, perMonth: number): number {
  const reserve = Math.min(planningReserve, perMonth);
  if (last === null) return reserve;
  const earned = (perMonth * Math.max(0, tick - last.tick)) / TICKS_PER_MONTH;
  return Math.min(reserve, last.budget + earned);
}

/** Sites the town can still open: one builder each, from the share of its
 *  adults it can spare, less the sites and repairs already under way. */
export function freeBuilders(board: TownBoardKnowledge): number {
  const adults = board.population - (board.children ?? 0);
  const open = [...(board.underway?.values() ?? [])].reduce((sum, n) => sum + n, 0);
  const repairs = (board.damagedBuildings ?? []).filter((b) => b.repairOrdered).length;
  return Math.max(0, Math.max(1, Math.floor(adults * builderShare)) - open - repairs);
}

/** True when a week has passed since `last`, or there was no meeting yet. */
export function weeklyMeetingDue(last: LastMeeting | null, tick: number): boolean {
  return last === null || tick - last.tick >= meetingIntervalDays * TICKS_PER_DAY;
}

/** The town as the council sees it. */
export interface CouncilTown extends SiteSource {
  getTickCount(): number;
  getBoardKnowledge(): TownBoardKnowledge;
}

/** The council's schedule: whether to ask it, on `tick`, if it meets. It opens
 *  on a town's first tick, then is asked once as each day turns. */
export function isCouncilTick(tick: number): boolean {
  return tick === 1 || (tick > 0 && tick % TICKS_PER_DAY === 0);
}

/** Fill the council's free seats: all of them in a new town, one when an elder
 *  has died. Ask on each `isCouncilTick`, before `holdCouncil`. */
export function holdElection(council: Council, town: Town): CouncilDecision[] {
  const { ticks: tick, year, month } = town.clock;
  const election = council.elect({ tick, year, month }, grownUps(town));
  return election ? [election] : [];
}

/**
 * Hold a council meeting if one is due and return what it decided, for the
 * caller to apply. Empty when the council does not meet. Ask once on each
 * `isCouncilTick`.
 */
export function holdCouncil(council: Council, town: CouncilTown, world: World): CouncilDecision[] {
  const tick = town.getTickCount();
  const weekly = weeklyMeetingDue(council.lastMeeting(), tick);
  if (!weekly && !council.canPayWaiting(tick)) return [];
  const board = town.getBoardKnowledge();
  if (!weekly && freeBuilders(board) === 0) return [];
  const problems = council.prioritise(council.assess(board), board);
  return council.act(tick, board, problems, buildSiteContext(town, world));
}
