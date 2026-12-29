import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { WorldState } from '../src/sim/settlement.js';
import { Settlement } from '../src/sim/settlement.js';
import { getState, init, jsonSerialize, load, save, SAVE_SCHEMA_VERSION, tick } from '../src/worker/index.js';
import { withFoodPool } from './food-pool.js';

function runWorld(seed: number, ticks: number): void {
  init(seed);
  for (let t = 0; t < ticks; t++) {
    tick();
  }
}

/** A valid gzipped save payload built from a live world state. */
function validSaveBytes(): Uint8Array {
  runWorld(3, 60);
  const state = getState();
  return new Uint8Array(
    gzipSync(
      Buffer.from(
        jsonSerialize({
          version: SAVE_SCHEMA_VERSION,
          state,
          climate: {
            dayOfYear: 0,
            year: 0,
            temperature: 6,
            dayLengthFraction: 0.5,
            daylightTicks: 720,
            precipitation: 0,
            snowCover: 0,
            growingDegreeDays: 0,
            lastFrost: null,
            firstFrost: null,
            rng: [1, 0, 0, 0],
          },
          ecology: state.ecology,
          worldSeed: 3,
        }),
        'utf8',
      ),
    ),
  );
}

/** Build an invalid gzipped payload from a valid state without touching the live settlement. */
function invalidSave(mutate: (state: WorldState) => void): Uint8Array {
  const s = new Settlement(3);
  for (let t = 0; t < 60; t++) {
    s.tick();
  }
  const base = s.getState();
  mutate(base);
  return new Uint8Array(
    gzipSync(
      Buffer.from(
        jsonSerialize({
          version: SAVE_SCHEMA_VERSION,
          state: base,
          climate: {
            dayOfYear: 0,
            year: 0,
            temperature: 6,
            dayLengthFraction: 0.5,
            daylightTicks: 720,
            precipitation: 0,
            snowCover: 0,
            growingDegreeDays: 0,
            lastFrost: null,
            firstFrost: null,
            rng: [1, 0, 0, 0],
          },
          ecology: {
            dayOfYear: 0,
            year: 0,
            treeStage: [],
            animalPop: [0, 0, 0, 0],
            fishStock: [],
            waterTileIndices: [],
            rng: [1, 0, 0, 0],
            records: [],
          },
          worldSeed: 3,
        }),
        'utf8',
      ),
    ),
  );
}

/** Decompress a gzipped save payload and parse its JSON. */
async function gunzipSave(bytes: Uint8Array): Promise<unknown> {
  const stream = new Response(bytes).body as ReadableStream<Uint8Array>;
  const raw = stream.pipeThrough(new DecompressionStream('gzip'));
  const bytesOut = new Uint8Array(await new Response(raw as unknown as BodyInit).arrayBuffer());
  return JSON.parse(new TextDecoder().decode(bytesOut));
}

/** Recompress a save object to a gzipped payload. */
async function gzipSave(json: unknown): Promise<Uint8Array> {
  const stream = new Response(JSON.stringify(json)).body as ReadableStream<Uint8Array>;
  const compressed = stream.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(compressed as unknown as BodyInit).arrayBuffer());
}

const badScalars: unknown[] = ['x', null, undefined, NaN, Infinity, -1, 1.5, [], {}, true];

