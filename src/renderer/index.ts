import { Renderer, type RendererContext, type RendererSystem } from './Renderer.js';
import { SEASONS, type DrawCommand, type PlaceEntity } from './frame.js';
import { generateWorld } from '../sim/worldgen.js';
import { ObserverUI } from '../ui/observer.js';
import { TICKS_PER_YEAR, type SimBindings } from '../ui/types.js';

const app = document.getElementById('app');
if (!app) {
  throw new Error('renderer: #app container not found in index.html');
}

const WORLD_SEED = 42;
// One simulation tick (= 1 game minute) per interval. Fast enough that
// villagers move and stocks change each tick, slow enough to observe.
const TICK_INTERVAL_MS = 300;

type SimRenderState = {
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
};

type WorkerReply =
  | { type: 'initResult'; ticksPerYear: number; seed: number; state: SimRenderState }
  | { type: 'tickResult'; tickCount: number; state: SimRenderState }
  | { type: 'error'; message: string };

const renderer = new Renderer(app);

/** No-op worker bindings for the observer shell. No worker behaviour is bound
 *  yet; every region is structure-only until a later step wires it up.
 */
const noopBindings: SimBindings = {
  init: () => ({ ticksPerYear: TICKS_PER_YEAR }),
  tick: () => 0,
  getState: () => ({ tickCount: 0, food: 0, genealogy: [] }),
  world: () => {
    throw new Error('observer: world not bound yet');
  },
  villagers: () => [],
  villager: () => {
    throw new Error('observer: villager not bound yet');
  },
  tile: () => {
    throw new Error('observer: tile not bound yet');
  },
  ecologyState: () => {
    throw new Error('observer: ecologyState not bound yet');
  },
  climateSnapshot: () => {
    throw new Error('observer: climateSnapshot not bound yet');
  },
  chronicle: () => [],
  disasterEvents: () => [],
  yearlyRecords: () => [],
  triggerDisaster: () => {
    throw new Error('observer: triggerDisaster not bound yet');
  },
  save: async () => new Uint8Array(0),
  load: async () => {
    // no-op
  },
};

const ui = new ObserverUI(noopBindings);
ui.mount(document.body);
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

function buildEntities(state: SimRenderState, season: string): PlaceEntity[] {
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
  let bid = 100000;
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
  return entities;
}

const feed = new SimFeed();
renderer.registerSystem(feed);

let worker: Worker | null = null;
let ticking = false;
let lastTick = 0;

function startWorker(): void {
  let w: Worker;
  try {
    w = new Worker(new URL('../worker/index.js', import.meta.url), { type: 'module' });
  } catch {
    // No Web Worker support in this environment: keep drawing the placeholder
    // world. The renderer itself is unaffected.
    return;
  }
  worker = w;

  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as WorkerReply;
    if (m.type === 'initResult') {
      // Swap the renderer's placeholder world for the sim world (same seed).
      renderer.setWorld(generateWorld(m.seed));
      feed.accept(m.state);
      ticking = true;
      lastTick = performance.now();
    } else if (m.type === 'tickResult') {
      feed.accept(m.state);
    } else if (m.type === 'error') {
      console.error('sim worker:', m.message);
    }
  };

  worker.onerror = (err) => {
    console.error('sim worker error:', err);
    worker = null;
  };

  worker.postMessage({ type: 'init', seed: WORLD_SEED });
}

function loop(now: number): void {
  if (worker && ticking && now - lastTick >= TICK_INTERVAL_MS) {
    worker.postMessage({ type: 'tick' });
    lastTick = now;
  }
  requestAnimationFrame(loop);
}

void renderer.init().then(() => {
  startWorker();
  requestAnimationFrame(loop);
});
