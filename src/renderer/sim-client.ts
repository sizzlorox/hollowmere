import type { Renderer } from './Renderer.js';
import { TREE_STAGE_NAMES, type SimFeed, type SimRenderState } from './sim-feed.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import { openingTick } from '../sim/clock.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import {
  TICKS_PER_YEAR,
  type AnimalRecord,
  type OverlayGrid,
  type OverlayId,
  type SimBindings,
  type Speed,
  type StatsHistory,
} from '../ui/types.js';
import type { ChronicleEntry } from '../sim/council.js';
import type { EcologyState } from '../sim/ecology.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { SettlementRecord } from '../sim/settlement.js';
import type { DeathCause } from '../sim/needs.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { BuildingAgentDetail, DisasterEvent, TownEvent, VillagerAgentDetail } from '../worker/index.js';
import { StreamDecoder, type StreamPacket } from '../worker/render-state.js';
import { STREAM_ACK } from '../worker/stream-flow.js';

const WORLD_SEED = 42;

/** A world opens on day 1 in the morning light with its settlers at work
 *  (src/sim/clock.ts); its first night is simulated headlessly. */
const OPENING_TICK = openingTick(TICKS_PER_DAY);

/** Speed the first world runs at once it is ready. The worker's own clock
 *  paces ticks (worker/pacing.ts); the client only sets the speed and draws
 *  the stream the worker posts. */
const START_SPEED: Speed = 1;

type WorkerMessage = {
  id?: number;
} & (
  | { type: 'initResult'; ticksPerYear: number; seed: number; state: StreamPacket }
  | { type: 'tickResult'; tickCount: number; state: StreamPacket }
  | { type: 'fastForwardResult'; tickCount: number; state: StreamPacket }
  | { type: 'renderStateResult'; state: SimRenderState }
  | { type: 'villagersResult'; villagers: ReadonlyArray<VillagerRecord> }
  | { type: 'villagerAgentResult'; target: number; agent: VillagerAgentDetail | null }
  | { type: 'buildingDetailResult'; target: number; building: BuildingAgentDetail | null }
  | { type: 'townEventsResult'; events: ReadonlyArray<TownEvent> }
  | { type: 'chronicleResult'; chronicle: ReadonlyArray<ChronicleEntry> }
  | { type: 'disasterEventsResult'; events: ReadonlyArray<DisasterEvent> }
  | { type: 'yearlyRecordsResult'; records: SettlementRecord[] }
  | { type: 'ecologyStateResult'; state: EcologyState }
  | { type: 'climateSnapshotResult'; snapshot: ClimateSnapshot }
  | { type: 'getDeathsByCauseResult'; deathsByCause: Record<DeathCause, number> }
  | { type: 'statsHistoryResult'; history: StatsHistory }
  | { type: 'overlayGridResult'; target: OverlayId; grid: OverlayGrid }
  | { type: 'disasterResult'; event: DisasterEvent }
  | { type: 'saveResult'; bytes: Uint8Array }
  | { type: 'loadResult'; seed: number; tickCount: number; state: StreamPacket }
  | { type: 'speedResult'; speed: Speed }
  | { type: 'pausedResult'; tickCount: number }
  | { type: 'error'; message: string }
);

/** The worker-backed sim: observer bindings plus a start() that spawns the
 *  worker. The worker paces its own ticks at the speed set through
 *  bindings.setSpeed and streams render state back. */
export interface SimClient {
  readonly bindings: SimBindings;
  /** Spawn the sim worker and initialise the first world. */
  start(): void;
  /** Re-request the observer caches (villagers, chronicle, records, events…)
   *  and the detail of the villager and the building the inspector last read.
   *  Resolves once every one has been answered: they then hold the town as it
   *  was at this call or later, and so does the render state. */
  refresh(): Promise<void>;
  /** Pause the clock on `tick`, however fast it runs there (worker/pacing.ts).
   *  A speed set before this resolves is the speed to run there at. Resolves,
   *  once paused, with the tick the town is really at; rejects for a tick gone
   *  by. */
  pauseAt(tick: number): Promise<number>;
}

/** On-demand inspector detail is re-requested at most this often per entity. */
const DETAIL_REFRESH_MS = 500;
/** Debug overlay grids (65k tiles each) are re-requested at most this often. */
const OVERLAY_REFRESH_MS = 2000;

