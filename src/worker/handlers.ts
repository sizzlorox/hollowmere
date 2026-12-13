import type { SettlementRecord, WorldState } from '../sim/settlement.js';
import type { World, Tile } from '../sim/worldgen.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { EcologyYearlyRecord, EcologyState } from '../sim/ecology.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DeathCause } from '../sim/needs.js';
import type { ChronicleEntry } from '../sim/council.js';
import type { DisasterType } from '../sim/disasters.js';
import { ww, type DisasterEvent } from './state.js';
import { tick } from './lifecycle.js';
import { PacedLoop } from './pacing.js';
import { isLivestockId, type HerdAnimal } from './render-livestock.js';
import { liveHerd } from './render-state.js';
import type { Speed } from '../ui/types.js';

export { villagerAgent, buildingAgent } from './agent-detail.js';
export { townEvents } from './town-events.js';
// Statistics history and debug overlay grids register worker systems (monthly
// samples, path usage) on import, so they load with the handlers.
export { statsHistory } from './observer-stats.js';
export { overlayGrid } from './overlay-grids.js';

// Per-message handlers: read-only queries and debug commands on the live
// world. The router dispatches worker messages to these; Node callers (tests,
// `npm run sim`) call them directly through index.ts.

/** Every council decision, with reasons — the explainable chronicle. */
export function chronicle(): ReadonlyArray<ChronicleEntry> {
  if (!ww.council) {
    return [];
  }
  return ww.council.chronicle();
}

/** Every villager ever born in this world, with family links, age, and cause of death. */
export function villagers(): ReadonlyArray<VillagerRecord> {
  if (!ww.settlement) {
    return [];
  }
  return (getState().genealogy as unknown as VillagerRecord[]);
}

/** One villager's full record: name, sex, age, parents, spouse, children, death. */
export function villager(id: number): VillagerRecord | undefined {
  return villagers().find((v) => v.id === id);
}

/** The tile at world coordinates, or undefined when out of bounds. */
export function tile(x: number, y: number): Tile | undefined {
  if (!ww.currentWorld) {
    return undefined;
  }
  return ww.currentWorld.getTile(x, y);
}

/** Current ecology state: per-tile tree stage, animal populations, fish stock. */
export function ecologyState(): EcologyState {
  if (!ww.ecology) {
    throw new Error('ecologyState: ecology not initialized; call init() first');
  }
  return ww.ecology.getState();
}

/** One individual animal as exposed for click-to-inspect. `count` is always 1
 *  (one record per animal). */
type AnimalInfo = {
  readonly id: number;
  readonly species: string;
  readonly count: number;
  readonly x: number;
  readonly y: number;
  readonly state: string;
  readonly sex: 'female' | 'male';
  readonly ageDays: number;
  /** 0 = sated, 1 = starving. */
  readonly hunger: number;
  readonly homeX: number;
  readonly homeY: number;
};

/** Every individual animal in the ecology, with its position and behaviour.
 *  `id` is the ecology's animal id. Used for click-to-inspect of animals. */
export function animals(): ReadonlyArray<AnimalInfo> {
  if (!ww.ecology) {
    throw new Error('animals: ecology not initialized; call init() first');
  }
  return ww.ecology.animals().map((a) => ({
    id: a.id,
    species: a.species,
    count: 1,
    x: a.x,
    y: a.y,
    state: a.state,
    sex: a.sex,
    ageDays: a.ageDays,
    hunger: a.hunger,
    homeX: a.homeX,
    homeY: a.homeY,
  }));
}

/** One animal by its render id: an ecology animal, or a head of the settlers'
 *  herd (render-livestock.ts ids); undefined when it does not exist (or died). */
export function animal(id: number): AnimalInfo | (HerdAnimal & { readonly count: number }) | undefined {
  if (isLivestockId(id)) {
    const settlement = ww.settlement;
    if (!settlement) return undefined;
    const state = settlement.getState();
    const head = liveHerd(state.economy.pastures, state.tickCount).find((a) => a.id === id);
    return head ? { ...head, count: 1 } : undefined;
  }
  return animals().find((a) => a.id === id);
}

