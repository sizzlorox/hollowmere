/**
 * Nothing the running town remembers may be missing from a save. This walks
 * every field of the live settlement, climate, ecology and council before the
 * save and after the load, so a field added later and forgotten in the save
 * fails here by name.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  chronicle,
  fastForward,
  getState,
  init,
  jsonSerialize,
  load,
  save,
  state,
  statsHistory,
  tick,
  townEvents,
  yearlyRecords,
} from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';
import { snapshotWorld } from '../src/sim/world-save.js';
import { World } from '../src/sim/ecs.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';

/** Fields a loaded town may hold otherwise, `Class.field`, and why that is safe. */
const DERIVED: Readonly<Record<string, string>> = {
  'Disasters.tiles': 'the fire grid, laid from the standing buildings before every use (fire-map.ts)',
  'Disasters.flammableTiles': 'the same grid',
  'Disasters.buckets': 'the wells in reach of that grid and who is in their lines, laid with it (fire-map.ts)',
  'Water.supply':
    'the wells and the way to water, worked out from the ground and the buildings compared here before every use (systems/well.ts refresh)',
  'Water.drinking': 'refilled every tick',
  'Water.line': 'the bucket line, worked out from the fires, wells and grown-ups compared here before every use',
  'Campfire.seen': 'cache key: the homes the fire was last settled for',
  'Disasters.today': 'set by each day of disasters before it dates an event; a strike brings its own date',
  'World.stores': 'stale slots of destroyed entities; live components are compared by snapshotWorld',
  'World.members': 'insertion order; queries sort by id',
  'World.unordered': 'whether a query must sort',
  'World.maxInserted': 'whether a query must sort',
  'World.version': 'cache key',
  'World.answers': 'cache of query results, each kept with the version it was found at',
  'World.columns': 'the stores above, by the number of the reader that reads them',
  'Animals.c': 'columns with spare room at the end; the animals are compared by getState',
  'Animals.wolfGrid': 'cache of where the wolves stand',
  'Animals.gridStale': 'cache key',
  'Animals.order': "cache: the slot's step order",
  'Animals.minuteStart': "cache: the slot's step order",
  'Animals.minuteOf': "cache: the slot's step order",
  'Animals.cursor': "cache: the slot's step order",
  'Animals.scheduledSlot': 'cache key',
  'Animals.slotBase': 'cache key',
  'Animals.slotSpan': 'cache key',
  'Animals.columnsChanged': 'cache key',
  'LifecycleSystem.agedWorld': 'skips a pass that would change nothing',
  'LifecycleSystem.agedDay': 'skips a pass that would change nothing',
  'LifecycleSystem.agedVersion': 'skips a pass that would change nothing',
  'MovementSystem.ways':
    'the ground as walked on, worked out from the land, the buildings and the roads compared here before every use, and its routes',
  'MovementSystem.occupied': 'refilled every tick',
  'MovementSystem.isCounted': 'cleared before every use',
  'MovementSystem.sites': 'refilled every tick',
  'MovementSystem.walked': 'refilled every tick',
  'Settlement.storeHasFood': 'set at the start of every tick',
  'Settlement.storeHasFirewood': 'set at the start of every tick',
  'Settlement.famine': 'set at the start of every tick',
  'Settlement.hearthsBurn': 'set from the clock before every read',
  'Settlement.mealtime': 'set from the clock before every read',
  'CostGrid.changes': 'cache key: counts the tiles changed since this grid was laid',
  'CostGrid.lowestCost': 'cache of the cheapest tile, a function of the tiles compared here; setTile clears it',
  'Settlement.homeOccupancy': 'set at the start of every tick',
  'Settlement.needsInput': 'scratch record',
  'Settlement.needsDeathsThisTick': 'emptied every tick',
  'Settlement.contextHooks': 'callbacks, made on first use',
  'StorageSystem.lostThisTick': 'reset every tick',
  'HaulSystem.completedThisTick': 'reset every tick',
  'EconomySystem.events': 'a debug log nothing in the game reads',
  'TradeAndMigrationSystem.events': 'a debug log nothing in the game reads',
  'EconomySystem.buildingsVersion': 'cache key',
  'Logging.loggers': 'cache of whose job makes logs, a function of the jobs compared here',
  'Logging.seenJobs': 'cache key',
  'TreeLayer.revision': 'cache key',
  'FishWaters.revision': 'cache key: counts the changes of the stock compared here; a load counts as one',
  'WildGreens.revision': 'cache key: counts the changes of the picked tiles compared here; a load counts as one',
};

