import { Renderer, type RendererContext, type RendererSystem } from './Renderer.js';
import { SEASONS, type DrawCommand, type PlaceEntity } from './frame.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import { ObserverUI } from '../ui/observer.js';
import '../ui/statistics.js';
import { TICKS_PER_YEAR, type SimBindings } from '../ui/types.js';
import type { ChronicleEntry } from '../sim/council.js';
import type { EcologyState } from '../sim/ecology.js';
import type { ClimateSnapshot } from '../sim/climate.js';
import type { SettlementRecord } from '../sim/settlement.js';
import type { DeathCause } from '../sim/needs.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import type { DisasterEvent } from '../worker/index.js';
import { registry } from './registry.js';

const app = document.getElementById('app');
if (!app) {
  throw new Error('renderer: #app container not found in index.html');
}

const WORLD_SEED = 42;
// One simulation tick (= 1 game minute) per interval. Fast enough that
// villagers move and stocks change each tick, slow enough to observe.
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
/** Building entity ids start at this offset so they cannot collide with
 *  villager genealogy ids. SimBindings.building() indexes buildings by array
 *  position (0, 1, 2…), so ClickToInspectSystem must subtract this offset from
 *  a building entity's rendered id to recover the index the bindings expect. */
const BUILDING_ENTITY_ID_OFFSET = 100000;
/** Animal entity ids start at this offset so they cannot collide with
 *  villager genealogy ids (which begin at 0) in the draw-command sprite key
 *  `${LAYER_ENTITY}:${tx}:${ty}:${id}`. Herds sit at convention tiles
 *  `(speciesIndex, 0)`, so an un-offset id would share a key with a villager
 *  of the same genealogy id standing on that tile and the renderer would pool
 *  both onto one sprite. Mirrors `BUILDING_ENTITY_ID_OFFSET`. */
const ANIMAL_ENTITY_ID_OFFSET = 200000;
const TREE_NONE = -1;

// One simulation tick (= 1 game minute) per interval.
const TICK_INTERVAL_MS = 300;


export type SimRenderState = {
  tickCount: number;
  season: number;
  year: number;
  month: number;
  dayOfMonth: number;
  timeOfDay: number;
  population: number;
  food: number;
  villagers: Array<{
    id: number;
    name: string;
    sex: string;
    ageYears: number;
    dead: boolean;
    x: number;
    y: number;
    action: string;
    direction: number;
  }>;
  buildings: Array<{ x: number; y: number; typeId: string; stage: string }>;
  /** Species-level animal herds from the ecology (aggregate counts). */
  animals: ReadonlyArray<{ id: number; species: string; count: number }>;
};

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

// ------ existing behaviour moved onto the registry ------

/** Feeds the renderer from the sim worker: swaps the drawn entities each tick.
 *  The renderer keeps its own (same-seed) world for the tiles; this feed only
 *  supplies the moving villagers and buildings. */
class SimFeed implements RendererSystem {
  readonly name = 'sim-feed';
  private state: SimRenderState | null = null;

  accept(s: SimRenderState): void {
    this.state = s;
  }

  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    if (!this.state) return;
    const season = SEASONS[this.state.season % SEASONS.length];
    ctx.entities = buildEntities(this.state, season);
  }

  onOverlay(_ctx: RendererContext, _commands: DrawCommand[]): string[] {
    if (!this.state) return [];
    return [
      `sim tick ${this.state.tickCount}  day ${this.state.dayOfMonth}/${this.state.month}  season ${SEASONS[this.state.season]}`,
      `population ${this.state.population}  food ${Math.round(this.state.food)}`,
    ];
  }
}

const feed = new SimFeed();
// The existing feed behaviour is a registration into the index.html registry.
// The bootstrap registers every system in the registry, so future pieces
// (click-to-inspect, overlays, …) plug in without editing index.html.
registry.registerSystem(feed);


/** Click-to-inspect: a click on a villager selects it in the Observer UI
 *  inspector. The hit test uses the worker-provided villager positions
 *  (ctx.entities). Claims the click so the camera does not also select /
 *  follow the clicked tile. */
export class ClickToInspectSystem implements RendererSystem {
  readonly name = 'click-to-inspect';
  private readonly ui: ObserverUI;
  private downX = 0;
  private downY = 0;

