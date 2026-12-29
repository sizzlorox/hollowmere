import { Renderer } from './Renderer.js';
import { ObserverUI } from '../ui/observer.js';
import '../ui/statistics.js';
import { registry } from './registry.js';
import { SimFeed } from './sim-feed.js';
import { LightingSystem } from './systems/lighting.js';
import { WeatherSystem } from './systems/weather.js';
import { TerrainStateSystem } from './systems/terrain-state.js';
import { EffectsSystem } from './systems/effects.js';
import { ClickToInspectSystem } from './inspect.js';
import { FollowSystem } from './follow.js';
import { CHILD_MAX_YEARS } from './game-id.js';
import { SelectionMarkerSystem } from './systems/selection.js';
import { OverlayLayerSystem } from './systems/overlays.js';
import { FpsSystem } from './systems/fps.js';
import { OVERLAY_IDS } from '../ui/types.js';
import { createSimClient } from './sim-client.js';
import { parseUrlParams, startSpeed, targetTick, type UrlParams } from './url-params.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import { screenshotReady, type ScreenshotStatus } from './screenshot-status.js';
import type { RendererContext } from './Renderer.js';
import type { Camera } from './camera.js';
import { HALF_TH, HALF_TW } from './iso.js';
import { coalesce } from './coalesce.js';
import { LoadingScreen } from './loading-state.js';
import { PauseSystem } from './pause-at.js';

/** How often the inspector and chronicle re-read the worker caches. */
const OBSERVER_REFRESH_MS = 1000;

/** Merge into `window.Hollowmere` (index.html also puts the registry there). */
function exposeOnWindow(fields: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { Hollowmere?: Record<string, unknown> };
  w.Hollowmere = Object.assign(w.Hollowmere ?? {}, fields);
}

/** The canvas pixel an entity on tile (tx, ty) stands on: the camera
 *  projects the tile's top-left, the foot is the tile centre (art.ts footAnchor). */
function footOnScreen(camera: Camera, tx: number, ty: number): { x: number; y: number } {
  const p = camera.toScreen(tx, ty);
  const zoom = camera.state.zoom;
  return { x: p.x + HALF_TW * zoom, y: p.y + HALF_TH * zoom };
}

/** Apply the URL selection, open panel and debug overlays once the world is
 *  live. Panels are all rendered; "open" scrolls one into view and marks it
 *  on <body data-panel> so styling and later panel toggles can key off it. */
function applyUrlParams(ui: ObserverUI, params: UrlParams): void {
  const s = params.select;
  if (s && 'id' in s) {
    if (s.kind === 'villager') ui.selectVillager(s.id);
    else if (s.kind === 'animal') ui.selectAnimal(s.id);
    else ui.selectBuilding(s.id);
  } else if (s) {
    if (s.kind === 'tile') ui.selectTile(s.x, s.y);
    else ui.selectTree(s.x, s.y);
  }
  for (const id of params.debug) {
    if (!ui.overlayActive(id)) ui.toggleOverlay(id);
  }
  if (params.panel) {
    document.body.dataset.panel = params.panel;
    document.getElementById(params.panel)?.scrollIntoView();
  }
}

const app = document.getElementById('app');
if (!app) {
  throw new Error('renderer: #app container not found in index.html');
}

const feed = new SimFeed();
// The existing feed behaviour is a registration into the index.html registry.
// The bootstrap registers every system in the registry, so future pieces
// (click-to-inspect, overlays, …) plug in without editing index.html.
registry.registerSystem(feed);
// Lighting and weather read the feed's latest state (time of day, climate).
registry.registerSystem(new LightingSystem(feed));
registry.registerSystem(new WeatherSystem(feed));
// The terrain autotiler reads snow cover and roads from the same state.
registry.registerSystem(new TerrainStateSystem(feed));
// Chimney smoke and fire read the same state (hearths, fires, wind).
registry.registerSystem(new EffectsSystem(feed));

/** Wire the renderer, the worker-backed SimBindings and the Observer UI
 *  together. index.html calls this; it reads the index.html registry, so any
 *  system registered there (built-in or added by a later step) is picked up
 *  without editing this file. The loading screen covers the page until the
 *  finished world is drawn, and says so when it cannot be. */
export async function bootstrap(): Promise<void> {
  const loading = new LoadingScreen();
  try {
    await start(loading);
  } catch (err) {
    loading.fail('The game could not start. Reload the page to try again.');
    throw err;
  }
}