/** A council-placed building as exposed for click-to-inspect. */
type BuildingInfo = {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly typeId: string;
};

/** Council-placed construction sites and completed buildings, with a stable
 *  array index as id. Used for click-to-inspect of buildings. */
export function buildings(): ReadonlyArray<BuildingInfo> {
  return (ww.settlement?.getBuildings() ?? []).map((b, id) => ({
    id,
    x: b.x,
    y: b.y,
    typeId: b.typeId,
  }));
}

/** One building by array index, or undefined when out of range. */
export function building(id: number): BuildingInfo | undefined {
  return buildings().find((b) => b.id === id);
}

/** The building at world tile `(x, y)`, or undefined when there is none.
 *  Used for click-to-inspect hit tests. */
export function buildingAt(x: number, y: number): BuildingInfo | undefined {
  return buildings().find((b) => b.x === x && b.y === y);
}

/** Tree stage names, indexed by tree stage (0..5). */
const TREE_STAGE_NAMES: readonly string[] = [
  'seedling',
  'sapling',
  'young',
  'mature',
  'old',
  'ancient',
];

/** No tree present at a tile (ecology treeStage sentinel). */
const TREE_NONE = -1;

/** The tree at world tile `(x, y)`, or undefined when there is no tree there.
 *  Used for click-to-inspect of trees. */
export function treeAt(x: number, y: number): {
  readonly x: number;
  readonly y: number;
  readonly stage: number;
  readonly stageName: string;
} | undefined {
  const e = ecologyState();
  const w = ww.currentWorld;
  if (!w) {
    return undefined;
  }
  if (x < 0 || x >= w.width || y < 0 || y >= w.height) {
    return undefined;
  }
  const stage = e.treeStage[y * w.width + x];
  if (stage === TREE_NONE) {
    return undefined;
  }
  return {
    x,
    y,
    stage,
    stageName: TREE_STAGE_NAMES[stage] ?? `stage-${stage}`,
  };
}

/** Current day's weather and climate snapshot. */
export function climateSnapshot(): ClimateSnapshot {
  if (!ww.climate) {
    throw new Error('climateSnapshot: climate not initialized; call init() first');
  }
  return ww.climate.snapshot();
}

/** Trigger a debug disaster (god power, observer debug menu only). Mutates sim
 *  state and records the event so it appears in the observer chronicle. */
export function triggerDisaster(type: DisasterType): DisasterEvent {
  const settlement = ww.settlement;
  if (!settlement) {
    throw new Error('triggerDisaster: settlement not initialized; call init() first');
  }
  const state = getState();
  const tick = state.tickCount;
  let foodLost = 0;
  const populationLost = 0;
  let description: string;
  if (type === 'fire') {
    // A fire destroys a quarter of the town's food stock.
    foodLost = Math.floor(state.food * 0.25);
    settlement.setState({ ...state, food: Math.max(0, state.food - foodLost) });
    description = `Fire: ${foodLost} kg of stock destroyed`;
  } else {
    description = `Disaster: ${type} triggered`;
  }
  const event: DisasterEvent = {
    type,
    tick,
    description,
    foodLost,
    populationLost,
  };
  ww.disasterEventLog.push(event);
  return event;
}

/** Disaster events triggered from the observer debug menu, newest last. */
export function disasterEvents(): ReadonlyArray<DisasterEvent> {
  return ww.disasterEventLog;
}

/** Simulate headlessly up to tick `toTick`: every tick runs through the full
 *  tick() (all systems, day and month hooks), none is skipped, so the world is
 *  exactly what ticking one by one would give. No-op when `toTick` is not
 *  ahead. Returns the tick count reached. Used by URL fast-forward and
 *  `npm run screenshot`. */
