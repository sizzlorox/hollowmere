import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import { Settlement, type SettlementRecord, type WorldState } from '../sim/settlement.js';
import { generateWorld, type World, type Tile } from '../sim/worldgen.js';
import { Climate, type ClimateSnapshot } from '../sim/climate.js';
import { Ecology, type EcologyYearlyRecord, type EcologyState } from '../sim/ecology.js';
import { buildingType } from '../sim/building.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { SiteContext } from '../sim/council.js';

let settlement: Settlement | null = null;
let climate: Climate | null = null;
let ecology: Ecology | null = null;
let currentWorld: World | null = null;
let worldSeed: number = 1;
// Last game day for which climate/ecology have been advanced. -1 = not yet
// initialised; set to 0 during init() so day 0 exists before the first tick.
let lastDay = -1;
let council: Council | null = null;
/** Last (year, month) for which the council ran, so it runs once per month. */
let lastCouncilMonth: { year: number; month: number } | null = null;

/** One debug-triggered disaster event, displayed in the observer chronicle. */
export interface DisasterEvent {
  readonly type: 'fire' | 'disease' | 'storm' | 'cold' | 'famine' | 'blight';
  readonly tick: number;
  readonly description: string;
  /** Stock kg destroyed, when applicable. */
  readonly foodLost: number;
  /** Villagers lost, when applicable. */
  readonly populationLost: number;
}

/** Disaster events triggered from the observer debug menu, newest last. */
let disasterEventLog: DisasterEvent[] = [];

/**
 * Headless simulation worker boundary. The same source runs in a Web Worker
 * (browser) and under Node (tests, `npm run sim`, `npm run balance`). No DOM.
 */
export function init(seed?: number, config?: unknown): { ticksPerYear: number } {
  if (seed !== undefined && !Number.isFinite(seed)) {
    throw new TypeError(`init: seed must be a finite number, got ${seed}`);
  }
  if (config !== undefined && (config === null || typeof config !== 'object')) {
    throw new TypeError(`init: config must be an object, got ${config}`);
  }
  const resolvedSeed = seed ?? 1;
  // Generate the world before the settlement so movement can read terrain.
  currentWorld = generateWorld(resolvedSeed);
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  settlement = new Settlement(resolvedSeed, currentWorld!);
  climate = new Climate(resolvedSeed);
  ecology = new Ecology(resolvedSeed, currentWorld);
  worldSeed = resolvedSeed;
  council = new Council(resolvedSeed);
  lastCouncilMonth = null;
  // A new world starts with a clean disaster log: old events must not leak
  // into the new world's chronicle.
  disasterEventLog = [];
  climate.advanceDay();
  // Initialise day 0 before the first tick so climate/ecology report the
  // starting day's weather and ecology state.
  climate.advanceDay();
  ecology.advanceDay(climate.snapshot());
  lastDay = 0;
  return { ticksPerYear: TICKS_PER_YEAR };
}



