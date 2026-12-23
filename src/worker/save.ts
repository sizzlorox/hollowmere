import { TICKS_PER_DAY, TICKS_PER_YEAR, DAYS_PER_MONTH } from '../sim/config.js';
import type { WorldState } from '../sim/settlement.js';
import { generateWorld } from '../sim/worldgen.js';
import type { EcologyState } from '../sim/ecology.js';
import { ww, type WorkerWorld } from './state.js';
import { Council, type CouncilState } from '../sim/council.js';
import { init, loadSystems, saveSystems } from './lifecycle.js';
import { keepStatsHistory, restartStatsHistory } from './observer-stats.js';

/**
 * Increment whenever the serialised save format changes. Older saves are rejected
 * by load() so a future migration path can be added without silently corrupting
 * a world. A field added since version 3 is optional instead: load() says what
 * a save without it gets, so players keep their towns.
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
  const { settlement, climate, ecology, council } = ww;
  if (!settlement) {
    throw new Error('save: settlement not initialized; call init() first');
  }
  if (!climate || !ecology || !council) {
    throw new Error('save: climate, ecology or council not initialized');
  }
  const payload: SaveFile = {
    version: SAVE_SCHEMA_VERSION,
    state: settlement.saveState(),
    climate: climate.getState(),
    ecology: ecology.getState(),
    council: council.getState(),
    systems: saveSystems(),
    worldSeed: ww.worldSeed,
  };
  const body = new Response(jsonSerialize(payload)).body as ReadableStream<Uint8Array>;
  const compressed = body.pipeThrough(new CompressionStream('gzip'));
  return streamToBytes(compressed);
}

type SaveFile = {
  version: number;
  state: unknown;
  climate?: unknown;
  ecology?: unknown;
  /** The council's chronicle and projects. Absent in older saves: the town
   *  gets a new council with an empty chronicle. */
  council?: unknown;
  /** What the worker's own logs hold (marriages, finished buildings), by
   *  system name (lifecycle.ts onSave). Absent in older saves. */
  systems?: Record<string, unknown>;
  worldSeed?: number;
};

/** Gunzip and parse a save payload, validating its schema version. */
async function decodeSave(bytes: Uint8Array | ArrayBuffer): Promise<SaveFile> {
  let decompressed: Uint8Array;
  const head = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // gzip magic 1f 8b: reject other files with a message a person can act on
  // (the stream error for non-gzip input is just "Failed to fetch").
  if (head.length < 2 || head[0] !== 0x1f || head[1] !== 0x8b) {
    throw new Error('load: corrupted save payload (not gzip data, so not a Hollowmere save file)');
  }
  try {
    const body = new Response(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).body as ReadableStream<Uint8Array>;
    const raw = body.pipeThrough(new DecompressionStream('gzip'));
    decompressed = await streamToBytes(raw);
  } catch (err) {
    throw new Error(
      `load: corrupted save payload (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
  let file: SaveFile;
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
  return file;
}

/**
 * Load a gzipped, versioned save produced by save(). Validates the schema version
 * and restores the complete world state; throws on a corrupted or unsupported file.
 */
export async function load(bytes: Uint8Array | ArrayBuffer): Promise<void> {
  let { settlement, climate, ecology } = ww;
  if (!settlement) {
    throw new Error('load: settlement not initialized; call init() first');
  }
  if (!climate || !ecology) {
    throw new Error('load: climate or ecology not initialized');
  }
  const file = await decodeSave(bytes);
  // Snapshot everything that load() mutates before applying anything so a
  // rejected restoration (settlement, climate, ecology, or the seed/world)
  // leaves the world exactly as it was.
  const settlementSnapshot = settlement.saveState();
  const climateSnapshot = climate.getState();
  const ecologySnapshot = ecology.getState();
  const systemsSnapshot = saveSystems();
  const putStatsBack = keepStatsHistory();
  const savedSeed =
    typeof file.worldSeed === 'number' && Number.isFinite(file.worldSeed) ? file.worldSeed : ww.worldSeed;
  // A save from another seed has other terrain: the settlement and ecology
  // validate (and move on) the terrain they were built with, so restoring
  // into the running instances would fail ("animal stands on water"). A save
  // without the live town (live-save.ts) replaces only part of the settlement,
  // so the running town's roads, buildings and disasters would stay. Build
  // fresh instances on the save's terrain first in either case; on failure the
  // previous instances, untouched, are put back.
  const hasLiveTown = (file.state as { live?: unknown } | null | undefined)?.live !== undefined;
  const reinit = savedSeed !== ww.worldSeed || !hasLiveTown;
  const previous: WorkerWorld = { ...ww };
  try {
    if (reinit) {
      init(savedSeed);
      settlement = ww.settlement!;
      climate = ww.climate!;
      ecology = ww.ecology!;
    }
    settlement.setState(file.state as WorldState);
    climate.setState(file.climate as { dayOfYear: number; year: number; temperature: number; dayLengthFraction: number; daylightTicks: number; precipitation: number; snowCover: number; growingDegreeDays: number; lastFrost: number | null; firstFrost: number | null; rng: [number, number, number, number] });
    ecology.setState(file.ecology as EcologyState);
    // A council of its own, never the running one's: its chronicle belongs to
    // the town that is being left.
    const council = new Council(savedSeed);
    if (file.council !== undefined) council.setState(file.council as CouncilState);
    ww.council = council;

    // Restore the world seed (default to the current one for saves written
    // before the world was added) and regenerate the deterministic world from
    // it. generateWorld rejects invalid seeds, so a corrupted save fails here
    // and is rolled back like any other subsystem instead of leaving
    // worldSeed and currentWorld out of sync.
    if (typeof file.worldSeed === 'number' && Number.isFinite(file.worldSeed)) {
      ww.worldSeed = file.worldSeed;
      ww.currentWorld = generateWorld(ww.worldSeed);
    }

    // Re-sync lastDay to the restored clock day so climate/ecology continue
    // from the right day on the next tick.
    ww.lastDay = Math.floor(settlement.getTickCount() / TICKS_PER_DAY);
    // Re-sync the council's month clock to the restored month so it keeps its
    // once-per-month schedule: a save taken in month M already had its council
    // run for month M, so the next council run must wait for month M + 1. A
    // save taken at tick 0 (before the first tick) leaves it null so the
    // council runs for month 0 on the next tick, matching init().
    if (settlement.getTickCount() > 0) {
      const restoredMonth = Math.floor(
        settlement.getTickCount() / (TICKS_PER_DAY * DAYS_PER_MONTH),
      );
      const restoredYear = Math.floor(settlement.getTickCount() / TICKS_PER_YEAR);
      ww.lastCouncilMonth = {
        year: restoredYear,
        month: restoredMonth % DAYS_PER_MONTH,
      };
    } else {
      ww.lastCouncilMonth = null;
    }
    // A restored world starts with a clean disaster log: old debug-triggered
    // events must not leak into the restored world's chronicle.
    ww.disasterEventLog = [];
    loadSystems(file.systems ?? {});
    restartStatsHistory();
  } catch (err) {
    // The previous instances, seed, terrain and council, whichever were swapped.
    Object.assign(ww, previous);
    if (!reinit) {
      // Loaded into the running instances: roll each back to its pre-load
      // snapshot. Snapshots come from getState(), so they are valid and will
      // not throw when reapplied.
      settlement.setState(settlementSnapshot);
      climate.setState(climateSnapshot);
      ecology.setState(ecologySnapshot);
    }
    loadSystems(systemsSnapshot);
    putStatsBack();
    throw err;
  }
}