export function fastForward(toTick: number): number {
  if (typeof toTick !== 'number' || !Number.isInteger(toTick) || toTick < 0) {
    throw new TypeError(`fastForward: toTick must be a non-negative integer, got ${String(toTick)}`);
  }
  const settlement = ww.settlement;
  if (!settlement) {
    throw new Error('fastForward: settlement not initialized; call init() first');
  }
  let tickCount = settlement.getTickCount();
  while (tickCount < toTick) {
    const next = tick();
    if (next <= tickCount) {
      throw new Error(`fastForward: tick() did not advance past ${tickCount}`);
    }
    tickCount = next;
  }
  return tickCount;
}

/** Called after each clock pump that ran ticks (the worker bridge posts the
 *  render stream from it). */
let onClockAdvanced: ((ticksRun: number) => void) | null = null;

/** The worker's real-time clock: runs speed × BASE_TICKS_PER_SECOND ticks per
 *  real second through tick(), never skipping one. Paused until setSpeed. */
export const workerClock = new PacedLoop({
  now: () => performance.now(),
  tick,
  onAdvanced: (n) => onClockAdvanced?.(n),
});

/** Listen for clock pumps that advanced the sim (one listener; null clears). */
export function setClockListener(listener: ((ticksRun: number) => void) | null): void {
  onClockAdvanced = listener;
}

/** Speed control: 0 pauses, otherwise 1, 3, 10, 30 or 100 × the 1× tick rate.
 *  Throws RangeError for any other value. Returns the speed now in effect. */
export function setSpeed(speed: Speed): Speed {
  workerClock.setSpeed(speed);
  return workerClock.getSpeed();
}

export function state(): { tickCount: number } {
  if (!ww.settlement) {
    throw new Error('state: settlement not initialized; call init() first');
  }
  return { tickCount: ww.settlement.getTickCount() };
}

/** Completed yearly records (population, births, deaths, food). */
export function yearlyRecords(): SettlementRecord[] {
  if (!ww.settlement) {
    throw new Error('yearlyRecords: settlement not initialized; call init() first');
  }
  return ww.settlement.snapshot().records;
}

/**
 * Deaths this year, by cause — one entry for every DeathCause
 *  (starvation, cold, thirst, health, oldAge, infant, fire, disease, famine,
 *  storm, flood, wolf, blight, livestock, accident, other). Read-only observer
 *  data; resets at each year boundary.
 */
export function getDeathsByCause(): Readonly<Record<DeathCause, number>> {
  if (!ww.settlement) {
    throw new Error(
      'getDeathsByCause: settlement not initialized; call init() first',
    );
  }
  return ww.settlement.getDeathsByCause();
}

/** Completed yearly ecology records (trees, animals, fish). */
export function ecologyYearlyRecords(): EcologyYearlyRecord[] {
  if (!ww.ecology) {
    throw new Error('ecologyYearlyRecords: ecology not initialized; call init() first');
  }
  return ww.ecology.yearlyRecords();
}

/** The procedurally generated world for the current seed. */
export function world(): World {
  if (!ww.currentWorld) {
    throw new Error('world: world not initialized; call init() first');
  }
  return ww.currentWorld;
}

/** Full serialisable state: everything that affects future ticks from this point. */
export function getState(): WorldState & { world: { seed: number; width: number; height: number; tileCount: number }; ecology: unknown } {
  const { settlement, currentWorld, ecology } = ww;
  if (!settlement) {
    throw new Error('getState: settlement not initialized; call init() first');
  }
  if (!currentWorld) {
    throw new Error('getState: world not initialized; call init() first');
  }
  if (!ecology) {
    throw new Error('getState: ecology not initialized; call init() first');
  }
  return {
    ...settlement.getState(),
    world: {
      seed: currentWorld.seed,
      width: currentWorld.width,
      height: currentWorld.height,
      tileCount: currentWorld.tiles.length,
    },
    ecology: ecology.getState(),
  };
}