export function tick(): number {
  if (!settlement) {
    throw new Error('tick: settlement not initialized; call init() first');
  }
  settlement.tick();
  const tickCount = settlement.getTickCount();
  // Advance climate and ecology once per game day (1440 ticks).
  const day = Math.floor(tickCount / TICKS_PER_DAY);
  if (day !== lastDay) {
    if (!climate || !ecology) {
      throw new Error('tick: climate or ecology not initialized');
    }
    climate.advanceDay();
    ecology.advanceDay(climate.snapshot());
    lastDay = day;
  }
  // Run the council once per game month on the town board's knowledge.
  const month = Math.floor(tickCount / (TICKS_PER_DAY * DAYS_PER_MONTH));
  const year = Math.floor(tickCount / TICKS_PER_YEAR);
  const councilMonth = { year, month: month % DAYS_PER_MONTH };
  if (
    !lastCouncilMonth ||
    councilMonth.year !== lastCouncilMonth.year ||
    councilMonth.month !== lastCouncilMonth.month
  ) {
    lastCouncilMonth = councilMonth;
    runCouncil(tickCount);
  }
  return tickCount;
}
function runCouncil(tickCount: number): void {
  if (!settlement || !council || !currentWorld) {
    return;
  }
  // The council's only information source is the town board's knowledge of
  // the settlement's current state.
  const knowledge = settlement.getBoardKnowledge();
  const forecasts = council.assess(knowledge);
  const problems = council.prioritise(forecasts, knowledge);

  // Build the site-scoring context from the world and the settlement's
  // council-placed buildings and roads. Candidates are buildable tiles that
  // are not already occupied by a building.
  const occupied = new Set<string>();
  for (const b of settlement.getBuildings()) {
    occupied.add(`${b.x},${b.y}`);
  }
  const homes: Array<{ x: number; y: number }> = [];
  const storage: Array<{ x: number; y: number }> = [];
  const buildings: Array<{ x: number; y: number }> = [];
  for (const b of settlement.getBuildings()) {
    buildings.push({ x: b.x, y: b.y });
    const category = buildingType(b.typeId).category;
    if (category === 'housing') homes.push({ x: b.x, y: b.y });
    else if (category === 'storage') storage.push({ x: b.x, y: b.y });
  }
  const candidates: Array<{ x: number; y: number; elevation: number; terrain: string; river: boolean; lake: boolean; fertility: number; moisture: number; forestDensity: number; forestAge: number; deposit: string; meadow: boolean; wildFood: boolean }> = [];
  for (const tile of currentWorld.tiles) {
    if (
      tile.terrain === 'water' ||
      tile.river ||
      tile.lake ||
      occupied.has(`${tile.x},${tile.y}`)
    ) {
      continue;
    }
    candidates.push(tile);
  }

  const siteContext: SiteContext = {
    homes,
    storage,
    resources: [],
    roads: settlement.getRoadTiles(),
    buildings,
    purpose: 'workshop',
    candidates,
  };

  const decisions = council.act(tickCount, knowledge, problems, siteContext);
  // Apply each approved project to the settlement. Deferrals change nothing.
  for (const decision of decisions) {
    if (decision.type === 'project' && decision.projectId) {
      settlement.applyProject(decision);
    }
  }
}

/** Every council decision, with reasons — the explainable chronicle. */
export function chronicle(): ReadonlyArray<ChronicleEntry> {
  if (!council) {
    return [];
  }
  return council.chronicle();
}
/** Every villager ever born in this world, with family links, age, and cause of death. */
export function villagers(): ReadonlyArray<VillagerRecord> {
  if (!settlement) {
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
  if (!currentWorld) {
    return undefined;
  }
  return currentWorld.getTile(x, y);
}

/** Current ecology state: per-tile tree stage, animal populations, fish stock. */
export function ecologyState(): EcologyState {
  if (!ecology) {
    throw new Error('ecologyState: ecology not initialized; call init() first');
  }
  return ecology.getState();
}

/** Current day's weather and climate snapshot. */
export function climateSnapshot(): ClimateSnapshot {
  if (!climate) {
    throw new Error('climateSnapshot: climate not initialized; call init() first');
  }
  return climate.snapshot();
}

/** Trigger a debug disaster (god power, observer debug menu only). Mutates sim
 * state and records the event so it appears in the observer chronicle. */
export function triggerDisaster(type: 'fire'): DisasterEvent {
  if (!settlement) {
    throw new Error('triggerDisaster: settlement not initialized; call init() first');
  }
  const state = getState();
  const tick = state.tickCount;
  let foodLost = 0;
  if (type === 'fire') {
    // A fire destroys a quarter of the town's food stock.
    foodLost = Math.floor(state.food * 0.25);
    settlement.setState({ ...state, food: Math.max(0, state.food - foodLost) });
  }
  const event: DisasterEvent = {
    type,
    tick,
    description: `Fire: ${foodLost} kg of stock destroyed`,
    foodLost,
    populationLost: 0,
  };
  disasterEventLog.push(event);
  return event;
}

/** Disaster events triggered from the observer debug menu, newest last. */
export function disasterEvents(): ReadonlyArray<DisasterEvent> {
  return disasterEventLog;
}


export function state(): { tickCount: number } {
  if (!settlement) {
    throw new Error('state: settlement not initialized; call init() first');
  }
  return { tickCount: settlement.getTickCount() };
}

/** Completed yearly records (population, births, deaths, food). */
export function yearlyRecords(): SettlementRecord[] {
  if (!settlement) {
    throw new Error('yearlyRecords: settlement not initialized; call init() first');
  }
  return settlement.snapshot().records;
}

/** Completed yearly ecology records (trees, animals, fish). */
export function ecologyYearlyRecords(): EcologyYearlyRecord[] {
  if (!ecology) {
    throw new Error('ecologyYearlyRecords: ecology not initialized; call init() first');
  }
  return ecology.yearlyRecords();
}

/** The procedurally generated world for the current seed. */
export function world(): World {
  if (!currentWorld) {
    throw new Error('world: world not initialized; call init() first');
  }
  return currentWorld;
}

/** Full serialisable state: everything that affects future ticks from this point. */
export function getState(): WorldState & { world: { seed: number; width: number; height: number; tileCount: number }; ecology: unknown } {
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

/**
 * Increment whenever the serialised save format changes. Older saves are rejected
 * by load() so a future migration path can be added without silently corrupting
 * a world.
 */
export const SAVE_SCHEMA_VERSION = 3;

/** Read a ReadableStream<Uint8Array> to a byte array. */
async function streamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** JSON serialiser that preserves `Map` values (e.g. pasture animals) as
 *  arrays of pairs so they round-trip through `JSON.stringify` losslessly.
 */
export function jsonSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, value) => {
    if (value instanceof Map) {
      return [...value.entries()];
    }
    return value;
  });
}