async function start(loading: LoadingScreen): Promise<void> {
  if (!app) {
    throw new Error('renderer: #app container not found in index.html');
  }
  const renderer = new Renderer(app);

  // Register every system in the index.html registry. Built-in behaviour
  // (SimFeed) and future pieces all live here; none require editing index.html.
  for (const system of registry.systems) {
    renderer.registerSystem(system);
  }

  // URL params put the page into a reproducible state (seed, date, selection,
  // panel, debug overlays); `npm run screenshot` reads `window.Hollowmere.status`
  // to know when the requested date is on screen.
  const { params, errors } = parseUrlParams(typeof location === 'undefined' ? '' : location.search);
  for (const e of errors) console.error(e);
  let ready = false;
  // The renderer context, for whether the art has loaded (ArtLoadSystem).
  let rendered: RendererContext | null = null;
  renderer.registerSystem({ name: 'screenshot-status', onInit: (ctx) => (rendered = ctx) });
  const status = (): ScreenshotStatus => {
    const tickCount = feed.latest?.tickCount ?? 0;
    return {
      ready:
        loading.lifted &&
        screenshotReady({
          simReady: ready,
          artReady: rendered?.artReady ?? false,
          dataArrived: requestedDataArrived(),
        }),
      tickCount,
      day: Math.floor(tickCount / TICKS_PER_DAY),
      errors,
    };
  };
  /** The URL's debug overlays have their grids, and an open statistics panel
   *  has its history, so a screenshot shows them rather than an empty frame. */
  const requestedDataArrived = (): boolean =>
    params.debug.every((id) => !!sim.bindings.overlayGrid?.(id)) &&
    (params.panel !== 'statistics' || !!sim.bindings.statsHistory?.());
  /** Where every villager is and what it is doing in the latest render state,
   *  so `npm run screenshot -- --watch` can prove a watched sequence moves.
   *  `screen` is its foot's canvas pixel at the camera's `zoom` (null before
   *  the renderer is up); `drawn` is false while it is indoors or dead,
   *  so the frame diff (scripts/screenshot-frame-diff.mjs) masks only drawn villagers. */
  const villagers = () =>
    (feed.latest?.villagers ?? []).map((v) => ({
      id: v.id,
      child: v.ageYears < CHILD_MAX_YEARS,
      x: v.x,
      y: v.y,
      action: v.action,
      work: v.work ?? null,
      carrying: !!v.carrying,
      carry: v.carry ?? null,
      drawn: !v.dead && !v.asleep && !v.indoors,
      screen: rendered ? footOnScreen(rendered.camera, v.x, v.y) : null,
      zoom: rendered?.camera.state.zoom ?? 1,
    }));
  /** What work has visibly done so far: goods in the town stockpile and each
   *  building's construction stage, so `--watch` can prove work progresses. */
  const progress = () => ({
    stockpileGoods: feed.latest?.stockpileGoods ?? 0,
    stages: Object.fromEntries((feed.latest?.buildings ?? []).map((b) => [b.id, b.stage])),
  });
  // ?bench=N (dev builds only): an N-villager world and the fps counter, for
  // the M8 performance target (docs/devlog/23-performance.md).
  const bench = import.meta.env?.DEV ? params.bench : null;
  if (params.bench !== null && bench === null) console.warn('url param bench is ignored outside dev builds');
  if (bench !== null) renderer.registerSystem(new FpsSystem(`bench ${bench}`));

  // A requested date (?day=/?hour=) opens paused on that date so a screenshot
  // shows it, unless ?speed= asks it to keep running; otherwise 1×.
  const speed = startSpeed(params);
  const sim = createSimClient(renderer, feed, {
    seed: params.seed,
    settlers: bench,
    fastForwardToTick: targetTick(params),
    startSpeed: speed,
    onReady: () => {
      ui.setSpeed(speed);
      ui.renderAll();
      applyUrlParams(ui, params);
      ready = true;
      // Keep the inspector and chronicle live: refresh the worker caches and
      // re-render both panels while the world runs.
      setInterval(() => {
        void sim.refresh();
        renderPanels();
      }, OBSERVER_REFRESH_MS);
    },
    onStartFailed: () => loading.fail('The town could not be simulated. Reload the page to try again.'),
    // Observer data arrived (caches or on-demand detail): redraw the panels,
    // once per frame however many replies of a refresh batch arrive.
    onObserverData: () => renderPanels(),
    onSpeed: (running) => ui.showSpeed(running),
  });
  const drawPanels = (): void => {
    ui.renderInspectorDetail();
    ui.renderChronicle();
    ui.renderStatistics();
  };
  const pausing = new PauseSystem({ sim, renderer, shownTick: () => feed.latest?.tickCount ?? 0, drawPanels });
  renderer.registerSystem(pausing);
  exposeOnWindow({ urlParams: params, status, villagers, progress, pauseAt: (tick: number) => pausing.pauseAt(tick) });
  const renderPanels = coalesce(drawPanels, (cb) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 0),
  );

  const ui = new ObserverUI(sim.bindings);
  ui.mount(document.body);
  renderer.registerSystem(new ClickToInspectSystem(ui));
  // Follows whatever the inspector selects (a click, the entity picker or the
  // URL's select=), so every way of selecting a villager or animal follows it.
  renderer.registerSystem(new FollowSystem(() => ui.getSelected()));
  // A ring and pointer on whatever the inspector shows, every kind.
  renderer.registerSystem(new SelectionMarkerSystem(() => ui.getSelected()));
  // Chronicle click-to-jump moves the renderer's camera.
  renderer.registerSystem({ name: 'observer-camera', onInit: (ctx) => ui.attachCamera(ctx.camera) });
  // Debug overlays toggled in the overlays panel, tinted from worker grids.
  renderer.registerSystem(
    new OverlayLayerSystem({
      active: () => OVERLAY_IDS.filter((id) => ui.overlayActive(id)),
      grid: (id) => sim.bindings.overlayGrid?.(id),
    }),
  );
  renderer.registerSystem(loading.system(() => ready));

  await renderer.init();
  sim.start();
}
