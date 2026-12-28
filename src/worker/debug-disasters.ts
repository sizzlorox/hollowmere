/**
 * The debug menu's disasters (src/ui/debug-menu.ts): each strikes the live
 * town through Settlement.strikeDisaster, so it does what the natural one
 * does, and is logged with what it cost and the tile it struck.
 */
import { isStanding } from '../sim/building.js';
import { isDisasterType, type DisasterType } from '../sim/disasters.js';
import { floodedSites, townFlood } from '../sim/town-disasters.js';
import { registerSystem } from './lifecycle.js';
import { liveHerd } from './render-state.js';
import { ww, type DisasterEvent, type WorkerWorld } from './state.js';

type Settlement = NonNullable<WorkerWorld['settlement']>;
type Site = ReturnType<Settlement['getBuildingSites']>[number];
interface Tile {
  x: number;
  y: number;
}

const nearestTo = (from: Tile, places: ReadonlyArray<Tile>): Tile | undefined => {
  let best: Tile | undefined;
  let bestDistance = Infinity;
  for (const p of places) {
    const d = Math.hypot(p.x - from.x, p.y - from.y);
    if (d < bestDistance) [best, bestDistance] = [p, d];
  }
  return best && { x: best.x, y: best.y };
};

/** The river tile nearest the camp. */
function nearestRiver(camp: Tile): Tile | undefined {
  return nearestTo(
    camp,
    ww.currentWorld!.tiles.filter((t) => t.river),
  );
}

/** The tile the chronicle row of a `type` strike points at: where in the town
 *  that disaster is felt first, or the camp when there is no such place. */
function placeOf(type: DisasterType, settlement: Settlement): Tile {
  const camp: Tile = { x: settlement.getCamp().x, y: settlement.getCamp().y };
  const standing = settlement.getBuildingSites().filter((b) => isStanding(b.state));
  switch (type) {
    case 'storm':
      return nearestTo(camp, standing) ?? camp;
    case 'flood': {
      const { x, y } = townFlood(settlement) ?? nearestRiver(camp) ?? camp;
      return { x, y };
    }
    case 'wolf':
    case 'livestock': {
      const state = settlement.getState();
      const animal = liveHerd(state.economy.pastures, state.tickCount)[0];
      return animal ? { x: Math.floor(animal.x), y: Math.floor(animal.y) } : camp;
    }
    case 'blight':
      return settlement.getFields().flatMap((f) => f.tiles)[0] ?? camp;
    case 'disease':
    case 'accident': {
      const patient = settlement.getVillagerPositions()[0];
      return patient ? { x: Math.floor(patient.x), y: Math.floor(patient.y) } : camp;
    }
    default:
      return camp;
  }
}

/** What a strike can cost the town, read before and after it. */
function tally(settlement: Settlement) {
  const { population, disasters } = settlement.getState();
  return {
    food: settlement.state.food + settlement.getHomeStocks().reduce((kg, h) => kg + h.foodKg, 0),
    population,
    herd: settlement.herdSize(),
    infected: disasters.infected,
    crop: disasters.standingCrop ?? 1,
    fires: settlement.getBurningTiles().length,
  };
}

