/**
 * The council's projects: how the council plans each, and what it does to the
 * town (ordering a building and its road, a repair, a field). A system adds
 * projects of its own (SimSystem.projects).
 */
import simData from '../../data/sim.json';
import type { BoardCapacityId, CouncilDecision } from './council.js';
import type { Entity } from './ecs.js';
import { Building, buildingType } from './building.js';
import { Position } from './position.js';
import { ItemPile, postTrip } from './haul.js';
import { Stockpile } from './storage.js';
import { itemType } from './items.js';
import type { Town } from './town.js';

/** How the council plans a project. One that declares nothing is ordered, then
 *  given time to show what it brings before the next. */
export interface ProjectPlan {
  /** The building type it puts on the map, when its id does not name one. */
  readonly builds?: string;
  /** It counts in the town's books from the day it is ordered, so unfinished
   *  ones never hold back the next. */
  readonly countsFromOrder?: boolean;
  /** Resource id: ordered again without waiting while the town makes less of
   *  it than it needs. */
  readonly reorderWhileShort?: string;
  /** Never ordered once the town has as many of these as its people can work. */
  readonly capAt?: BoardCapacityId;
}

export interface Project extends ProjectPlan {
  /** What it does to the town; without it, it orders its building. */
  readonly apply?: (town: Town, decision: CouncilDecision) => boolean;
}

/** A field on a map with no plot has nobody to cut it. */
const lacksGround = (town: Town, { site }: CouncilDecision): boolean => town.map !== null && !site;

/** The projects every town knows, by id. */
export const PROJECTS: Readonly<Record<string, Project>> = {
  'expand-farming': {
    builds: 'field',
    countsFromOrder: true,
    reorderWhileShort: 'food',
    capAt: 'farms',
    apply: (town, decision) => {
      if (lacksGround(town, decision)) return false;
      town.state.farms += 1;
      // The new farm is also a grain field in the economy: its harvest feeds
      // the mill (grain → flour → bread) and winter fodder.
      town.economy.addField('grain');
      if (decision.site) placeBuilding(town, 'field', decision.site, decision.roadTiles);
      return true;
    },
  },
  'sow-grain': {
    builds: 'field',
    countsFromOrder: true,
    apply: (town, decision) => {
      if (lacksGround(town, decision)) return false;
      // Grain for the economy (mill, winter fodder) only: the town's food
      // pool grows with farms, which the council orders for food.
      town.economy.addField('grain');
      // Its plot on the map, where its farmers work (getFields: field i lies
      // on the i-th field plot).
      if (decision.site) placeBuilding(town, 'field', decision.site, decision.roadTiles);
      return true;
    },
  },
  'rotate-fields': {
    apply: (town, { sowing }) => {
      if (!sowing) return false;
      town.economy.assignCrops(sowing);
      return true;
    },
  },
  'build-house': { builds: 'woodenHouse' },
  repair: {
    apply: (town, { site, buildingTypeId }) => site !== undefined && startRepair(town, site, buildingTypeId),
  },
  demolish: {
    apply: (town, { site }) => {
      if (!site) return false;
      const idx = town.state.buildings.findIndex((b) => b.x === site.x && b.y === site.y);
      if (idx >= 0) town.state.buildings.splice(idx, 1);
      return true;
    },
  },
};

/** Every project of `town`, by id: those its systems bring (the first system to
 *  name one has it), then the ones every town knows. */
export function townProjects(town: Town): Readonly<Record<string, Project>> {
  const brought = town.systems.with('projects').map(({ projects }) => projects);
  return Object.assign({}, PROJECTS, ...brought.reverse());
}

/**
 * Apply one council decision to the settlement. Returns true when the
 * decision was recognised and applied, false for an unknown project id. An id
 * that is no project of the town's orders a building.
 */
export function applyProject(town: Town, decision: CouncilDecision): boolean {
  const id = decision.projectId;
  if (!id) return false;
  const projects = townProjects(town);
  const apply = Object.hasOwn(projects, id) ? projects[id].apply : undefined;
  return apply ? apply(town, decision) : orderBuilding(town, decision, id);
}

/** Create the scored construction site (a planned building) and lay the road
 *  tiles that connect it to the existing road network. */
function orderBuilding(town: Town, decision: CouncilDecision, projectId: string): boolean {
  const buildingTypeId =
    decision.buildingTypeId ?? (projectId.startsWith('build-') ? projectId.slice('build-'.length) : null);
  if (buildingTypeId && decision.site) {
    if (!payForSite(town, buildingTypeId)) return false;
    town.state.houses += buildingType(buildingTypeId).category === 'housing' ? 1 : 0;
    if (buildingTypeId === 'woodenHouse') {
      town.rebalanceHomes();
    }
    placeBuilding(town, buildingTypeId, decision.site, decision.roadTiles);
    return true;
  }
  return false;
}

/** Take what a `typeId` building costs the town out of its store: all its
 *  materials for a type marked `paidFromStore` (data/sim.json), nothing for
 *  any other. False, with nothing taken, when the store lacks them. Whoever
 *  orders a building asks this first, then has `supplySite` bring the load. */
