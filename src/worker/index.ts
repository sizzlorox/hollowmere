import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import { Settlement, type SettlementRecord, type WorldState } from '../sim/settlement.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import { Climate } from '../sim/climate.js';
import { Ecology, type EcologyYearlyRecord, type EcologyState } from '../sim/ecology.js';
import { Council, type ChronicleEntry, type TownBoardKnowledge } from '../sim/council.js';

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
  // Same source runs headless in Node and in a Web Worker. No DOM here.
  settlement = new Settlement(resolvedSeed);
  currentWorld = generateWorld(resolvedSeed);
  climate = new Climate(resolvedSeed);
  ecology = new Ecology(resolvedSeed, currentWorld);
  worldSeed = resolvedSeed;
  council = new Council(resolvedSeed);
  lastCouncilMonth = null;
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
  if (!settlement || !council) {
    return;
  }
  const snapshot = settlement.snapshot();
  const population = settlement.getPopulation();
  const food = settlement.getFood();
  // 0.2 kg food per person per day (data/sim.json settlement.tuning).
  const consumptionPerMonth = population * 0.2 * 30;
  const knowledge: TownBoardKnowledge = {
    tick: tickCount,
    year: snapshot.clock.year,
    month: snapshot.clock.month,
    season: snapshot.clock.season,
    population,
    stocks: new Map([['food', food]]),
    consumptionPerMonth: new Map([['food', consumptionPerMonth]]),
    productionPerMonth: new Map([['food', 0]]),
    housingCapacity: 0,
    housingOccupied: 0,
  };
  const forecasts = council.assess(knowledge);
  const problems = council.prioritise(forecasts, knowledge);
  council.act(tickCount, knowledge, problems);
}

/** Every council decision, with reasons — the explainable chronicle. */
export function chronicle(): ReadonlyArray<ChronicleEntry> {
  if (!council) {
    return [];
  }
  return council.chronicle();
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
export const SAVE_SCHEMA_VERSION = 2;

/** Read a ReadableStream<Uint8Array> to a byte array. */
async function streamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
  const body = new Response(JSON.stringify(payload)).body as ReadableStream<Uint8Array>;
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

