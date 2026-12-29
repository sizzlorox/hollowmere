/**
 * Isometric renderer for Hollowmere (PixiJS v8).
 *
 * Renders the world as 2:1 diamond floor tiles with cliff/slope elevation
 * tiles, entity sprites, depth sorting by world foot position, a pan/zoom
 * camera, click-to-inspect and follow mode, and visible-chunk culling with
 * sprite batching over one texture atlas.
 *
 * The per-frame compute (culling, depth sort, frame resolution) lives in
 * `./frame.js` and is pure/headless. This class applies the resulting draw
 * commands to pooled sprites.
 *
 * Renderer registry
 * -----------------
 * Presentation behaviour is implemented as `RendererSystem`s registered with
 * `registerSystem()`. The existing behaviour (art loading, frame rendering,
 * overlay, input) is built-in and registered in the constructor. Integration
 * steps (worker feed, Observer UI) add their own systems here and never need
 * to edit this file.
 *
 * Art: loads assets/manifest.json (PixelLab art contract). When a manifest
 * asset file exists it is drawn with its foot-pivot anchor and directional /
 * animated frame; when it is missing (PixelLab art not yet generated) the
 * renderer falls back to the coloured placeholder atlas so the simulation is
 * never blocked on art. The renderer is pure presentation: it reads the world
 * and never mutates simulation state.
 */
import * as PIXI from 'pixi.js';
import { generateWorld, type World } from '../sim/worldgen.js';
import { Camera } from './camera.js';
import { buildPlaceholderAtlas } from './atlas.js';
import type { ArtManifest } from './art.js';
import {
  computeVisibleFrame,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
  type SelectedTile,
} from './frame.js';
import { FrameCache } from './frame-cache.js';
import { capBatchTextures } from './batch-limit.js';
import { ArtLoadSystem } from './systems/art-load.js';
import { FrameRenderSystem } from './systems/frame-render.js';
import { InputSystem } from './systems/input.js';
import { OverlaySystem } from './systems/overlay.js';

import { viewportSize } from './viewport.js';
import { hudText } from './hud.js';

const WORLD_SEED = 42;

/** The HUD text is rebuilt at most this often. Writing it relayouts the page;
 *  on every frame that cost the 4x CPU-throttled bench real fps
 *  (docs/devlog/34-throttled-fps.md). Four updates a second still shows every
 *  game hour at 1x, and the world itself still draws every frame. */
export const HUD_REFRESH_MS = 250;

// ============================================================================
// Renderer registry — presentation systems plug in here.
//
// Hooks run in registration order:
//   onInit      once after Pixi init
//   onFrame     before each render; receives the draw commands and may mutate
//               them (e.g. a worker feed swaps world/entities ahead of the
//               built-in frame system)
//   onDrawCommand per command, for texture/sprite overrides
//   onOverlay   each overlay build; returns extra text lines to append
//   onInput     for each pointer/keyboard event; return true to mark handled
//   onDestroy   once when the renderer is destroyed
//
// The existing behaviour is implemented as built-in systems registered in the
// constructor. Adding a new piece (worker feed, Observer UI) never requires
// editing this file: construct a RendererSystem and call registerSystem().
// ============================================================================

/** Live renderer state handed to every system hook. `world` and `entities`
 *  are mutable so an integration step can swap in worker-provided state each
 *  tick; `selected`, `follow`, `seasonIndex`, `artReady` and `art` are mutable
 *  so input and art systems can drive them. */
export interface RendererContext {
  readonly app: PIXI.Application;
  readonly camera: Camera;
  readonly stage: PIXI.Container;
  readonly worldContainer: PIXI.Container;
  readonly screenW: number;
  readonly screenH: number;
  readonly overlay: HTMLDivElement;
  world: World;
  entities: PlaceEntity[];
  selected: SelectedTile | null;
  follow: boolean;
  seasonIndex: number;
  readonly systems: RendererSystem[];
  art: ArtManifest | null;
  artReady: boolean;
  /** Ground state the terrain autotiler reads (systems/terrain-state.ts):
   *  climate snow cover and council roads. Absent: no snow, no roads. */
  ground?: { snowCover: number; roads: ReadonlySet<string> };
  /** The HUD shows every system's debug line (toggled with the ` key). */
  hudDebug?: boolean;
}

/** A presentation system that plugs into the Renderer. */
export interface RendererSystem {
  readonly name: string;
  onInit?(ctx: RendererContext): void;
  onFrame?(ctx: RendererContext, commands: DrawCommand[]): void;
  onDrawCommand?(ctx: RendererContext, command: DrawCommand): void;
  onOverlay?(ctx: RendererContext, commands: DrawCommand[]): string[];
  /** Short viewer-facing HUD status lines (hud.ts); onOverlay lines are the
   *  debug detail behind the ` key. */
  onStatus?(ctx: RendererContext): string[];
  onInput?(ctx: RendererContext, event: PointerEvent): boolean;
  onDestroy?(ctx: RendererContext): void;
}

/** Swap the world and entities the renderer draws, e.g. from the sim worker. */
export interface RendererFeed {
  setWorld(world: World): void;
  setEntities(entities: PlaceEntity[]): void;
}

