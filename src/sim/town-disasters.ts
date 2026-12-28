/**
 * How disasters reach the town: the fire grid laid over its buildings, what a
 * day's outcome does to people, stores and roofs, and the observer's strikes.
 */
import { Building, isStanding } from './building.js';
import { coveredTiles, type Placed } from './built-tiles.js';
import {
  diseaseCaseFatalityPerDay,
  diseaseDeathsToday,
  type DisasterEvent,
  type DisasterOutcome,
  type DisasterType,
  type FloodReach,
} from './disasters.js';
import { fireMaterial, layFireMap as layFireGrid } from './fire-map.js';
import { floodplain } from './floodplain.js';
import { HomeStock } from './home-stock.js';
import { tileKey } from './position.js';
import { FOOD_POOL } from './storage.js';
import { storeRoomsOf } from './systems/stores.js';
import { wellOf } from './systems/well.js';
import { applyKill } from './town-people.js';
import type { Town } from './town.js';

/** Share of the food in the yard lost when the camp burns. */
const CAMP_FIRE_LOSS = 0.25;
/** How hard a forced disaster (debug menu) strikes, 0..1. */
const DEBUG_SEVERITY = 0.6;

/** Apply one day's disaster effects to population, food, livestock and buildings. */
export function applyDisasterEffects(town: Town, outcome: DisasterOutcome, malnutrition = 0): void {
  let diseaseDeaths = 0;
  for (const event of outcome.events) {
    if (event.type === 'disease') {
      // Severity is the infected share of the town (disasters.ts processDisease).
      const infected = event.severity * Math.max(1, town.state.population);
      diseaseDeaths += diseaseDeathsToday(infected, diseaseCaseFatalityPerDay(malnutrition), town.rng.nextFloat());
    }
  }
  applyKill(town, diseaseDeaths, 'disease');

  for (const effect of outcome.effects) {
    switch (effect.kind) {
      case 'kill':
        if (effect.target === 'villager') {
          const kills =
            Math.floor(effect.amount * 0.4) + (town.weatherRng.nextFloat() < (effect.amount * 0.4) % 1 ? 1 : 0);
          applyKill(town, Math.max(0, kills), effect.cause ?? 'other');
        }
        break;
      case 'foodLoss': {
        // Out of the store that was struck, or the yard; then wherever the rest lies.
        const struck = standingBuildingAt(town, town.disasterToWorld(effect.x, effect.y));
        const lost = storeRoomsOf(town).shelf(struck?.entity).withdraw(FOOD_POOL, effect.amount);
        town.economy.withdraw(FOOD_POOL, effect.amount - lost);
        break;
      }
      case 'cropLoss':
        // The share of the standing crop lost; it comes out of the next
        // harvest (Disasters.harvest), not out of the stored food.
        break;
      case 'animalLoss':
        town.economy.removeAnimals(Math.max(0, Math.round(effect.amount)));
        break;
      case 'damageBuilding':
        // A storm strikes the whole town: every standing building loses
        // condition, and one pushed past the damage line is damaged until
        // the council orders it repaired.
        for (const [, b] of town.world.query(Building)) {
          b.applyDisasterEffect('damageBuilding', effect.amount);
        }
        break;
      case 'floodBuilding':
        for (const { entity } of floodedSites(town)) {
          town.world.getComponent(entity, Building)!.applyDisasterEffect('damageBuilding', effect.amount);
        }
        break;
      case 'burnBuilding':
        burnBuildingAt(town, town.disasterToWorld(effect.x, effect.y));
        break;
      case 'infect':
      case 'recover':
      case 'ignite':
      case 'extinguish':
      default:
        // Census-only; state lives inside the Disasters system.
        break;
    }
  }
}

/** Fire reaches the standing building on world tile `at`, if there is one:
 *  it is wrecked until repaired, and what it held burns: a household's food
 *  and firewood, or the goods in a storehouse or cellar. */
export function burnBuildingAt(town: Town, at: { x: number; y: number }): void {
  const site = standingBuildingAt(town, at);
  if (!site) return;
  town.world.getComponent(site.entity, Building)!.applyDisasterEffect('burnBuilding', 1);
  storeRoomsOf(town).destroyContents(site.entity);
  const home = town.world.getComponent(site.entity, HomeStock);
  if (home) {
    home.foodKg = 0;
    home.firewoodKg = 0;
  }
}

/** The finished building, damaged or not, covering world tile `at`. */
export function standingBuildingAt(town: Town, at: { x: number; y: number }) {
  return town
    .getBuildingSites()
    .find((b) => isStanding(b.state) && b.footprint.some((f) => b.x + f.dx === at.x && b.y + f.dy === at.y));
}

/** The tiles of `site` that go under when the river floods. */
function tilesUnderWater(town: Town, site: Placed): Array<{ x: number; y: number }> {
  if (town.map === null) return [];
  const wet = floodplain(town.map);
  return coveredTiles(site).filter((t) => wet.has(tileKey(t.x, t.y)));
}

/** The finished buildings, damaged or not, that a river in flood reaches. */
export function floodedSites(town: Town) {
  return town.getBuildingSites().filter((b) => isStanding(b.state) && tilesUnderWater(town, b).length > 0);
}