  constructor(ui: ObserverUI) {
    this.ui = ui;
  }

  onInput(ctx: RendererContext, evt: PointerEvent): boolean {
    if (evt.type === 'pointerdown') {
      this.downX = evt.clientX;
      this.downY = evt.clientY;
      return false; // let the input system own drag tracking
    }
    if (evt.type !== 'pointerup') return false;
    const dx = evt.clientX - this.downX;
    const dy = evt.clientY - this.downY;
    if (dx * dx + dy * dy > 16) return false; // a drag, not a click

    const canvas = ctx.app.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const { tx, ty } = ctx.camera.toWorld(
      evt.clientX - rect.left,
      evt.clientY - rect.top,
    );
    const villagerHit = ctx.entities.find(
      (e) => e.kind === 'villager' && e.tx === tx && e.ty === ty,
    );
    if (villagerHit) {
      this.ui.selectVillager(villagerHit.id);
      return true; // claim: inspect the villager, do not select the tile
    }
    const buildingHit = ctx.entities.find(
      (e) => e.kind === 'building' && e.tx === tx && e.ty === ty,
    );
    if (buildingHit) {
      this.ui.selectBuilding(buildingHit.id - BUILDING_ENTITY_ID_OFFSET);
      return true; // claim: inspect the building, do not select the tile
    }
    const animalHit = ctx.entities.find(
      (e) => e.kind === 'animal' && e.tx === tx && e.ty === ty,
    );
    if (animalHit) {
      this.ui.selectAnimal(animalHit.id - ANIMAL_ENTITY_ID_OFFSET);
      return true; // claim: inspect the animal, do not select the tile
    }
    return false; // let the input system select / follow the tile
  }
}

/** Click-to-inspect for trees: a click on a tree tile selects the tree.
 *  Trees are not entities, so the hit test reads forest density from the
 *  world tile. Kept separate from ClickToInspectSystem because it needs the
 *  world, not ctx.entities. */
class ClickToInspectTreeSystem implements RendererSystem {
  readonly name = 'click-to-inspect-tree';
  private readonly ui: ObserverUI;
  private downX = 0;
  private downY = 0;

  constructor(ui: ObserverUI) {
    this.ui = ui;
  }

  onInput(ctx: RendererContext, evt: PointerEvent): boolean {
    if (evt.type === 'pointerdown') {
      this.downX = evt.clientX;
      this.downY = evt.clientY;
      return false;
    }
    if (evt.type !== 'pointerup') return false;
    const dx = evt.clientX - this.downX;
    const dy = evt.clientY - this.downY;
    if (dx * dx + dy * dy > 16) return false;
    const canvas = ctx.app.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const { tx, ty } = ctx.camera.toWorld(
      evt.clientX - rect.left,
      evt.clientY - rect.top,
    );
    const tile = ctx.world.getTile(tx, ty);
    if (tile && tile.forestDensity > 0.3) {
      this.ui.selectTree(tx, ty);
      return true;
    }
    return false;
  }
}


export function buildEntities(state: SimRenderState, season: string): PlaceEntity[] {
  const entities: PlaceEntity[] = [];
  for (const v of state.villagers) {
    if (v.dead) continue;
    entities.push({
      id: v.id,
      kind: 'villager',
      tx: v.x,
      ty: v.y,
      season,
      direction: v.direction,
      action: v.action,
    });
  }
  let bid = BUILDING_ENTITY_ID_OFFSET;
  for (const b of state.buildings) {
    entities.push({
      id: bid++,
      kind: 'building',
      tx: b.x,
      ty: b.y,
      season,
      direction: 0,
      action: '',
      buildingType: b.typeId,
      stage: b.stage,
    });
  }
  for (const a of state.animals) {
    if (a.count <= 0) continue;
    // Herds are species-level aggregates with no per-animal positions, so
    // each herd gets a stable renderer-convention tile for hit testing.
    entities.push({
      id: ANIMAL_ENTITY_ID_OFFSET + a.id,
      kind: 'animal',
      tx: a.id,
      ty: 0,
      season,
      direction: 0,
      action: '',
      species: a.species,
    });
  }
  return entities;
}