/** Serialise the complete world state to versioned, gzipped JSON. */
export async function save(): Promise<Uint8Array> {
  if (!settlement) {
    throw new Error('save: settlement not initialized; call init() first');
  }
  if (!climate || !ecology) {
    throw new Error('save: climate or ecology not initialized');
  }
  const payload = {
    version: SAVE_SCHEMA_VERSION,
    state: settlement.getState(),
    climate: climate.getState(),
    ecology: ecology.getState(),
    worldSeed: worldSeed,
  };
  const body = new Response(jsonSerialize(payload)).body as ReadableStream<Uint8Array>;
  const compressed = body.pipeThrough(new CompressionStream('gzip'));
  return streamToBytes(compressed);
}


/**
 * Load a gzipped, versioned save produced by save(). Validates the schema version
 * and restores the complete world state; throws on a corrupted or unsupported file.
 */
export async function load(bytes: Uint8Array | ArrayBuffer): Promise<void> {
  if (!settlement) {
    throw new Error('load: settlement not initialized; call init() first');
  }
  if (!climate || !ecology) {
    throw new Error('load: climate or ecology not initialized');
  }
  let decompressed: Uint8Array;
  try {
    const body = new Response(bytes as BodyInit).body as ReadableStream<Uint8Array>;
    const raw = body.pipeThrough(new DecompressionStream('gzip'));
    decompressed = await streamToBytes(raw);
  } catch (err) {
    throw new Error(
      `load: corrupted save payload (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
  let file: { version: number; state: unknown; climate?: unknown; ecology?: unknown; worldSeed?: number };
  try {
    file = JSON.parse(new TextDecoder().decode(decompressed));
  } catch (err) {
    throw new Error(
      `load: save payload is not valid JSON (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
  if (!file || typeof file !== 'object' || !('version' in file)) {
    throw new Error('load: save payload is missing a schema version');
  }
  if (file.version !== SAVE_SCHEMA_VERSION) {
    throw new Error(
      `load: unsupported save schema version ${file.version}; expected ${SAVE_SCHEMA_VERSION}`,
    );
  }
  // Snapshot every subsystem before applying anything so a rejected restoration
  // (settlement, climate, or ecology) leaves the world exactly as it was.
  const settlementSnapshot = settlement.getState();
  const climateSnapshot = climate.getState();
  const ecologySnapshot = ecology.getState();
  try {
    settlement.setState(file.state as WorldState);
    climate.setState(file.climate as { dayOfYear: number; year: number; temperature: number; dayLengthFraction: number; daylightTicks: number; precipitation: number; snowCover: number; growingDegreeDays: number; lastFrost: number | null; firstFrost: number | null; rng: [number, number, number, number] });
    ecology.setState(file.ecology as EcologyState);
  } catch (err) {
    // Roll back every subsystem to the pre-load snapshot. Snapshots come from
    // getState(), so they are valid and will not throw when reapplied.
    settlement.setState(settlementSnapshot);
    climate.setState(climateSnapshot);
    ecology.setState(ecologySnapshot);
    throw err;
  }

  // Restore the world seed (default to the current one for saves written before
  // the world was added) and regenerate the deterministic world from it.
  // Done after state restoration so a rejected save leaves the world unchanged.
  if (typeof file.worldSeed === 'number' && Number.isFinite(file.worldSeed)) {
    worldSeed = file.worldSeed;
    currentWorld = generateWorld(worldSeed);
  }
  // Re-sync lastDay to the restored clock day so climate/ecology continue
  // from the right day on the next tick.
  lastDay = Math.floor(settlement.getTickCount() / TICKS_PER_DAY);
}

