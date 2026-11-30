import type { Renderer } from './Renderer.js';
import type { SimFeed, SimRenderState } from './sim-feed.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import { TICKS_PER_YEAR, type SimBindings } from '../ui/types.js';
import type { ChronicleEntry } from '../sim/council.js';
import type { EcologyState } from '../sim/ecology.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { SettlementRecord } from '../sim/settlement.js';
import type { DeathCause } from '../sim/needs.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DisasterEvent } from '../worker/index.js';

const WORLD_SEED = 42;
/** Species names matching the ecology's per-species animal populations. */
const ANIMAL_SPECIES: readonly string[] = ['rabbit', 'deer', 'boar', 'wolf'];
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

// One simulation tick (= 1 game minute) per interval. Fast enough that
// villagers move and stocks change each tick, slow enough to observe.
const TICK_INTERVAL_MS = 300;

type WorkerMessage = {
  id?: number;
} & (
  | { type: 'initResult'; ticksPerYear: number; seed: number; state: SimRenderState }
  | { type: 'tickResult'; tickCount: number; state: SimRenderState }
  | { type: 'renderStateResult'; state: SimRenderState }
  | { type: 'villagersResult'; villagers: ReadonlyArray<VillagerRecord> }
  | { type: 'chronicleResult'; chronicle: ReadonlyArray<ChronicleEntry> }
  | { type: 'disasterEventsResult'; events: ReadonlyArray<DisasterEvent> }
  | { type: 'yearlyRecordsResult'; records: SettlementRecord[] }
  | { type: 'ecologyStateResult'; state: EcologyState }
  | { type: 'climateSnapshotResult'; snapshot: ClimateSnapshot }
  | { type: 'getDeathsByCauseResult'; deathsByCause: Record<DeathCause, number> }
  | { type: 'disasterResult'; event: DisasterEvent }
  | { type: 'saveResult'; bytes: Uint8Array }
  | { type: 'loadResult' }
  | { type: 'error'; message: string }
);

/** The worker-backed sim: observer bindings plus a start() that spawns the
 *  worker and drives its tick loop. */
export interface SimClient {
  readonly bindings: SimBindings;
  /** Spawn the sim worker and start posting ticks every TICK_INTERVAL_MS. */
  start(): void;
}

/** Build the worker-backed SimBindings. Worker replies update the caches the
 *  bindings read from and push render state into `feed`; the initial world is
 *  swapped into `renderer` once the worker reports its seed. */