// ------ bootstrap ------

/** Wire the renderer, the worker-backed SimBindings and the Observer UI
 *  together. index.html calls this; it reads the index.html registry, so any
 *  system registered there (built-in or added by a later step) is picked up
 *  without editing this file. */
export async function bootstrap(): Promise<void> {
  if (!app) {
    throw new Error('renderer: #app container not found in index.html');
  }
  const renderer = new Renderer(app);

  // Register every system in the index.html registry. Built-in behaviour
  // (SimFeed) and future pieces all live here; none require editing index.html.
  for (const system of registry.systems) {
    renderer.registerSystem(system);
  }

  // ---- worker-backed SimBindings -------------------------------------------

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
    animals: () => {
      if (!ecologyCache) {
        throw new Error('observer: ecology state not available yet; wait for init');
      }
      return ecologyCache.animalPop.map((count, id) => ({
        id,
        species: ANIMAL_SPECIES[id] ?? `species-${id}`,
        count,
      }));
    },
    animal: (id) => {
      if (!ecologyCache) {
        throw new Error('observer: ecology state not available yet; wait for init');
      }
      return ecologyCache.animalPop.map((count, i) => ({
        id: i,
        species: ANIMAL_SPECIES[i] ?? `species-${i}`,
        count,
      })).find((a) => a.id === id);
    },
    buildings: () => latest?.buildings.map((b, id) => ({ id, x: b.x, y: b.y, typeId: b.typeId })) ?? [],
    building: (id) => latest?.buildings.map((b, i) => ({ id: i, x: b.x, y: b.y, typeId: b.typeId })).find((b) => b.id === id),
    buildingAt: (x, y) => latest?.buildings.map((b, id) => ({ id, x: b.x, y: b.y, typeId: b.typeId })).find((b) => b.x === x && b.y === y),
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
    ecologyState: () => {
      if (!ecologyCache) {
        throw new Error('observer: ecology state not available yet; wait for init');
      }
      return ecologyCache;
    },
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

  /** The world the renderer draws: the worker-provided world once initialised,
   *  otherwise the renderer's own same-seed placeholder world. */
  function getWorld(): World {
    return worldCache ?? renderer.world;
  }

  const ui = new ObserverUI(bindings);
  ui.mount(document.body);
  renderer.registerSystem(new ClickToInspectSystem(ui));
  renderer.registerSystem(new ClickToInspectTreeSystem(ui));


  let worker: Worker | null = null;
  let ticking = false;
  let lastTick = 0;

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

    worker.onmessage = (e: MessageEvent): void => {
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
        case 'renderStateResult': {
          latest = m.state;
          break;
        }
        case 'villagersResult': {
          villagersCache = m.villagers;
          break;
        }
        case 'chronicleResult': {
          chronicleCache = m.chronicle;
          break;
        }
        case 'disasterEventsResult': {
          disasterCache = m.events;
          break;
        }
        case 'yearlyRecordsResult': {
          yearlyCache = m.records;
          break;
        }
        case 'ecologyStateResult': {
          ecologyCache = m.state;
          break;
        }
        case 'climateSnapshotResult': {
          climateCache = m.snapshot;
          break;
        }
        case 'getDeathsByCauseResult': {
          deathsByCauseCache = m.deathsByCause;
          break;
        }
        case 'disasterResult': {
          disasterCache = [...disasterCache, m.event];
          break;
        }
        case 'saveResult': {
          const id = m.id;
          if (id === undefined) break;
          const p = pending.get(id);
          if (p) {
            pending.delete(id);
            p.resolve(m.bytes);
          }
          break;
        }
        case 'loadResult': {
          const id = m.id;
          if (id === undefined) break;
          const p = pending.get(id);
          if (p) {
            pending.delete(id);
            p.resolve(undefined);
          }
          break;
        }
        case 'error': {
          console.error('sim worker:', m.message);
          const id = m.id;
          if (id === undefined) break;
          const p = pending.get(id);
          if (p) {
            pending.delete(id);
            p.reject(new Error(m.message));
          }
          break;
        }
        default: {
          console.error('sim worker: unknown reply', m);
        }
      }
    };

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

  await renderer.init();
  startWorker();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(loop);
  }
}
