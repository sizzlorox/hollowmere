/**
 * scripts/verify-stonework.mts: a town left to itself turns to stone
 * (npm run verify-stonework).
 *
 * Proves: towns used to live twelve years with no quarry and no stone house.
 * For seeds 3 and 7 this runs the real town and its council headlessly for
 * four years and fails unless:
 * - the council orders a quarry, on a stone deposit, once the town has grown;
 * - stone is carried into the store, and never more than the quarry's cap and
 *   the last loads on their way;
 * - at least two houses are rebuilt in stone, each within 30 days, and wooden
 *   ones still stand beside them: the old go first, not all at once;
 * - everyone who moved out and still lives is housed again.
 * Gate step "stonework" in wololo.config.json.
 */
import simData from '../data/sim.json';
import { foundTownOnLand } from '../src/sim/balance-land.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';
import { Council } from '../src/sim/council.js';
import { holdCouncil } from '../src/sim/council-meeting.js';
import { stoneworkOf } from '../src/sim/systems/stonework.js';
import { unfinishedBuildingCounts } from '../src/sim/town-board.js';
import { Villager } from '../src/sim/villager.js';
import { generateWorld } from '../src/sim/worldgen.js';

const SEEDS = [3, 7];
const YEARS = 4;
const MIN_STONE_HOUSES = 2;
const REBUILD_DAYS = 30;
/** Two workers can each be carrying a load when the store fills. */
const LOADS_ON_THE_WAY =
  2 * Math.floor(simData.villager.weightLimitKg / simData.items.find((i) => i.id === 'stone')!.weightKg);

function failures(seed: number): string[] {
  const world = generateWorld(seed);
  const town = foundTownOnLand(seed, world);
  const { settlement } = town;
  const council = new Council(seed);
  const orders: string[] = [];
  let quarryOn: string | null = null;
  let mostStone = 0;
  let openSince: number | null = null;
  let slowest = 0;
  for (let tick = 1; tick <= YEARS * TICKS_PER_YEAR; tick++) {
    town.tick();
    if (tick !== 1 && tick % TICKS_PER_DAY !== 0) continue;
    const day = tick / TICKS_PER_DAY;
    mostStone = Math.max(mostStone, settlement.economy.getStock('stone'));
    if (openSince !== null) slowest = Math.max(slowest, day - openSince);
    if ((unfinishedBuildingCounts(settlement).get('stoneHouse') ?? 0) === 0) openSince = null;
    for (const d of holdCouncil(council, settlement, world)) {
      if (d.type !== 'project' || !settlement.applyProject(d)) continue;
      if (d.projectId === 'rebuild-stoneHouse') openSince = day;
      if (d.projectId === 'build-quarry') quarryOn = world.getTile(d.site!.x, d.site!.y)!.deposit;
      if (d.projectId === 'build-quarry' || d.projectId === 'rebuild-stoneHouse')
        orders.push(`year ${(tick / TICKS_PER_YEAR + 1).toFixed(1)} ${d.buildingTypeId}`);
    }
  }
  const standing = settlement.workingBuildingCounts();
  const [stone, wooden] = [standing.get('stoneHouse') ?? 0, standing.get('woodenHouse') ?? 0];
  const { movedOut } = stoneworkOf(settlement)!.saved.take() as { movedOut: unknown[] };
  const homeless = [...settlement.world.query(Villager)].filter(([, v]) => !v.dead && v.home === null).length;
  console.log(
    `seed ${seed}: ${stone} stone and ${wooden} wooden houses after ${YEARS} years, at most ${mostStone} stone in store, slowest rebuild ${slowest} days (${orders.join(', ')})`,
  );
  const cap = simData.stonework.stockCap + LOADS_ON_THE_WAY;
  return [
    ...(quarryOn !== 'stone' ? [`the quarry stands on ${quarryOn ?? 'nothing: none was ordered'}`] : []),
    ...(mostStone === 0 || mostStone > cap ? [`at most ${mostStone} stone was in store, want 1 to ${cap}`] : []),
    ...(stone < MIN_STONE_HOUSES || wooden === 0
      ? [`${stone} stone and ${wooden} wooden houses, want ${MIN_STONE_HOUSES} stone or more and some wooden`]
      : []),
    ...(slowest > REBUILD_DAYS ? [`a rebuild took ${slowest} days, want ${REBUILD_DAYS} at most`] : []),
    ...(movedOut.length > (openSince === null ? 0 : 1) || homeless > 0
      ? [`${movedOut.length} families still wait for a finished house, ${homeless} people have no home`]
      : []),
  ].map((f) => `seed ${seed}: ${f}`);
}

const failed = SEEDS.flatMap(failures);
for (const f of failed) console.error(`FAIL ${f}`);
if (failed.length > 0) process.exit(1);
console.log('stonework: every town quarried its stone and rebuilt its old houses');
