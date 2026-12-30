/** The town board: all the council knows (council.ts TownBoardKnowledge). */
import simData from '../../data/tuning.js';
import type { DamagedBuildingKnowledge, TownBoardKnowledge } from './council.js';
import { Building } from './building.js';
import { postedFields } from './field-plots.js';
import { fieldsBroughtIn, harvestHands } from './needs.js';
import { Position } from './position.js';
import { FOOD_POOL, GOODS, storedGood } from './storage.js';
import { Villager } from './villager.js';
import { townProjects } from './town-projects.js';
import { tuning } from './town-types.js';
import type { Town } from './town.js';

/** Building states between the council's order and completion. */
const UNFINISHED_STATES: ReadonlySet<string> = new Set([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
]);

const MEALS_SET_BY = GOODS.filter((id) => storedGood(id)?.mealsSetBy);

/** The stock the town hears of: all it has, and the meals set by even when there are none. */
export const postedStocks = (town: Town): Map<string, number> =>
  new Map([...MEALS_SET_BY.map((id) => [id, 0] as const), ...town.economy.getStocks()]);

/**
 * Everything the town board knows: the council's only information source.
 * Production is the farm output, consumption is population demand, and housing
 * is the current capacity versus occupied population. Systems post the rest
 * (SimSystem.board).
 */
export function getBoardKnowledge(town: Town): TownBoardKnowledge {
  const population = town.state.population;
  // What the town eats. Not what rots in store (FoodSpoilageSystem): rot
  // scales with the store, so counting it made a full granary forecast a
  // shortfall, the council built farms without end and famine could never
  // happen. The council plans fields for mouths.
  const consumptionPerMonth = population * tuning.foodPerPersonPerDay * 30;
  // What the farms bring in by the last harvest: after a failed one the council
  // plans for another, as bad years come in spells (disasters.ts harvestWeather).
  const productionPerMonth =
    (town.state.farms * tuning.farmYieldPerYear * town.disasters.harvestSeen(town.state.lastHarvestYear)) / 12;
  const stocks = postedStocks(town);
  // The council forecasts every tracked resource, not just food: production
  // from workshops and consumption from heating, wear and population.
  const economyProduction = town.economy.getProductionPerMonth();
  const economyConsumption = town.economy.getConsumptionPerMonth(population, town.clock.season === 3);
  const fullConsumption = new Map<string, number>([[FOOD_POOL, consumptionPerMonth]]);
  for (const [id, qty] of economyConsumption) {
    fullConsumption.set(id, (fullConsumption.get(id) ?? 0) + qty);
  }
  const fullProduction = new Map<string, number>([[FOOD_POOL, productionPerMonth]]);
  for (const [id, qty] of economyProduction) {
    fullProduction.set(id, (fullProduction.get(id) ?? 0) + qty);
  }
  // An empty stock the town still uses is on the board as 0, so the council
  // can forecast it (the economy drops empty stacks from its stock map).
  for (const id of fullConsumption.keys()) {
    if (!stocks.has(id)) stocks.set(id, 0);
  }
  const board: TownBoardKnowledge = {
    tick: town.clock.ticks,
    year: town.clock.year,
    month: town.clock.month,
    season: town.clock.season,
    population,
    stocks,
    consumptionPerMonth: fullConsumption,
    productionPerMonth: fullProduction,
    // Houses only: the founders' tents are a camp to move out of, not
    // housing to plan with, so the council builds a house for everyone.
    housingCapacity: Math.max(0, town.state.houses - tuning.startingHouses) * tuning.houseCapacity,
    housingOccupied: population,
    underway: unfinishedBuildingCounts(town),
    damagedBuildings: damagedBuildings(town),
    burning: town.disasters.burningTiles().length > 0,
    standing: town.workingBuildingCounts(),
    farms: { count: town.state.farms, workable: workableFarms(town) },
    fields: postedFields(town),
    projects: townProjects(town),
  };
  return Object.assign(board, ...town.systems.with('board').map((system) => system.board()));
}

/** Farms the town's hands could bring in at harvest, well fed. */
function workableFarms(town: Town): number {
  const hands = harvestHands(town.genealogy.byStage(), false, tuning.harvestLabour);
  return fieldsBroughtIn(Infinity, hands, tuning.harvestLabour.workersPerField);
}

/** Living villagers younger than adulthood. */
export function childCount(town: Town): number {
  let n = 0;
  for (const [, v] of town.world.query(Villager)) {
    if (!v.dead && v.ageYears < simData.lifecycle.childMaxYears) n++;
  }
  return n;
}

/** Villagers who have died in this town (genealogy: survives save/load). */
export function deadCount(town: Town): number {
  let n = 0;
  for (const r of town.genealogy.getVillagers()) if (r.dead) n++;
  return n;
}

/** Every damaged building, in entity order, for the council's repair orders. */
export function damagedBuildings(town: Town): DamagedBuildingKnowledge[] {
  const out: DamagedBuildingKnowledge[] = [];
  for (const [, b, pos] of town.world.query(Building, Position)) {
    if (b.state !== 'damaged') continue;
    out.push({ x: pos.x, y: pos.y, typeId: b.typeId, condition: b.condition, repairOrdered: b.repair !== null });
  }
  return out;
}

/** Buildings by type that are ordered but not finished yet (planned up to under construction). */
export function unfinishedBuildingCounts(town: Town): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [, b] of town.world.query(Building)) {
    if (UNFINISHED_STATES.has(b.state)) counts.set(b.typeId, (counts.get(b.typeId) ?? 0) + 1);
  }
  return counts;
}