/** 'woodenHouse' -> 'wooden house'. */
const buildingName = (typeId: string): string => typeId.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The chronicle's line for a strike: what happened, and what it cost. */
function describe(
  type: DisasterType,
  at: Tile,
  lost: ReturnType<typeof tally>,
  settlement: Settlement,
  logged: string,
): string {
  const covers = (b: Site): boolean => b.footprint.some((f) => b.x + f.dx === at.x && b.y + f.dy === at.y);
  const sites = settlement.getBuildingSites().filter((b) => isStanding(b.state));
  const costs: string[] = [];
  if (lost.food >= 0.5) costs.push(`${Math.round(lost.food)} kg of food lost`);
  if (lost.herd > 0) costs.push(`${count(lost.herd, 'animal', 'animals')} killed`);
  const cropPercent = Math.round(lost.crop * 100);
  if (cropPercent > 0) costs.push(`${cropPercent}% of the crop lost`);
  if (lost.population > 0) costs.push(`${count(lost.population, 'villager', 'villagers')} killed`);

  const headline = ((): string => {
    switch (type) {
      case 'fire': {
        // No new flame: the tile pointed at may still be burning from before.
        if (lost.fires >= 0) return 'Fire: nothing left to burn';
        const site = sites.find(covers);
        return site ? `Fire breaks out in the ${buildingName(site.typeId)}` : 'Fire breaks out in the camp';
      }
      case 'disease': {
        const cases = Math.round(-lost.infected);
        return cases > 0
          ? `Disease breaks out: ${count(cases, 'villager falls', 'villagers fall')} ill`
          : 'Disease: nobody left to infect';
      }
      case 'storm':
        return sites.length > 0 ? `Storm: ${count(sites.length, 'building', 'buildings')} battered` : 'Storm';
      case 'flood': {
        if (townFlood(settlement) === null) return 'The river floods, clear of the town';
        const flooded = floodedSites(settlement).length;
        return flooded > 0
          ? `The river floods: ${count(flooded, 'building', 'buildings')} under water`
          : 'The river floods';
      }
      case 'cold':
        return `Cold snap: ${settlement.coldSnapC()} °C`;
      case 'wolf':
        return 'Wolves attack';
      case 'blight':
        return 'Blight in the fields';
      default:
        return logged[0]!.toUpperCase() + logged.slice(1);
    }
  })();
  return costs.length > 0 ? `${headline}; ${costs.join(', ')}` : headline;
}

/** While a forced cold snap is on, the valley's weather is that cold too. */
function chillClimate(): void {
  const snapC = ww.settlement?.coldSnapC() ?? null;
  if (snapC === null || !ww.climate) return;
  const state = ww.climate.getState();
  if (state.temperature > snapC) ww.climate.setState({ ...state, temperature: snapC });
}

/** The disaster log of a save, checked and copied; empty when it has none. */
function readLog(saved: unknown): DisasterEvent[] {
  if (saved === undefined) return [];
  const tile = (v: unknown): boolean => v === null || Number.isFinite(v);
  const wellFormed =
    Array.isArray(saved) &&
    saved.every(
      (e) =>
        isDisasterType(e?.type) &&
        typeof e.description === 'string' &&
        [e.tick, e.foodLost, e.populationLost].every(Number.isFinite) &&
        tile(e.x) &&
        tile(e.y),
    );
  if (!wellFormed) throw new RangeError('load: the debug disaster log is malformed');
  return saved.map((e: DisasterEvent) => ({ ...e }));
}

registerSystem({
  name: 'debug-disasters',
  onDay: chillClimate,
  onSave: (): DisasterEvent[] => ww.disasterEventLog.map((e) => ({ ...e })),
  // The log of the save, never the running town's.
  onLoad: (saved) => void (ww.disasterEventLog = readLog(saved)),
});

/** Trigger a debug disaster (god power, observer debug menu only): strikes the
 *  live town and records the event so it appears in the observer chronicle. */
export function triggerDisaster(type: DisasterType): DisasterEvent {
  const settlement = ww.settlement;
  if (!settlement) {
    throw new Error('triggerDisaster: settlement not initialized; call init() first');
  }
  const before = tally(settlement);
  const struck = settlement.strikeDisaster(type, placeOf(type, settlement));
  chillClimate();
  const after = tally(settlement);
  const lost = {
    food: before.food - after.food,
    population: before.population - after.population,
    herd: before.herd - after.herd,
    infected: before.infected - after.infected,
    crop: before.crop - after.crop,
    fires: before.fires - after.fires,
  };
  const at = { x: struck.x!, y: struck.y! };
  const event: DisasterEvent = {
    type,
    tick: struck.tick,
    description: describe(type, at, lost, settlement, struck.description),
    foodLost: Math.round(lost.food),
    populationLost: lost.population,
    ...at,
  };
  ww.disasterEventLog.push(event);
  return event;
}

/** Disaster events triggered from the observer debug menu, newest last. */
export function disasterEvents(): ReadonlyArray<DisasterEvent> {
  return ww.disasterEventLog;
}