// The built-in systems (art loading, frame rendering, overlay, input) live in
// ./systems/ and are registered in the constructor.

/** A frame waited for, and how many have been drawn since it was asked for. */
interface AwaitedFrame {
  frames: number;
  readonly done: Promise<void>;
  readonly drawn: () => void;
  readonly dropped: (why: Error) => void;
}

function awaitedFrame(): AwaitedFrame {
  let drawn!: () => void;
  let dropped!: (why: Error) => void;
  const done = new Promise<void>((ok, no) => ([drawn, dropped] = [ok, no]));
  return { frames: 0, done, drawn, dropped };
}

// ------ Renderer ------

export class Renderer implements RendererFeed {
  private readonly context: RendererContext;
  private readonly systems: RendererSystem[] = [];
  private initialized = false;
  private renderTime = 0; // ms, drives animation frame cycling
  /** performance.now() of the last HUD write; null before the first. */
  private hudWrittenAt: number | null = null;
  /** The frame drawnAtRest() waits for. */
  private awaited: AwaitedFrame | null = null;
  private tickerCb: ((ticker: PIXI.Ticker) => void) | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly frameRender: FrameRenderSystem;
  /** Floor chunks kept across frames (culling.ts). */
  private readonly frameCache = new FrameCache();

  constructor(container: HTMLElement, seed: number = WORLD_SEED) {
    const world = generateWorld(seed);
    // No entities of its own: every villager, animal, building and tree drawn
    // comes from the sim worker (SimFeed). Until the first state arrives the
    // renderer shows bare terrain.
    const entities: PlaceEntity[] = [];
    const atlas = buildPlaceholderAtlas();
    const atlasTextures = new Map<string, PIXI.Texture>();
    for (const [name, f] of Object.entries(atlas.frames)) {
      atlasTextures.set(
        name,
        new PIXI.Texture({
          source: atlas.texture.source,
          frame: new PIXI.Rectangle(f.x, f.y, f.w, f.h),
        }),
      );
    }

    const { width: screenW, height: screenH } = viewportSize(typeof window === 'undefined' ? undefined : window);
    const camera = new Camera(screenW, screenH);
    camera.focus(Math.floor(world.width / 2), Math.floor(world.height / 2));

    const canvas = document.createElement('canvas');
    canvas.width = screenW;
    canvas.height = screenH;
    canvas.style.display = 'block';
    canvas.style.background = '#1a1a1a';
    container.appendChild(canvas);

    const overlay = document.createElement('div');
    // ui/layout.ts measures the HUD strip by this id (no panel may cover it).
    overlay.id = 'hud';
    overlay.style.position = 'absolute';
    overlay.style.left = '10px';
    overlay.style.top = '4px';
    overlay.style.color = '#eee';
    overlay.style.fontFamily = 'monospace, sans-serif';
    overlay.style.fontSize = '13px';
    overlay.style.background = 'rgba(0,0,0,0.6)';
    // Vertical inset is a transparent border, not padding: overflow clips at
    // the padding edge, so padding would show a sliver of the next line.
    overlay.style.padding = '0 12px';
    overlay.style.border = '3px solid transparent';
    overlay.style.borderRadius = '4px';
    // The status, the town's stocks and the controls (hud.ts), each short
    // enough for one row: 3 rows of 16px end at 58px, clear of the inspector
    // and the toolbar (top 62px). Rows wrap rather than end in an ellipsis.
    overlay.style.right = '10px';
    overlay.style.lineHeight = '16px';
    overlay.style.whiteSpace = 'pre-line';
    overlay.style.pointerEvents = 'none';
    container.appendChild(overlay);

    const app = new PIXI.Application();
    const worldContainer = new PIXI.Container();
    worldContainer.sortableChildren = true;

    this.context = {
      app,
      camera,
      stage: app.stage,
      worldContainer,
      get screenW() {
        return camera.width;
      },
      get screenH() {
        return camera.height;
      },
      overlay,
      world,
      entities,
      selected: null,
      follow: false,
      seasonIndex: 0,
      artReady: false,
      art: null,
      systems: this.systems,
    };
    this.canvas = canvas;
    this.frameRender = new FrameRenderSystem(atlasTextures);

    // Built-in systems, in registration order. The frame system runs last so
    // any system that mutates commands (or swaps world/entities) takes effect
    // before the sprites are applied.
    this.registerSystem(new ArtLoadSystem());
    this.registerSystem(new InputSystem(canvas));
    this.registerSystem(new OverlaySystem());
  }

  /** Register a presentation system. Modules add themselves here; adding a
   *  new piece never requires editing this file.
   *
   *  Rejects null/undefined/non-object systems so a bad registration fails
   *  early with a clear message instead of an opaque crash inside init().
   */
  registerSystem(system: RendererSystem): void {
    if (system === null || system === undefined || typeof system !== 'object') {
      throw new Error('renderer: cannot register a null, undefined, or non-object system');
    }
    this.systems.push(system);
  }

  /** Swap the world the renderer draws (worker feed). */
  setWorld(world: World): void {
    this.context.world = world;
  }