/** What a river in flood would reach of the town as it stands now, in world
 *  tiles; null when nothing of it lies on the floodplain. */
export function townFlood(town: Town): FloodReach | null {
  // Field i of the economy lies on the i-th plot (ObservedTown.getFields).
  const fields = town.economy.getFields().length;
  const plots = town
    .getBuildingSites()
    .filter((b) => b.typeId === 'field')
    .slice(0, fields);
  const wetPlots = plots.map((plot) => tilesUnderWater(town, plot));
  const wet = [...floodedSites(town).flatMap((b) => tilesUnderWater(town, b)), ...wetPlots.flat()];
  if (wet.length === 0) return null;
  const fromCamp = (t: { x: number; y: number }): number => Math.hypot(t.x - town.camp.x, t.y - town.camp.y);
  const { x, y } = wet.reduce((near, t) => (fromCamp(t) < fromCamp(near) ? t : near));
  const wetShares = plots.map((plot, i) => wetPlots[i].length / plot.footprint.length);
  return { x, y, fieldShare: fields === 0 ? 0 : wetShares.reduce((sum, s) => sum + s, 0) / fields };
}

/** `townFlood` on the disaster system's grid. */
export function floodOnGrid(town: Town): FloodReach | null {
  const flood = townFlood(town);
  if (flood === null) return null;
  const { gx, gy } = town.worldToDisaster(flood.x, flood.y);
  return { ...flood, x: gx, y: gy };
}

/** Lay the disaster system's fire grid over the buildings standing now, and
 *  the bucket lines at the wells. */
export function layFireMap(town: Town): void {
  const sites = town.getBuildingSites().flatMap((b) => {
    const bucketLine = b.typeId === 'well' ? wellOf(town).lineShare(b.entity) : 0;
    return b.footprint.map((f) => ({
      ...town.worldToDisaster(b.x + f.dx, b.y + f.dy),
      typeId: b.typeId,
      state: b.state,
      bucketLine,
    }));
  });
  layFireGrid(town.disasters, sites);
}

/**
 * Force a disaster on the town now (observer debug menu): the disaster
 * system strikes and its effects land as a natural day's do. A fire picks
 * its own tile (fireTarget); any other is logged at world tile `at`.
 * Returns the event, in world tiles and dated now, for the caller to log:
 * it is not part of the natural census.
 */
export function strikeDisaster(town: Town, type: DisasterType, at: { x: number; y: number }): DisasterEvent {
  layFireMap(town);
  const target = type === 'fire' ? fireTarget(town) : at;
  const { gx, gy } = town.worldToDisaster(target.x, target.y);
  const effects = town.disasters.trigger(type, {
    x: gx,
    y: gy,
    severity: DEBUG_SEVERITY,
    town: {
      tick: town.clock.ticks,
      season: town.clock.season,
      population: town.state.population,
      herdSize: town.herdSize(),
      foodStockKg: town.state.food,
      flood: floodOnGrid(town),
    },
  });
  const event = town.disasters.takeLastEvent()!;
  const campBurns = effects.some((e) => e.kind === 'burnBuilding') && standingBuildingAt(town, target) === undefined;
  if (campBurns)
    effects.push({
      kind: 'foodLoss',
      target: 'camp stores',
      x: gx,
      y: gy,
      amount: storeRoomsOf(town).inYard(FOOD_POOL) * CAMP_FIRE_LOSS,
    });
  applyDisasterEffects(town, { events: [], effects, burning: new Map(), burnt: new Set() });
  return { ...event, ...target, tick: town.clock.ticks, dayOfYear: town.clock.dayOfYear, season: town.clock.season };
}

/** Where a forced fire breaks out: a standing building that can burn and has
 *  not caught yet, else a camp tile not burnt yet, nearest the north-west of
 *  the camp fire, else the camp itself. */
export function fireTarget(town: Town): { x: number; y: number } {
  const indexOf = (x: number, y: number): number => {
    const { gx, gy } = town.worldToDisaster(x, y);
    return gy * town.disasters.gridWidth + gx;
  };
  const canBurn = (x: number, y: number): boolean => town.disasters.canIgnite(indexOf(x, y));
  const caught = (x: number, y: number): boolean => {
    const index = indexOf(x, y);
    return town.disasters.isBurning(index) || town.disasters.isBurnt(index);
  };
  for (const b of town.getBuildingSites()) {
    if (!isStanding(b.state) || fireMaterial(b.typeId) === null) continue;
    const tiles = b.footprint.map((f) => ({ x: b.x + f.dx, y: b.y + f.dy }));
    if (tiles.some((t) => caught(t.x, t.y))) continue;
    const tile = tiles.find((t) => canBurn(t.x, t.y));
    if (tile) return tile;
  }
  const camp: Array<{ x: number; y: number }> = [{ x: town.camp.x - 1, y: town.camp.y - 1 }];
  for (let y = -2; y < 2; y++) for (let x = -2; x < 2; x++) camp.push({ x: town.camp.x + x, y: town.camp.y + y });
  return camp.find((t) => canBurn(t.x, t.y)) ?? { x: town.camp.x, y: town.camp.y };
}