/** Every field reachable from `root` as "path = value" lines. */
function fieldsOf(root: object): string[] {
  const lines: string[] = [];
  const onPath = new Set<object>();
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'function' || value === undefined) return; // an undefined field reads as an absent one
    if (typeof value !== 'object' || value === null) return void lines.push(`${path} = ${String(value)}`);
    if (ArrayBuffer.isView(value))
      return void lines.push(
        `${path} = ${Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64')}`,
      );
    // The map's tiles: one line for the lot, or the walk takes minutes.
    if (Array.isArray(value) && value.length > 10_000)
      return void lines.push(`${path} = ${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`);
    if (onPath.has(value)) return;
    onPath.add(value);
    if (value instanceof World) lines.push(`${path} holds ${jsonSerialize(snapshotWorld(value))}`);
    const entries: Array<[unknown, unknown]> =
      value instanceof Map
        ? [...value]
        : value instanceof Set
          ? [...value].map((v, i) => [i, v])
          : Object.entries(value);
    if (entries.length === 0) lines.push(`${path} is empty`);
    for (const [key, field] of entries) {
      if (`${value.constructor?.name}.${String(key)}` in DERIVED) continue;
      walk(field, `${path}.${String(key)}`);
    }
    onPath.delete(value);
  };
  walk(root, 'town');
  return lines;
}

function liveTown(): string[] {
  const { settlement, climate, ecology, council, currentWorld, worldSeed } = ww;
  const animals = ecology!.getState().animals;
  return fieldsOf({
    settlement,
    climate,
    ecology,
    animals,
    council,
    currentWorld,
    worldSeed,
  });
}

/** Lines in one but not the other, short enough to read. */
function difference(a: string[], b: string[]): string[] {
  const inA = new Set(a);
  const inB = new Set(b);
  return [
    ...a.filter((l) => !inB.has(l)).map((l) => `- ${l}`),
    ...b.filter((l) => !inA.has(l)).map((l) => `+ ${l}`),
  ].map((l) => l.slice(0, 200));
}

type Json = Record<string, any>;
const unpack = (bytes: Uint8Array): Json => JSON.parse(gunzipSync(bytes).toString('utf8'));
const pack = (file: Json): Uint8Array => new Uint8Array(gzipSync(JSON.stringify(file)));

describe('save/load: the live town', () => {
  let bytes: Uint8Array;
  let saved: string[];
  const SAVED_AT = 40 * TICKS_PER_DAY + 13 * 60 + 17;

  beforeAll(async () => {
    init(42);
    fastForward(SAVED_AT);
    bytes = await save();
    saved = liveTown();
  }, 120_000);

  it('comes back whole in a fresh world of another seed', async () => {
    init(7);
    await load(bytes);
    expect(difference(saved, liveTown())).toEqual([]);
  }, 120_000);

  it('comes back whole over a town that has moved on', async () => {
    init(42);
    fastForward(5 * TICKS_PER_DAY);
    await load(bytes);
    expect(difference(saved, liveTown())).toEqual([]);
  }, 120_000);

  it('survives a rejected load, of this seed or another, logs and statistics included', async () => {
    const broken = unpack(bytes);
    broken.council.entries[0].tick = 'yesterday'; // read after settlement, climate and ecology are in
    for (const seed of [42, 7]) {
      init(seed);
      fastForward(3 * TICKS_PER_DAY);
      const before = liveTown();
      const logs = [chronicle(), townEvents(), statsHistory().samples];
      await expect(load(pack(broken))).rejects.toThrow(/council/);
      expect(difference(before, liveTown())).toEqual([]);
      expect([chronicle(), townEvents(), statsHistory().samples]).toEqual(logs);
    }
  }, 120_000);

  it('rejects a save whose live part does not hold together, by name', async () => {
    init(42);
    const cases: Array<[RegExp, (live: Json) => void]> = [
      [/villagers\[0\] is not a villager/, (live) => (live.villagers[0] = live.stockpile)],
      [/villagers has/, (live) => live.villagers.pop()],
      [/unknown component "dragon"/, (live) => (live.world.components.dragon = [])],
      [/mind of entity 1\.currentPlan/, (live) => delete live.world.components.mind[0][1].currentPlan],
      [/needs of entity 1\.hunger/, (live) => (live.world.components.needs[0][1].hunger = 'very')],
      [/outside/, (live) => (live.world.nextId = 3)],
      [
        /villager of entity 1\.traits\.bravery must be a number in 0\.\.1/,
        (live) => (live.world.components.villager[0][1].traits.bravery = 7),
      ],
      [/worker is not a living entity/, (live) => (live.jobs.of[0][0] = 999_999)],
      ...['rounds', 'movement'].flatMap((walker) =>
        (
          [
            ['path', [null]],
            ['path', [[1.5, 0]]],
            ['destination', 'ab'],
            ['destination', [1e300, 0]],
            ['pathIndex', -1],
          ] as const
        ).map(([field, bad]): [RegExp, (live: Json) => void] => [
          new RegExp(`${walker} of entity 1\\.${field} `),
          (live) => {
            const walk = { doing: '', part: '', destination: null, path: [], pathIndex: 0, owed: 0 };
            live.world.components[walker] = [[1, { ...walk, [field]: bad }]];
          },
        ]),
      ),
    ];
    for (const [message, spoil] of cases) {
      const file = unpack(bytes);
      spoil(file.state.live);
      await expect(load(pack(file))).rejects.toThrow(message);
    }
    expect(state().tickCount).toBe(0);
  }, 120_000);

  it('rejects, by name, fields that would stop the town or run it out of memory', async () => {
    init(42);
    const building = (live: Json): Json => live.world.components.building[0][1];
    const cases: Array<[RegExp, (state: Json) => void]> = [
      [/villager of entity \d+ has no position/, (s) => (s.live.world.components.position = [])],
      [/position whose y/, (s) => (s.live.world.components.position[0][1].y = 1e300)],
      [/position whose x/, (s) => (s.live.world.components.position[0][1].x = 1.5)],
      [/footprint dx/, (s) => (building(s.live).footprint[0].dx = 1e9)],
      [/footprint dy/, (s) => (building(s.live).footprint[0].dy = 1.5)],
      [/footprint/, (s) => (building(s.live).footprint[0] = null)],
      [/repair/, (s) => (building(s.live).repair = true)],
      [/repair materials/, (s) => (building(s.live).repair = { materials: true, stocked: false })],
      [/consumed/, (s) => (building(s.live).consumed = { $map: [1e9] })],
      [/burning/, (s) => (s.disasters.burning = true)],
      [/burning/, (s) => (s.disasters.burning = [5])],
      [/burnt/, (s) => (s.disasters.burnt = true)],
      [/walk that owes -1 ticks/, (s) => (s.live.world.components.movement[0][1].owed = -1)],
      [/walk that owes 1000000000 ticks/, (s) => (s.live.world.components.movement[0][1].owed = 1e9)],
      [/pasture animals/, (s) => (s.economy.pastures = [{ animals: [true] }])],
    ];
    for (const [message, spoil] of cases) {
      const file = unpack(bytes);
      spoil(file.state);
      const refusal = expect(load(pack(file)), String(message)).rejects;
      await refusal.toThrow(RangeError);
      await expect(load(pack(file))).rejects.toThrow(message);
    }
    expect(state().tickCount).toBe(0);
  }, 120_000);
});