export function payForSite({ economy }: Town, typeId: string): boolean {
  const { paidFromStore, materials } = buildingType(typeId);
  if (!paidFromStore) return true;
  if ([...materials].some(([id, qty]) => economy.getStock(id) < qty)) return false;
  for (const [id, qty] of materials) economy.withdraw(id, qty);
  return true;
}

/** Put an ordered building on the map: its construction site, its entry in
 *  the town's building list and the road the council laid to it. */
export function placeBuilding(
  town: Town,
  typeId: string,
  site: { x: number; y: number },
  roadTiles: ReadonlyArray<string> = [],
): void {
  startConstruction(town, typeId, site);
  town.state.buildings.push({ x: site.x, y: site.y, typeId, state: 'planned' });
  // A road runs up to a field, never onto it: the council's road path ends
  // on the site tile, which under a house is its door but on a field is
  // the ground the crop grows on (the floor there would draw a cart track,
  // not soil). Nor is one laid on water, on its way to a hut on the bank.
  const plots = fieldGround(town);
  for (const road of roadTiles) {
    if (!plots.has(road) && !isWater(town, road)) town.state.roadTiles.add(road);
  }
}

function isWater(town: Town, tile: string): boolean {
  const [x, y] = tile.split(',').map(Number);
  return town.map?.getTile(x, y)?.terrain === 'water';
}

/** Every field plot's tiles as "x,y" (planned plots included). */
function fieldGround(town: Town): Set<string> {
  const tiles = new Set<string>();
  const { footprint } = buildingType('field');
  for (const b of town.state.buildings) {
    if (b.typeId !== 'field') continue;
    for (const f of footprint) tiles.add(`${b.x + f.dx},${b.y + f.dy}`);
  }
  return tiles;
}

/**
 * Create a construction site for `typeId` at `site`, stock the town
 * stockpile with its required materials and post haul jobs that move them
 * to the site. Builders then haul and build through the registered
 * ConstructionSystem each tick. Haul jobs are split into chunks a single
 * settler can carry, so no job is stranded by the weight limit.
 */
export function startConstruction(town: Town, typeId: string, site: { x: number; y: number }): void {
  // The stockpile predates the site, as it always has (stable entity ids).
  town.ensureTownStockpile();
  // Create the construction site: a Position, an (empty) site pile and a
  // Building. The site is placed at the council-scored tile.
  const siteEntity = town.world.createEntity();
  town.world.addComponent(siteEntity, Position, { x: site.x, y: site.y });
  town.world.addComponent(siteEntity, ItemPile);
  town.world.addComponent(siteEntity, Building, { typeId });
  supplySite(town, siteEntity, buildingType(typeId).materials);
  if (typeId === 'bridge') town.civic.syncBridges(town.world);
}

/**
 * Open a repair order on the damaged building standing at `site` (of
 * `typeId`, when given: two buildings can share a tile): post haul jobs for
 * its repair materials, which builders bring and then work on site
 * (ConstructionSystem). False when no such damaged building stands there or
 * its repair is already under way.
 */
export function startRepair(town: Town, site: { x: number; y: number }, typeId?: string): boolean {
  for (const [entity, building, pos] of town.world.query(Building, Position)) {
    if (pos.x !== site.x || pos.y !== site.y) continue;
    if (typeId !== undefined && building.typeId !== typeId) continue;
    const materials = building.orderRepair();
    if (!materials) continue;
    if (!town.world.hasComponent(entity, ItemPile)) town.world.addComponent(entity, ItemPile);
    supplySite(town, entity, materials);
    return true;
  }
  return false;
}

/**
 * Stock `materials` at the town stockpile and post haul jobs that move them
 * to `siteEntity`'s pile, split into chunks a single settler can carry.
 */
export function supplySite(town: Town, siteEntity: Entity, materials: ReadonlyMap<string, number>): void {
  const weightLimitKg = simData.villager.weightLimitKg;
  const source = town.ensureTownStockpile();
  const stockpile = town.world.getComponent(source, Stockpile)!;

  // Stock the required materials at the town stockpile so haulers can fetch
  // them.
  for (const [matId, qty] of materials) {
    const cur = stockpile.stacks.get(matId)?.quantity ?? 0;
    // Stock this project's materials on top of what is already stored, so
    // concurrent build projects each get their own haulable quantity.
    stockpile.stacks.set(matId, { quantity: cur + qty, spoilageTicks: 0 });
  }

  // Post one haul job per material, split into carryable chunks.
  for (const [matId, qty] of materials) {
    const weightKg = itemType(matId).weightKg;
    const chunk = Math.max(1, Math.floor(weightLimitKg / weightKg));
    let remaining = qty;
    while (remaining > 0) {
      const jobQty = Math.min(remaining, chunk);
      postTrip(town.world, {
        kind: 'goods',
        sourceEntity: source,
        destEntity: siteEntity,
        typeId: matId,
        quantity: jobQty,
      });
      remaining -= jobQty;
    }
  }
}