/** How the first world starts (from the page URL params, see url-params.ts). */
export interface SimClientOptions {
  /** World seed; default 42. */
  readonly seed?: number;
  /** Fast-forward the new world headlessly to this tick before live ticking
   *  starts (every tick simulated). null/undefined: open in the morning of
   *  day 1 (OPENING_TICK), as every new world does. */
  readonly fastForwardToTick?: number | null;
  /** Called once the first world is ready to watch (after any fast-forward)
   *  with the tick it starts at. */
  readonly onReady?: (tickCount: number) => void;
  /** Called when the first world cannot start: no worker, or it failed before
   *  the world was ready. */
  readonly onStartFailed?: () => void;
  /** Called when observer data arrives from the worker (villagers, chronicle,
   *  town events, on-demand villager/building detail), so panels can redraw. */
  readonly onObserverData?: () => void;
  /** Called when the worker's clock runs at another speed than the one last
   *  asked for: it paused at a tick (pauseAt). */
  readonly onSpeed?: (speed: Speed) => void;
  /** Speed once the first world is ready; default 1×. */
  readonly startSpeed?: Speed;
  /** Founding settlers of the first world (the ?bench= world); default: the
   *  tuned founders. */
  readonly settlers?: number | null;
}

/** Build the worker-backed SimBindings. Worker replies update the caches the
 *  bindings read from and push render state into `feed`; the initial world is
 *  swapped into `renderer` once the worker reports its seed. */