describe('save/load: rejects invalid restored state (edge cases & invalid input)', () => {
  it('round-trips a valid save through load() without throwing', async () => {
    await expect(load(validSaveBytes())).resolves.not.toThrow();
  });

  it('setState rejects invalid birthsThisYear', () => {
    const s = new Settlement(3);
    const base = s.getState();
    for (const value of badScalars) {
      expect(() => s.setState({ ...base, birthsThisYear: value as number })).toThrow(RangeError);
    }
  });

  it('setState rejects invalid deathsThisYear', () => {
    const s = new Settlement(3);
    const base = s.getState();
    for (const value of badScalars) {
      expect(() => s.setState({ ...base, deathsThisYear: value as number })).toThrow(RangeError);
    }
  });

  it('setState rejects invalid completedYears', () => {
    const s = new Settlement(3);
    const base = s.getState();
    for (const value of badScalars) {
      expect(() => s.setState({ ...base, completedYears: value as number })).toThrow(RangeError);
    }
  });

  it('setState rejects invalid lastHarvestYear (allows -1, rejects < -1)', () => {
    const s = new Settlement(3);
    const base = s.getState();
    expect(() => s.setState({ ...base, lastHarvestYear: -1 })).not.toThrow();
    for (const value of badScalars.filter((v) => v !== -1)) {
      expect(() => s.setState({ ...base, lastHarvestYear: value as number })).toThrow(RangeError);
    }
  });

  it('setState rejects invalid record contents', () => {
    const s = new Settlement(3);
    const base = s.getState();
    const badRecords: unknown[] = [
      null,
      'x',
      5,
      true,
      [5],
      [{ year: 'x' }],
      [{ year: -1 }],
      [{ population: null }],
      [{ population: -1 }],
      [{ births: 'b' }],
    ];
    for (const records of badRecords) {
      // Every malformed record set is rejected (array errors throw TypeError,
      // content errors throw RangeError); the assertion is that all are rejected.
      expect(() => s.setState({ ...base, records: records as WorldState['records'] })).toThrow();
    }
  });

  it('load rejects a save whose state has invalid scalar fields', async () => {
    for (const field of ['birthsThisYear', 'deathsThisYear', 'completedYears'] as const) {
      await expect(load(invalidSave((state) => (state[field] = 'x' as unknown as number)))).rejects.toThrow(RangeError);
      await expect(load(invalidSave((state) => (state[field] = -1 as unknown as number)))).rejects.toThrow(RangeError);
      await expect(load(invalidSave((state) => (state[field] = NaN as unknown as number)))).rejects.toThrow(RangeError);
    }
    await expect(load(invalidSave((state) => (state.lastHarvestYear = -2 as unknown as number)))).rejects.toThrow(
      RangeError,
    );
  });

  it('load refuses by name a year so far off that working out its weather would freeze the game', async () => {
    init(3);
    for (const field of ['lastHarvestYear', 'tickCount'] as const) {
      for (const value of [1e12, 1e308]) {
        await expect(load(invalidSave((state) => (state[field] = value)))).rejects.toThrow(field);
      }
    }
  }, 60_000);

  it('load rejects a save whose state has invalid records', async () => {
    await expect(
      load(invalidSave((state) => (state.records = [{ year: 'x' }] as unknown as WorldState['records']))),
    ).rejects.toThrow(RangeError);
    await expect(
      load(invalidSave((state) => (state.records = [{ population: -1 }] as WorldState['records']))),
    ).rejects.toThrow(RangeError);
  });

  it('load keeps the world unchanged when a rejected save is applied', async () => {
    runWorld(42, 200);
    const before = JSON.stringify(getState());
    await expect(load(invalidSave((state) => (state.completedYears = 'x' as unknown as number)))).rejects.toThrow(
      RangeError,
    );
    expect(JSON.stringify(getState())).toBe(before);
  });

  it('save then load preserves the state hash across seeds', async () => {
    for (const seed of [1, 7, 42, 100]) {
      init(seed);
      for (let t = 0; t < 200; t++) {
        tick();
      }
      const before = JSON.stringify(getState());
      const first = await save();
      await load(first);
      expect(JSON.stringify(getState())).toBe(before);
      const second = await save();
      await load(second);
      expect(JSON.stringify(getState())).toBe(before);
    }
  });
  it('setState rejects invalid food', () => {
    const s = new Settlement(3);
    const base = s.getState();
    // Finite fractional food is valid (consumption is fractional); only
    // non-finite, negative, or non-numeric food is rejected.
    const badFood = badScalars.filter((v) => v !== 1.5);
    for (const value of badFood) {
      expect(() => s.setState(withFoodPool(base, value as number))).toThrow(RangeError);
    }
    expect(() => s.setState(withFoodPool(base, 1.5))).not.toThrow();
  });

  it('load rejects a save with negative food', async () => {
    await expect(load(invalidSave((state) => Object.assign(state, withFoodPool(state, -5))))).rejects.toThrow(
      RangeError,
    );
  });

  it('load keeps the world unchanged when a rejected save has invalid rng state', async () => {
    runWorld(42, 200);
    const before = JSON.stringify(getState());
    const state = withFoodPool(JSON.parse(before) as WorldState, 999);
    state.population = 999;
    state.rng = [0, 0, 0, 0];
    const payload = new Uint8Array(
      gzipSync(
        Buffer.from(
          JSON.stringify({
            version: SAVE_SCHEMA_VERSION,
            state,
            climate: {
              dayOfYear: 0,
              year: 0,
              temperature: 6,
              dayLengthFraction: 0.5,
              daylightTicks: 720,
              precipitation: 0,
              snowCover: 0,
              growingDegreeDays: 0,
              lastFrost: null,
              firstFrost: null,
              rng: [1, 0, 0, 0],
            },
            ecology: {
              dayOfYear: 0,
              year: 0,
              treeStage: [],
              animalPop: [0, 0, 0, 0],
              fishStock: [],
              waterTileIndices: [],
              rng: [1, 0, 0, 0],
              records: [],
            },
            worldSeed: 42,
          }),
          'utf8',
        ),
      ),
    );
    await expect(load(payload)).rejects.toThrow(RangeError);
    expect(JSON.stringify(getState())).toBe(before);
  });
  it('load keeps the world unchanged when ecology restoration is rejected', async () => {
    init(42);
    for (let t = 0; t < 300; t++) {
      tick();
    }
    const before = JSON.stringify(getState());

    const file = (await gunzipSave(await save())) as {
      version: number;
      state: { population: number };
      climate: unknown;
      ecology: { treeStage: unknown[] };
      worldSeed: number;
    };
    // Valid-but-different settlement state combined with invalid ecology
    // (treeStage one short -> rejected by Ecology.setState).
    file.state.population = 999;
    file.ecology.treeStage = file.ecology.treeStage.slice(0, file.ecology.treeStage.length - 1);

    await expect(load(await gzipSave(file))).rejects.toThrow(RangeError);
    // A rejected load must leave the world completely unchanged.
    expect(JSON.stringify(getState())).toBe(before);
  });
  it('load rejects a save whose genealogy references missing villagers', async () => {
    runWorld(3, 60);
    const before = JSON.stringify(getState());
    const file = (await gunzipSave(await save())) as { state: unknown };
    const state = file.state as WorldState;
    const genealogy = [...(state.genealogy as unknown[])] as Record<string, unknown>[];
    genealogy[0].spouse = 999999; // dangling reference: recordBirth() would throw mid-tick
    const payload = await gzipSave({ ...file, state: { ...state, genealogy } });
    await expect(load(payload)).rejects.toThrow(RangeError);
    // A rejected load leaves the world unchanged.
    expect(JSON.stringify(getState())).toBe(before);
  });

  it('load rejects a save whose genealogy living count differs from population', async () => {
    runWorld(3, 60);
    const before = JSON.stringify(getState());
    const file = (await gunzipSave(await save())) as { state: unknown };
    const state = file.state as WorldState;
    const payload = await gzipSave({
      ...file,
      state: { ...state, population: (state.population as number) + 999 },
    });
    await expect(load(payload)).rejects.toThrow(RangeError);
    expect(JSON.stringify(getState())).toBe(before);
  });
  it('setState rejects invalid disasters state without mutating the economy (atomic restore)', () => {
    const s = new Settlement(3);
    for (let t = 0; t < 200; t++) {
      s.tick();
    }
    const base = s.getState();
    // A valid-but-different economy state paired with invalid disasters state:
    // the economy mutation must not survive a rejected restore.
    const mutatedEconomy = { ...base.economy, forestLogsKg: base.economy.forestLogsKg + 100 };
    const badDisasters = { ...base.disasters, burning: [[1e9, 1] as [number, number]] }; // off the fire grid
    expect(() => s.setState({ ...base, economy: mutatedEconomy, disasters: badDisasters })).toThrow(RangeError);
    // Atomic: the economy must be untouched by a rejected restore.
    expect(s.getState().economy.forestLogsKg).toBe(base.economy.forestLogsKg);
    expect(s.getState().economy).toEqual(base.economy);
  });
});