  /** Swap the entities the renderer draws (worker feed). */
  setEntities(entities: PlaceEntity[]): void {
    this.context.entities = entities;
  }

  /** The world currently being drawn. */
  get world(): World {
    return this.context.world;
  }

  /** The entities currently being drawn. */
  get entities(): PlaceEntity[] {
    return this.context.entities;
  }

  /** Async part of initialisation: awaits the Pixi app, runs onInit for every
   *  registered system (art loads in the background), then starts rendering. */
  async init(): Promise<void> {
    await this.context.app.init({
      canvas: this.canvas,
      width: this.context.screenW,
      height: this.context.screenH,
      antialias: false,
      resolution: 1,
      backgroundColor: 0x1a1a1a,
      preference: 'webgl',
    });
    // Before the first frame: Pixi builds its batch shader from this limit.
    // Test fakes of the Pixi app have no renderer.
    capBatchTextures(this.context.app.renderer?.limits);

    this.context.stage.addChild(this.context.worldContainer);
    this.initialized = true;

    for (const system of this.systems) {
      system.onInit?.(this.context);
    }

    this.tickerCb = (ticker: PIXI.Ticker) => {
      this.renderTime += ticker.deltaMS; // ms: animation fps are per second
      this.renderFrame();
    };
    this.context.app.ticker.add(this.tickerCb);
    if (typeof window !== 'undefined') {
      window.addEventListener?.('resize', this.onResize);
      this.onResize();
    }
  }

  private readonly onResize = (): void => {
    const { width, height } = viewportSize(window);
    const { camera } = this.context;
    if (width === camera.width && height === camera.height) return;
    camera.resize(width, height);
    this.context.app.renderer.resize(width, height);
  };

  /** Rebuild the visible set of tiles and entities each frame. Pure compute is
   *  in computeVisibleFrame(); the built-in frame system applies the commands
   *  to pooled sprites. Other systems may mutate the commands first. */
  private renderFrame(): void {
    if (!this.initialized) return;

    const ctx = this.context;
    this.frameRender.frameTown(ctx);
    const options: FrameOptions = {
      cameraX: ctx.camera.state.x,
      cameraY: ctx.camera.state.y,
      zoom: ctx.camera.state.zoom,
      world: ctx.world,
      entities: ctx.entities,
      seasonIndex: ctx.seasonIndex,
      artReady: ctx.artReady,
      art: ctx.art,
      screenW: ctx.screenW,
      screenH: ctx.screenH,
      selected: ctx.selected,
      renderTime: this.renderTime,
      snowCover: ctx.ground?.snowCover,
      roads: ctx.ground?.roads,
      cache: this.frameCache,
    };
    const { commands } = computeVisibleFrame(options);

    for (const system of this.systems) {
      system.onFrame?.(ctx, commands);
    }
    // The built-in frame system runs last so command mutations (or world/entity
    // swaps by an integration system) take effect before sprites are applied.
    this.frameRender.onFrame(ctx, commands);

    ctx.worldContainer.sortChildren();

    // The HUD: first frame, then at most every HUD_REFRESH_MS, and with a frame
    // someone waits for.
    const now = performance.now();
    const awaited = this.awaited !== null && this.awaited.frames++ > 0 && this.frameRender.atRest ? this.awaited : null;
    if (awaited || this.hudWrittenAt === null || now - this.hudWrittenAt >= HUD_REFRESH_MS)
      this.writeHud(now, commands);
    if (awaited) {
      this.awaited = null;
      awaited.drawn();
    }
  }

  /** Resolves when the state fed so far is on screen as it will stay: entities
   *  where they stand, walkers arrived, the HUD in step. The first frame from
   *  now takes the state in, a later one draws it. Rejects when {@link dropWait}
   *  or the end of the renderer ends the wait. */
  drawnAtRest(): Promise<void> {
    this.awaited ??= awaitedFrame();
    this.awaited.frames = 0;
    return this.awaited.done;
  }

  /** Give up the frame drawnAtRest() waits for, if any. */
  dropWait(why: string): void {
    this.awaited?.dropped(new Error(`renderer: not drawn at rest: ${why}`));
    this.awaited = null;
  }

  private writeHud(now: number, commands: DrawCommand[]): void {
    const ctx = this.context;
    this.hudWrittenAt = now;
    const status: string[] = [];
    const debug: string[] = [];
    for (const system of this.systems) {
      const s = system.onStatus?.(ctx);
      if (s) status.push(...s);
      const extra = system.onOverlay?.(ctx, commands);
      if (extra) debug.push(...extra.filter((l) => l !== ''));
    }
    const text = hudText(status, debug, ctx.hudDebug === true);
    if (ctx.overlay.textContent !== text) ctx.overlay.textContent = text;
  }

  destroy(): void {
    this.dropWait('the renderer was closed');
    if (typeof window !== 'undefined') window.removeEventListener?.('resize', this.onResize);
    if (this.tickerCb) this.context.app.ticker.remove(this.tickerCb);
    for (const system of this.systems) {
      system.onDestroy?.(this.context);
    }
    this.context.app.destroy(true);
    this.context.overlay.remove();
  }
}