export function createSimClient(renderer: Renderer, feed: SimFeed, options: SimClientOptions = {}): SimClient {
  const startSeed = options.seed ?? WORLD_SEED;
  let pendingFastForward: number | null = options.fastForwardToTick ?? OPENING_TICK;
  let onReady = options.onReady;
  /** The world is live: run the worker clock at the requested speed and tell
   *  the starter once. */
  function becomeReady(): void {
    live = true;
    sendSpeed();
    void refreshObserverCaches();
    const ready = onReady;
    onReady = undefined;
    ready?.(latest?.tickCount ?? 0);
  }
  // Caches of the live sim state. The worker's clock advances the sim and
  // posts the render stream; worker replies update these caches
  // asynchronously, and the observer bindings read from them. Mutation requests
  // (setSpeed, tick, triggerDisaster, save, load) are posted to the worker.
  let latest: SimRenderState | null = null;
  /** Rebuilds full states from the worker's render-stream packets (diffs). */
  const stream = new StreamDecoder();
  let worldCache: World | null = null;
  let villagersCache: ReadonlyArray<VillagerRecord> = [];
  let chronicleCache: ReadonlyArray<ChronicleEntry> = [];
  let disasterCache: ReadonlyArray<DisasterEvent> = [];
  let yearlyCache: SettlementRecord[] = [];
  let ecologyCache: EcologyState | null = null;
  let climateCache: ClimateSnapshot | null = null;
  let townEventsCache: ReadonlyArray<TownEvent> = [];
  const agentCache = new Map<number, VillagerAgentDetail | null>();
  const buildingDetailCache = new Map<number, BuildingAgentDetail | null>();
  let statsCache: StatsHistory | null = null;
  const overlayCache = new Map<OverlayId, OverlayGrid>();
  /** `${kind}:${id}` -> when that detail was last requested. */
  const detailRequestedAt = new Map<string, number>();
  /** The entity last read of each kind: what the inspector shows. A refresh asks for it anew. */
  const inspected = new Map<'getVillagerAgent' | 'getBuildingDetail', number>();
  /** Ask the worker for one entity's detail unless asked very recently. */
  function requestDetail(
    kind: 'getVillagerAgent' | 'getBuildingDetail' | 'getOverlayGrid',
    target: number | OverlayId,
    minIntervalMs = DETAIL_REFRESH_MS,
  ): void {
    if (!worker) return;
    const key = `${kind}:${target}`;
    const now = performance.now();
    if (now - (detailRequestedAt.get(key) ?? -Infinity) < minIntervalMs) return;
    detailRequestedAt.set(key, now);
    worker.postMessage({ kind, id: ++nextMessageId, target });
  }
  function inspect(kind: 'getVillagerAgent' | 'getBuildingDetail', target: number): void {
    inspected.set(kind, target);
    requestDetail(kind, target);
  }
  /** Forget the details of the world that was. */
  function clearDetails(): void {
    agentCache.clear();
    buildingDetailCache.clear();
    overlayCache.clear();
    inspected.clear();
  }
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
  /** The world is live (after init and any fast-forward): speed changes are
   *  forwarded to the worker clock. Until then the worker stays paused. */
  let live = false;
  /** Requested speed; sent to the worker whenever a world becomes ready. */
  let speed: Speed = options.startSpeed ?? START_SPEED;
  /** Seed of the world the worker is running. */
  let currentSeed = startSeed;

  function request<T>(kind: string, payload?: Record<string, unknown>): Promise<T> {
    if (!worker) return Promise.reject(new Error(`${kind}: the sim worker is not running`));
    const id = ++nextMessageId;
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    pending.set(id, { resolve, reject });
    worker.postMessage({ kind, id, ...payload });
    return promise as Promise<T>;
  }

  /** Id of the pauseAt request not answered yet, if any. */
  let stopRequest: number | undefined;
  async function pauseAt(tick: number): Promise<number> {
    if (!live) throw new Error('pauseAt: the town is not up yet');
    const paused = request<number>('pauseAt', { toTick: tick });
    const id = nextMessageId;
    stopRequest = id;
    try {
      return await paused;
    } finally {
      if (stopRequest === id) stopRequest = undefined;
    }
  }

  async function refreshObserverCaches(): Promise<void> {
    if (!worker) return;
    const kinds = [
      'getVillagers',
      'getChronicle',
      'getDisasterEvents',
      'getYearlyRecords',
      'getDeathsByCause',
      'getEcologyState',
      'getClimateSnapshot',
      'getTownEvents',
      'getStatsHistory',
    ];
    const details = [...inspected].map(([kind, target]) => {
      detailRequestedAt.set(`${kind}:${target}`, performance.now());
      return request<void>(kind, { target });
    });
    await Promise.allSettled([...kinds.map((kind) => request<void>(kind)), ...details]);
  }

  /** Id of the latest setSpeed request: its reply is the last word on the speed. */
  let speedRequest = 0;
  function sendSpeed(): void {
    speedRequest = ++nextMessageId;
    worker?.postMessage({ kind: 'setSpeed', id: speedRequest, speed, toStop: stopRequest });
  }

  /** The worker's clock says it runs at `running`. */
  function clockRuns(running: Speed): void {
    if (running === speed) return;
    speed = running;
    options.onSpeed?.(running);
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

  /** Every individual animal from the latest render state (one record per
   *  animal, id = ecology animal id). */
  function animalList(): AnimalRecord[] {
    return (
      latest?.animals.map((a) => ({ id: a.id, species: a.species, count: 1, x: a.x, y: a.y, state: a.state })) ?? []
    );
  }

  function buildingList(): Array<{ id: number; x: number; y: number; typeId: string }> {
    return latest?.buildings.map((b, id) => ({ id, x: b.x, y: b.y, typeId: b.typeId })) ?? [];
  }

  const bindings: SimBindings = {
    init: (seed) => {
      const s = seed ?? WORLD_SEED;
      worldCache = generateWorld(s);
      // A new world opens in the morning too, not in the dark at midnight.
      pendingFastForward = OPENING_TICK;
      worker?.postMessage({ kind: 'init', id: ++nextMessageId, seed: s });
      return { ticksPerYear: TICKS_PER_YEAR };
    },
    tick: () => {
      worker?.postMessage({ kind: 'tick', id: ++nextMessageId });
      return latest?.tickCount ?? 0;
    },
    setSpeed: (s) => {
      speed = s;
      if (live) sendSpeed();
    },
    seed: () => currentSeed,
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
    animals: () => animalList(),
    animal: (id) => animalList().find((a) => a.id === id),
    buildings: () => buildingList(),
    building: (id) => buildingList().find((b) => b.id === id),
    buildingAt: (x, y) => buildingList().find((b) => b.x === x && b.y === y),
    treeAt: (x, y) => {
      // The streamed tree layer (full list on init, per-day diffs) is the
      // renderer's copy of the ecology's trees.
      const stage = feed.trees.stageAt(x, y);
      if (stage === undefined) {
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
          x: null,
          y: null,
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
    villagerAgent: (id) => {
      inspect('getVillagerAgent', id);
      return agentCache.get(id);
    },
    buildingDetail: (id) => {
      inspect('getBuildingDetail', id);
      return buildingDetailCache.get(id);
    },
    townEvents: () => townEventsCache,
    statsHistory: () => statsCache,
    overlayGrid: (id) => {
      requestDetail('getOverlayGrid', id, OVERLAY_REFRESH_MS);
      return overlayCache.get(id);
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
        latest = stream.decode(m.state);
        clearDetails();
        statsCache = null;
        currentSeed = m.seed;
        worldCache = generateWorld(m.seed);
        renderer.setWorld(worldCache);
        feed.accept(latest);
        if (pendingFastForward !== null && pendingFastForward > 0) {
          // Hold live ticking until the worker has simulated up to the date.
          worker?.postMessage({ kind: 'fastForward', id: ++nextMessageId, toTick: pendingFastForward });
          pendingFastForward = null;
          break;
        }
        pendingFastForward = null;
        becomeReady();
        break;
      }
      case 'fastForwardResult': {
        latest = stream.decode(m.state);
        feed.accept(latest);
        becomeReady();
        break;
      }
      case 'tickResult': {
        latest = stream.decode(m.state);
        feed.accept(latest);
        // Read: the worker may send the next packet (worker/stream-flow.ts).
        // Clock packets carry no id; a reply to a 'tick' request does.
        if (m.id === undefined) worker?.postMessage({ kind: STREAM_ACK });
        break;
      }
      case 'renderStateResult':
        latest = m.state;
        feed.accept(latest);
        break;
      case 'villagersResult':
        villagersCache = m.villagers;
        options.onObserverData?.();
        break;
      case 'villagerAgentResult':
        agentCache.set(m.target, m.agent);
        options.onObserverData?.();
        break;
      case 'buildingDetailResult':
        buildingDetailCache.set(m.target, m.building);
        options.onObserverData?.();
        break;
      case 'townEventsResult':
        townEventsCache = m.events;
        options.onObserverData?.();
        break;
      case 'chronicleResult':
        chronicleCache = m.chronicle;
        options.onObserverData?.();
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
      case 'statsHistoryResult':
        statsCache = m.history;
        options.onObserverData?.();
        break;
      case 'overlayGridResult':
        overlayCache.set(m.target, m.grid);
        break;
      case 'disasterResult':
        disasterCache = [...disasterCache, m.event];
        break;
      case 'saveResult':
        settle(m.id, (p) => p.resolve(m.bytes));
        break;
      case 'loadResult': {
        // The loaded world replaces the running one: its seed may differ, so
        // regenerate the terrain and take its full render state.
        latest = stream.decode(m.state);
        clearDetails();
        statsCache = null;
        currentSeed = m.seed;
        worldCache = generateWorld(m.seed);
        renderer.setWorld(worldCache);
        feed.accept(latest);
        void refreshObserverCaches();
        break;
      }
      case 'speedResult':
        if (m.id === speedRequest) clockRuns(m.speed);
        break;
      case 'pausedResult':
        clockRuns(0);
        settle(m.id, (p) => p.resolve(m.tickCount));
        break;
      case 'error': {
        console.error('sim worker:', m.message);
        settle(m.id, (p) => p.reject(new Error(m.message)));
        if (!live) options.onStartFailed?.();
        break;
      }
      default: {
        console.error('sim worker: unknown reply', m);
      }
    }
    // Whoever waited for this reply finds its data in place.
    settle(m.id, (p) => p.resolve(undefined));
  }

  function startWorker(): void {
    let w: Worker;
    try {
      w = new Worker(new URL('../worker/index.js', import.meta.url), { type: 'module' });
    } catch {
      // No Web Worker support in this environment: there is no town to show,
      // and the observer bindings degrade to read-only caches.
      options.onStartFailed?.();
      return;
    }
    worker = w;
    worker.onmessage = onMessage;
    worker.onerror = (err) => {
      console.error('sim worker error:', err);
      worker = null;
      for (const id of [...pending.keys()]) settle(id, (p) => p.reject(new Error('the sim worker stopped')));
      if (!live) options.onStartFailed?.();
    };
    // A bench world (?bench=) founds the first world with that many settlers.
    const settlers = options.settlers ?? undefined;
    worker.postMessage({ kind: 'init', id: ++nextMessageId, seed: startSeed, ...(settlers === undefined ? {} : { settlers }) });
  }

  return {
    bindings,
    refresh: refreshObserverCaches,
    pauseAt,
    start(): void {
      startWorker();
    },
  };
}
