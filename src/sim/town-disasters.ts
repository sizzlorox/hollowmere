/**
 * How disasters reach the town: the fire grid laid over its buildings, what a
 * day's outcome does to people, stores and roofs, and the observer's strikes.
 */
import { buildingType, BURNT_CONDITION, Building } from './building.js';
import { diseaseCaseFatalityPerDay, diseaseDeathsToday, type DisasterEvent, type DisasterOutcome, type DisasterType } from './disasters.js';
import { fireMaterial, layFireMap as layFireGrid } from './fire-map.js';
import { HomeStock } from './home-stock.js';
import { wellOf } from './systems/well.js';
import { applyKill } from './town-people.js';
import type { Town } from './town.js';

/** Share of the town's food lost when a building that stores it burns. */
const STORE_FIRE_LOSS = 0.25;
/** How hard a forced disaster (debug menu) strikes, 0..1. */
const DEBUG_SEVERITY = 0.6;
/** A building that was finished and still stands, to burn: damaged counts. */
const isStandingSite = (state: string): boolean => state === 'active' || state === 'damaged';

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
            Math.floor(effect.amount * 0.4) +
            (town.weatherRng.nextFloat() < (effect.amount * 0.4) % 1 ? 1 : 0);
          applyKill(town, Math.max(0, kills), effect.cause ?? 'other');
        }
        break;
      case 'foodLoss':
        town.state.food = Math.max(0, town.state.food - effect.amount);
        break;
      case 'cropLoss':
        // The share of the standing crop lost; it comes out of the next
        // harvest (Disasters.harvest), not out of the stored food.
        break;
      case 'animalLoss':
        town.economy.removeAnimals(Math.max(0, Math.round(effect.amount)));
        break;
      case 'damageBuilding':
        // Storms and floods strike the whole town: every standing building
        // loses condition, and one pushed past the damage line is damaged
        // until the council orders it repaired.
        for (const [, b] of town.world.query(Building)) {
          b.applyDisasterEffect('damageBuilding', effect.amount);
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
 *  and firewood, or a storehouse's share of the town's food. */
export function burnBuildingAt(town: Town, at: { x: number; y: number }): void {
  const site = standingBuildingAt(town, at);
  if (!site) return;
  const building = town.world.getComponent(site.entity, Building)!;
  // A fire crossing a building's tiles takes the storehouse share only once.
  const unburnt = building.state === 'active' || building.condition > BURNT_CONDITION;
  building.applyDisasterEffect('burnBuilding', 1);
  const home = town.world.getComponent(site.entity, HomeStock);
  if (home) {
    home.foodKg = 0;
    home.firewoodKg = 0;
  }
  if (unburnt && buildingType(site.typeId).category === 'storage') town.state.food *= 1 - STORE_FIRE_LOSS;
}

/** The finished building, damaged or not, covering world tile `at`. */
export function standingBuildingAt(town: Town, at: { x: number; y: number }) {
  return town.getBuildingSites().find(
    (b) => isStandingSite(b.state) && b.footprint.some((f) => b.x + f.dx === at.x && b.y + f.dy === at.y),
  );
}

/** Lay the disaster system's fire grid over the buildings standing now, and
 *  the bucket lines at the wells. */
export function layFireMap(town: Town): void {
  const sites = town.getBuildingSites().flatMap((b) => {
    const bucketLine = b.typeId === 'well' ? wellOf(town).lineShare(b.entity) : 0;
    return b.footprint.map((f) => ({ ...town.worldToDisaster(b.x + f.dx, b.y + f.dy), typeId: b.typeId, state: b.state, bucketLine }));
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
    },
  });
  const event = town.disasters.takeLastEvent()!;
  const campBurns = effects.some((e) => e.kind === 'burnBuilding') && standingBuildingAt(town, target) === undefined;
  if (campBurns) effects.push({ kind: 'foodLoss', target: 'camp stores', x: gx, y: gy, amount: town.state.food * STORE_FIRE_LOSS });
  applyDisasterEffects(town, { events: [], effects, burning: new Map(), burnt: new Set() });
  return { ...event, ...target, tick: town.clock.ticks, dayOfYear: town.clock.dayOfYear, season: town.clock.season };
}

/** Where a forced fire breaks out: a standing building that can burn, is
 *  inside the fire grid and has not caught yet, else a camp tile not burnt yet, nearest the
 *  north-west of the camp fire, else the camp itself. */
export function fireTarget(town: Town): { x: number; y: number } {
  const canBurn = (x: number, y: number): boolean => {
    const { gx, gy } = town.worldToDisaster(x, y);
    if (gx < 0 || gy < 0 || gx >= town.disasters.gridWidth || gy >= town.disasters.gridHeight) return false;
    return town.disasters.canIgnite(gy * town.disasters.gridWidth + gx);
  };
  const caught = (x: number, y: number): boolean => {
    const { gx, gy } = town.worldToDisaster(x, y);
    if (gx < 0 || gy < 0 || gx >= town.disasters.gridWidth || gy >= town.disasters.gridHeight) return false;
    const index = gy * town.disasters.gridWidth + gx;
    return town.disasters.isBurning(index) || town.disasters.isBurnt(index);
  };
  for (const b of town.getBuildingSites()) {
    if (!isStandingSite(b.state) || fireMaterial(b.typeId) === null) continue;
    const tiles = b.footprint.map((f) => ({ x: b.x + f.dx, y: b.y + f.dy }));
    if (tiles.some((t) => caught(t.x, t.y))) continue;
    const tile = tiles.find((t) => canBurn(t.x, t.y));
    if (tile) return tile;
  }
  const camp: Array<{ x: number; y: number }> = [{ x: town.camp.x - 1, y: town.camp.y - 1 }];
  for (let y = -2; y < 2; y++) for (let x = -2; x < 2; x++) camp.push({ x: town.camp.x + x, y: town.camp.y + y });
  return camp.find((t) => canBurn(t.x, t.y)) ?? { x: town.camp.x, y: town.camp.y };
}
