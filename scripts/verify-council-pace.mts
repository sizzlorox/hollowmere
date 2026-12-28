/**
 * scripts/verify-council-pace.mts: a fresh town builds through its first month
 * (npm run verify-council-pace).
 *
 * Players saw nothing new between day 5 and day 30, because the council spent
 * its month's budget at one meeting. For seeds 1-10 this runs the real town and
 * its council headlessly for 30 days and fails unless:
 * - an order follows the opening ones by day 10;
 * - at least 6 buildings stand or are under way on day 30;
 * - every site is finished within 4 days of its order: more open sites than
 *   the builders can work would leave some standing idle;
 * - nobody dies.
 * Gate step "council-pace" in wololo.config.json.
 */
import { foundTownOnLand } from '../src/sim/balance-land.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { Council } from '../src/sim/council.js';
import { holdCouncil } from '../src/sim/council-meeting.js';
import { unfinishedBuildingCounts } from '../src/sim/town-board.js';
import { generateWorld } from '../src/sim/worldgen.js';

const DAYS = 30;
const FIRST_ORDER_BY_DAY = 10;
const MIN_BUILDINGS = 6;
const SITE_DAYS = 4;

function failures(seed: number): string[] {
  const world = generateWorld(seed);
  const town = foundTownOnLand(seed, world);
  const { settlement } = town;
  const council = new Council(seed);
  const orders: string[] = [];
  let secondOrderDay = Infinity;
  let sitesOpenSince: number | null = null;
  let longestSiteDays = 0;
  for (let tick = 1; tick <= DAYS * TICKS_PER_DAY; tick++) {
    town.tick();
    const day = tick / TICKS_PER_DAY;
    if (tick % 60 === 0) {
      const open = [...unfinishedBuildingCounts(settlement).values()].reduce((a, b) => a + b, 0);
      if (open === 0) sitesOpenSince = null;
      else longestSiteDays = Math.max(longestSiteDays, day - (sitesOpenSince ??= day));
    }
    if (tick !== 1 && tick % TICKS_PER_DAY !== 0) continue;
    for (const decision of holdCouncil(council, settlement, world)) {
      if (decision.type !== 'project' || !settlement.applyProject(decision)) continue;
      orders.push(`day ${Math.floor(day)} ${decision.buildingTypeId ?? decision.projectId}`);
      if (tick > 1) secondOrderDay = Math.min(secondOrderDay, day);
    }
  }
  const buildings = settlement.getBuildings().length;
  const deaths = Object.values(settlement.getDeathsByCause()).reduce((a, b) => a + b, 0);
  console.log(
    `seed ${seed}: ${buildings} buildings by day ${DAYS}, slowest site ${longestSiteDays.toFixed(1)} days, ${deaths} deaths (${orders.join(', ')})`,
  );
  return [
    ...(secondOrderDay > FIRST_ORDER_BY_DAY
      ? [`first order after the opening on day ${secondOrderDay}, want by day ${FIRST_ORDER_BY_DAY}`]
      : []),
    ...(buildings < MIN_BUILDINGS ? [`${buildings} buildings by day ${DAYS}, want ${MIN_BUILDINGS}`] : []),
    ...(longestSiteDays > SITE_DAYS
      ? [`a site stood unfinished for ${longestSiteDays.toFixed(1)} days, want ${SITE_DAYS} at most`]
      : []),
    ...(deaths > 0 ? [`${deaths} people died`] : []),
  ].map((f) => `seed ${seed}: ${f}`);
}

const failed = Array.from({ length: 10 }, (_, i) => failures(i + 1)).flat();
for (const f of failed) console.error(`FAIL ${f}`);
if (failed.length > 0) process.exit(1);
console.log('council-pace: every town built through its first month');