describe('save/load: a save from before the live town was in it', () => {
  it("still loads, with an empty chronicle rather than the running town's", async () => {
    init(42);
    fastForward(3 * TICKS_PER_DAY);
    const old = unpack(await save());
    delete old.state.live;
    delete old.council;
    delete old.systems;
    expect(chronicle().length).toBeGreaterThan(0);
    await load(pack(old));
    expect(state().tickCount).toBe(3 * TICKS_PER_DAY);
    expect(chronicle()).toEqual([]);
    tick();
    expect(ww.settlement!.getPopulation()).toBe(old.state.population);
  }, 120_000);

  it('brings nothing of the running town with it: no disasters, roads or buildings', async () => {
    init(3);
    fastForward(TICKS_PER_DAY);
    const old = unpack(await save());
    delete old.state.live;
    delete old.council;
    delete old.systems;
    // What that save shows in a game that has only just opened.
    const seen = () => ({
      events: townEvents(),
      roads: [...ww.settlement!.getRoadTiles()],
      buildings: ww.settlement!.getBuildings(),
    });
    init(3);
    await load(pack(old));
    const fresh = structuredClone(seen());
    // Same seed, so the load could reuse the running town, years further on.
    fastForward(2 * TICKS_PER_YEAR);
    expect(seen().events.length).toBeGreaterThan(fresh.events.length);
    expect(seen().roads.length).toBeGreaterThan(fresh.roads.length);
    await load(pack(old));
    expect(seen()).toEqual(fresh);
  }, 300_000);

  it("keeps the year's deaths and causes adding up, so the town can be saved and loaded again", async () => {
    init(42);
    fastForward(TICKS_PER_DAY);
    const old = unpack(await save());
    // Two of this year's dead, their causes not saved (as older saves were).
    old.state.deathsThisYear = 2;
    delete old.state.deathsByCause;
    old.state.completedYears = 0;
    await load(pack(old));
    const again = getState();
    expect(again.deathsThisYear).toBe(2);
    expect(again.deathsByCause?.other).toBe(2);
    expect(yearlyRecords()).toEqual([]);
    await expect(load(await save())).resolves.toBeUndefined();
  }, 120_000);
});