export function createSimClient(renderer: Renderer, feed: SimFeed): SimClient {
  // Caches of the live sim state. The renderer's tick loop drives the worker
  // (posting 'tick' every TICK_INTERVAL_MS); worker replies update these caches
  // asynchronously, and the observer bindings read from them. Mutation requests
  // (tick, triggerDisaster, save, load) are posted to the worker.
  let latest: SimRenderState | null = null;
  let worldCache: World | null = null;
  let villagersCache: ReadonlyArray<VillagerRecord> = [];
  let chronicleCache: ReadonlyArray<ChronicleEntry> = [];
  let disasterCache: ReadonlyArray<DisasterEvent> = [];
  let yearlyCache: SettlementRecord[] = [];
  let ecologyCache: EcologyState | null = null;
  let climateCache: ClimateSnapshot | null = null;
  let deathsByCauseCache: Record<DeathCause, number> = {
    starvation: 0,
    cold: 0,
    thirst: 0,
    health: 0,
    oldAge: 0,
    infant: 0,
    fire: 0,
    disease: 0,
    famine: 0,
    storm: 0,
    flood: 0,
    wolf: 0,
    blight: 0,
    livestock: 0,
    accident: 0,
    other: 0,
  };

  type Pending = { resolve: (value: unknown) => void; reject: (reason: unknown) => void };
  const pending = new Map<number, Pending>();
  let nextMessageId = 0;

  let worker: Worker | null = null;
  let ticking = false;
  let lastTick = 0;

  function request<T>(kind: string, payload?: Record<string, unknown>): Promise<T> {
    const id = ++nextMessageId;
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    pending.set(id, { resolve, reject });
    worker!.postMessage({ kind, id, ...payload });
    return promise as Promise<T>;
  }

  function refreshObserverCaches(): void {
    if (!worker) return;
    for (const kind of [
      'getVillagers',
      'getChronicle',
      'getDisasterEvents',
      'getYearlyRecords',
      'getDeathsByCause',
      'getEcologyState',
      'getClimateSnapshot',
    ]) {
      worker.postMessage({ kind, id: ++nextMessageId });
    }
  }

  /** The world the renderer draws: the worker-provided world once initialised,
   *  otherwise the renderer's own same-seed placeholder world. */
  function getWorld(): World {
    return worldCache ?? renderer.world;
  }

  function requireEcology(): EcologyState {
    if (!ecologyCache) {
      throw new Error('observer: ecology state not available yet; wait for init');
    }
    return ecologyCache;
  }

  function buildingList(): Array<{ id: number; x: number; y: number; typeId: string }> {
    return latest?.buildings.map((b, id) => ({ id, x: b.x, y: b.y, typeId: b.typeId })) ?? [];
  }

  const bindings: SimBindings = {
    init: (seed) => {
      const s = seed ?? WORLD_SEED;
      worldCache = generateWorld(s);
      worker?.postMessage({ kind: 'init', id: ++nextMessageId, seed: s });
      return { ticksPerYear: TICKS_PER_YEAR };
    },
    tick: () => {
      worker?.postMessage({ kind: 'tick', id: ++nextMessageId });
      return latest?.tickCount ?? 0;
    },
    getState: () => ({
      tickCount: latest?.tickCount ?? 0,
      food: latest?.food ?? 0,
      genealogy: villagersCache as unknown[],
    }),
    world: () => worldCache ?? renderer.world,
    villagers: () => villagersCache,
    villager: (id) => villagersCache.find((v) => v.id === id),
    villagerPosition: (id) => {
      const v = latest?.villagers.find((x) => x.id === id);
      return v ? { x: v.x, y: v.y } : null;
    },
    animals: () =>
      requireEcology().animalPop.map((count, id) => ({
        id,
        species: ANIMAL_SPECIES[id] ?? `species-${id}`,
        count,
      })),
    animal: (id) =>
      requireEcology()
        .animalPop.map((count, i) => ({
          id: i,
          species: ANIMAL_SPECIES[i] ?? `species-${i}`,
          count,
        }))
        .find((a) => a.id === id),
    buildings: () => buildingList(),
    building: (id) => buildingList().find((b) => b.id === id),
    buildingAt: (x, y) => buildingList().find((b) => b.x === x && b.y === y),
    treeAt: (x, y) => {
      if (!ecologyCache || !worldCache) {
        throw new Error('observer: ecology/world state not available yet; wait for init');
      }
      if (x < 0 || x >= worldCache.width || y < 0 || y >= worldCache.height) {
        return undefined;
      }
      const stage = ecologyCache.treeStage[y * worldCache.width + x];
      if (stage === TREE_NONE) {
        return undefined;
      }
      return { x, y, stage, stageName: TREE_STAGE_NAMES[stage] ?? `stage-${stage}` };
    },
    tile: (x, y) => getWorld().getTile(x, y),
    ecologyState: () => requireEcology(),
    climateSnapshot: () => {
      if (!climateCache) {
        throw new Error('observer: climate snapshot not available yet; wait for init');
      }
      return climateCache;
    },
    chronicle: () => chronicleCache,
    disasterEvents: () => disasterCache,
    yearlyRecords: () => yearlyCache,
    getDeathsByCause: () => deathsByCauseCache,
    triggerDisaster: (type) => {
      worker?.postMessage({ kind: 'triggerDisaster', id: ++nextMessageId, type });
      // The worker confirms the event asynchronously; until then return the last
      // known event, or a placeholder so the debug menu never crashes.
      return (
        disasterCache[disasterCache.length - 1] ?? {
          type,
          tick: latest?.tickCount ?? 0,
          description: `Triggered ${type} (awaiting worker confirmation)`,
          foodLost: 0,
          populationLost: 0,
        }
      );
    },
    save: async () => {
      if (!worker) return new Uint8Array(0);
      return request<Uint8Array>('save');
    },
    load: async (bytes) => {
      if (!worker) return;
      await request<void>('load', { bytes });
    },
  };

  /** Settle the pending request `id` (save/load/error replies). */
  function settle(id: number | undefined, settleWith: (p: Pending) => void): void {
    if (id === undefined) return;
    const p = pending.get(id);
    if (p) {
      pending.delete(id);
      settleWith(p);
    }
  }

  function onMessage(e: MessageEvent): void {
    const m = e.data as WorkerMessage;
    switch (m.type) {
      case 'initResult': {
        latest = m.state;
        worldCache = generateWorld(m.seed);
        renderer.setWorld(worldCache);
        feed.accept(latest);
        ticking = true;
        lastTick = performance.now();
        refreshObserverCaches();
        break;
      }
      case 'tickResult': {
        latest = m.state;
        feed.accept(latest);
        break;
      }
      case 'renderStateResult':
        latest = m.state;
        break;
      case 'villagersResult':
        villagersCache = m.villagers;
        break;
      case 'chronicleResult':
        chronicleCache = m.chronicle;
        break;
      case 'disasterEventsResult':
        disasterCache = m.events;
        break;
      case 'yearlyRecordsResult':
        yearlyCache = m.records;
        break;
      case 'ecologyStateResult':
        ecologyCache = m.state;
        break;
      case 'climateSnapshotResult':
        climateCache = m.snapshot;
        break;
      case 'getDeathsByCauseResult':
        deathsByCauseCache = m.deathsByCause;
        break;
      case 'disasterResult':
        disasterCache = [...disasterCache, m.event];
        break;
      case 'saveResult':
        settle(m.id, (p) => p.resolve(m.bytes));
        break;
      case 'loadResult':
        settle(m.id, (p) => p.resolve(undefined));
        break;
      case 'error': {
        console.error('sim worker:', m.message);
        settle(m.id, (p) => p.reject(new Error(m.message)));
        break;
      }
      default: {
        console.error('sim worker: unknown reply', m);
      }
    }
  }

  function startWorker(): void {
    let w: Worker;
    try {
      w = new Worker(new URL('../worker/index.js', import.meta.url), { type: 'module' });
    } catch {
      // No Web Worker support in this environment: the renderer keeps drawing
      // its placeholder world and the observer bindings degrade to read-only
      // caches. The renderer itself is unaffected.
      return;
    }
    worker = w;
    worker.onmessage = onMessage;
    worker.onerror = (err) => {
      console.error('sim worker error:', err);
      worker = null;
    };
    worker.postMessage({ kind: 'init', id: ++nextMessageId, seed: WORLD_SEED });
  }

  function loop(now: number): void {
    if (worker && ticking && now - lastTick >= TICK_INTERVAL_MS) {
      worker.postMessage({ kind: 'tick' });
      lastTick = now;
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(loop);
    }
  }

  return {
    bindings,
    start(): void {
      startWorker();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(loop);
      }
    },
  };
}
