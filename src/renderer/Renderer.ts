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
import { TILE_WIDTH, TILE_HEIGHT } from './iso.js';
import { Camera } from './camera.js';
import { buildPlaceholderAtlas } from './atlas.js';
import { ArtManifest, loadManifest, type Manifest } from './art.js';
import {
  computeVisibleFrame,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
  placeEntities,
  entityGameId,
  SEASONS,
} from './frame.js';

const WORLD_SEED = 42;
const SCREEN_W = 960;
const SCREEN_H = 640;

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
  selected: { tx: number; ty: number } | null;
  follow: boolean;
  seasonIndex: number;
  readonly systems: RendererSystem[];
  art: ArtManifest | null;
  artReady: boolean;
}

/** A presentation system that plugs into the Renderer. */
export interface RendererSystem {
  readonly name: string;
  onInit?(ctx: RendererContext): void;
  onFrame?(ctx: RendererContext, commands: DrawCommand[]): void;
  onDrawCommand?(ctx: RendererContext, command: DrawCommand): void;
  onOverlay?(ctx: RendererContext, commands: DrawCommand[]): string[];
  onInput?(ctx: RendererContext, event: PointerEvent): boolean;
  onDestroy?(ctx: RendererContext): void;
}

/** Swap the world and entities the renderer draws, e.g. from the sim worker. */
export interface RendererFeed {
  setWorld(world: World): void;
  setEntities(entities: PlaceEntity[]): void;
}

// ------ built-in systems (existing behaviour moved onto the registry) ------

/** Loads the PixelLab art manifest and preloads entity textures. Falls back
 *  to the placeholder atlas when the manifest is absent. */
class ArtLoadSystem implements RendererSystem {
  readonly name = 'art-load';

  onInit(ctx: RendererContext): void {
    void this.loadArt(ctx);
  }

  private async loadArt(ctx: RendererContext): Promise<void> {
    let manifest: Manifest;
    try {
      manifest = await loadManifest();
    } catch {
      // No manifest yet: keep drawing coloured placeholders.
      ctx.art = null;
      ctx.artReady = true;
      return;
    }
    ctx.art = new ArtManifest(manifest);
    ctx.seasonIndex = manifest.seasons.indexOf(ctx.entities[0]?.season ?? SEASONS[0]);
    if (ctx.seasonIndex < 0) ctx.seasonIndex = 0;

    // Preload textures for every distinct game id the entities reference.
    const gameIds = new Set<string>();
    for (const e of ctx.entities) {
      const g = entityGameId(e);
      if (g) gameIds.add(g);
    }
    await Promise.all([...gameIds].map((g) => ctx.art!.texture(g)));
    ctx.artReady = true;
  }
}

/** Rebuilds the visible set of tiles and entities each frame, applying the
 *  draw commands from computeVisibleFrame() to pooled sprites. */
class FrameRenderSystem implements RendererSystem {
  readonly name = 'frame-render';
  private readonly atlasTextures: Map<string, PIXI.Texture>;
  private sprites = new Map<string, PIXI.Sprite>();
  private pool: PIXI.Sprite[] = [];
  // Sub-frame texture cache: (baseTexture uid, frame) -> PIXI.Texture. Avoids
  // allocating a new Texture every frame for animated sprites.
  private subFrameCache = new Map<string, PIXI.Texture>();

  constructor(atlasTextures: Map<string, PIXI.Texture>) {
    this.atlasTextures = atlasTextures;
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    const active = new Set<string>();
    for (const command of commands) {
      active.add(command.key);
      let sprite = this.sprites.get(command.key);
      if (!sprite) {
        sprite = this.takeSprite();
        this.sprites.set(command.key, sprite);
        ctx.worldContainer.addChild(sprite);
      }
      sprite.texture = this.resolveTexture(ctx, command);
      this.placeSprite(sprite, command.x, command.y, command.anchor);
      sprite.zIndex = command.zIndex;
      sprite.tint = command.tint;
      sprite.alpha = command.alpha;
    }

    // Return sprites that fell out of view to the pool.
    for (const [key, sprite] of this.sprites) {
      if (!active.has(key)) {
        ctx.worldContainer.removeChild(sprite);
        this.freeSprite(sprite);
        this.sprites.delete(key);
      }
    }
  }

  private textureFor(name: string): PIXI.Texture {
    const tex = this.atlasTextures.get(name);
    if (!tex) {
      throw new Error(`renderer: missing atlas texture ${name}`);
    }
    return tex;
  }

  /** Resolve a command's texture: PixelLab art when available, else the
   *  placeholder atlas frame. Sub-frame (animated) textures are cached so a
   *  new PIXI.Texture is not allocated every frame. */
  private resolveTexture(ctx: RendererContext, command: DrawCommand): PIXI.Texture {
    const useArt =
      command.texture !== command.placeholder &&
      ctx.art !== null &&
      ctx.artReady;
    let base: PIXI.Texture | null = null;
    if (useArt && ctx.art) {
      base = ctx.art.textureSync(command.texture) ?? null;
    }
    if (base === null) {
      base = this.textureFor(command.placeholder);
    }

    const frame = command.frame;
    if (!frame) return base;
    const cacheKey = `${base.baseTexture.uid}:${frame.x},${frame.y},${frame.w},${frame.h}`;
    let tex = this.subFrameCache.get(cacheKey);
    if (!tex) {
      tex = new PIXI.Texture({
        source: base.baseTexture,
        frame: new PIXI.Rectangle(frame.x, frame.y, frame.w, frame.h),
      });
      tex.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
      this.subFrameCache.set(cacheKey, tex);
    }
    return tex;
  }

  private takeSprite(): PIXI.Sprite {
    const s = this.pool.pop() ?? new PIXI.Sprite(this.textureFor('floor/grass'));
    return s;
  }

  private freeSprite(s: PIXI.Sprite): void {
    this.pool.push(s);
  }

  /** Position a sprite so its foot-pivot anchor sits on the tile's foot. */
  private placeSprite(sprite: PIXI.Sprite, x: number, y: number, anchor: [number, number]): void {
    sprite.position.set(x - anchor[0], y - anchor[1]);
  }
}

/** Builds the debug overlay text each frame. */
class OverlaySystem implements RendererSystem {
  readonly name = 'overlay';

  onOverlay(ctx: RendererContext, commands: DrawCommand[]): string[] {
    const s = ctx.camera.state;
    const tile = ctx.selected ? ctx.world.getTile(ctx.selected.tx, ctx.selected.ty) : undefined;
    const artMode = ctx.artReady ? 'art' : 'placeholder';
    // Count visible tiles from the commands.
    let visibleTiles = 0;
    for (const c of commands) {
      if (c.kind === 'floor') visibleTiles++;
    }
    const lines = [
      'Hollowmere — isometric render (PixiJS v8)',
      `seed ${ctx.world.seed}  ${ctx.world.width}x${ctx.world.height}`,
      `art ${artMode}  season ${SEASONS[ctx.seasonIndex]}`,
      `camera (${s.x.toFixed(0)},${s.y.toFixed(0)}) zoom ${s.zoom}x`,
      `visible tiles ${visibleTiles}`,
      `sprites ${ctx.worldContainer.children.length}`,
      '',
      'Controls: drag to pan, wheel to zoom, click to inspect, F to toggle follow',
    ];
    if (tile) {
      lines.push(
        `selected tile (${ctx.selected!.tx},${ctx.selected!.ty}) terrain=${tile.terrain} elev=${tile.elevation.toFixed(2)}`,
      );
    } else {
      lines.push('selected tile: none');
    }
    return lines;
  }
}

/** Wires up pointer/keyboard input: drag to pan, wheel to zoom, click to
 *  inspect, F to toggle follow, S to cycle seasons, arrows to pan. */
class InputSystem implements RendererSystem {
  readonly name = 'input';
  private readonly canvas: HTMLCanvasElement;
  private ctx: RendererContext | null = null;
  private dragPointerId: number | null = null;
  private dragLastX = 0;
  private dragLastY = 0;
  private dragging = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.attach();
  }

  onInit(ctx: RendererContext): void {
    this.ctx = ctx;
  }

  /** Let every registered system see the input event first; if any claims it
   *  (returns true), the built-in camera/selection behaviour is skipped so an
   *  integration system (e.g. the Observer UI) can own the interaction without
   *  editing Renderer.ts. */
  private claimed(evt: PointerEvent): boolean {
    if (!this.ctx) return false;
    for (const system of this.ctx.systems) {
      if (system.onInput?.(this.ctx, evt)) return true;
    }
    return false;
  }

  private attach(): void {
    const toCanvasPos = (evt: PointerEvent): { x: number; y: number } => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    };

    const startDrag = (evt: PointerEvent) => {
      if (evt.button !== 0) return;
      if (this.claimed(evt)) return;
      this.dragPointerId = evt.pointerId;
      this.dragging = false;
      const p = toCanvasPos(evt);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
      this.canvas.setPointerCapture(evt.pointerId);
    };

    const doDrag = (p: { x: number; y: number }) => {
      if (!this.ctx) return;
      this.dragging = true;
      const z = this.ctx.camera.state.zoom;
      const dx = (this.dragLastX - p.x) / z;
      const dy = (this.dragLastY - p.y) / z;
      const wdx = (dx / TILE_WIDTH + dy / TILE_HEIGHT) / 2;
      const wdy = (dy / TILE_HEIGHT - dx / TILE_WIDTH) / 2;
      this.ctx.camera.pan(wdx, wdy);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
    };

    this.canvas.addEventListener('pointerdown', startDrag);

    window.addEventListener('pointermove', (evt) => {
      if (this.dragPointerId === null || evt.pointerId !== this.dragPointerId) return;
      const rect = this.canvas.getBoundingClientRect();
      doDrag({ x: evt.clientX - rect.left, y: evt.clientY - rect.top });
    });

    window.addEventListener('pointerup', (evt) => {
      if (this.dragPointerId !== null && evt.pointerId === this.dragPointerId) {
        this.canvas.releasePointerCapture(evt.pointerId);
        this.dragPointerId = null;
      }
      if (this.dragging) {
        this.dragging = false;
        return;
      }
      if (this.claimed(evt)) return;
      if (!this.ctx) return;
      const p = toCanvasPos(evt);
      const { tx, ty } = this.ctx.camera.toWorld(p.x, p.y);
      this.select(p, tx, ty);
    });

    this.canvas.addEventListener('wheel', (evt) => {
      if (this.claimed(evt as unknown as PointerEvent)) return;
      evt.preventDefault();
      if (!this.ctx) return;
      this.ctx.camera.zoomTo(this.ctx.camera.state.zoom + (evt.deltaY > 0 ? -1 : 1));
    }, { passive: false });

    window.addEventListener('keydown', (evt) => {
      if (!this.ctx) return;
      if (this.claimed(evt as unknown as PointerEvent)) return;
      if (evt.key === 'f' || evt.key === 'F') {
        this.ctx.follow = !this.ctx.follow;
        if (this.ctx.follow && this.ctx.selected) {
          this.ctx.camera.focus(this.ctx.selected.tx, this.ctx.selected.ty);
        }
        return;
      }
      if (evt.key === 's' || evt.key === 'S') {
        // Cycle through the four seasons for visual verification.
        this.ctx.seasonIndex = (this.ctx.seasonIndex + 1) % SEASONS.length;
        return;
      }
      if (
        evt.key === 'ArrowUp' ||
        evt.key === 'ArrowDown' ||
        evt.key === 'ArrowLeft' ||
        evt.key === 'ArrowRight'
      ) {
        evt.preventDefault();
        const step = 2;
        if (evt.key === 'ArrowUp') this.ctx.camera.pan(0, -step);
        if (evt.key === 'ArrowDown') this.ctx.camera.pan(0, step);
        if (evt.key === 'ArrowLeft') this.ctx.camera.pan(-step, 0);
        if (evt.key === 'ArrowRight') this.ctx.camera.pan(step, 0);
      }
    });
  }

  private select(_p: { x: number; y: number }, tx: number, ty: number): void {
    if (!this.ctx) return;
    this.ctx.selected = { tx, ty };
    this.ctx.follow = true;
    this.ctx.camera.focus(tx, ty);
  }
}

// ------ Renderer ------

export class Renderer implements RendererFeed {
  private readonly context: RendererContext;
  private readonly systems: RendererSystem[] = [];
  private initialized = false;
  private renderTime = 0; // ms, drives animation frame cycling
  private tickerCb: ((ticker: PIXI.Ticker) => void) | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly frameRender: FrameRenderSystem;

  constructor(container: HTMLElement, seed: number = WORLD_SEED) {
    const world = generateWorld(seed);
    const entities = placeEntities(world, seed, 220);
    const atlas = buildPlaceholderAtlas();
    const atlasTextures = new Map<string, PIXI.Texture>();
    for (const [name, f] of Object.entries(atlas.frames)) {
      atlasTextures.set(
        name,
        new PIXI.Texture({
          source: atlas.texture.baseTexture,
          frame: new PIXI.Rectangle(f.x, f.y, f.w, f.h),
        }),
      );
    }

    const screenW = SCREEN_W;
    const screenH = SCREEN_H;
    const camera = new Camera(screenW, screenH);
    camera.focus(Math.floor(world.width / 2), Math.floor(world.height / 2));

    const canvas = document.createElement('canvas');
    canvas.width = screenW;
    canvas.height = screenH;
    canvas.style.display = 'block';
    canvas.style.background = '#1a1a1a';
    container.appendChild(canvas);

    const overlay = document.createElement('div');
    overlay.style.position = 'absolute';
    overlay.style.left = '10px';
    overlay.style.top = '10px';
    overlay.style.color = '#eee';
    overlay.style.fontFamily = 'monospace, sans-serif';
    overlay.style.fontSize = '13px';
    overlay.style.background = 'rgba(0,0,0,0.6)';
    overlay.style.padding = '8px 12px';
    overlay.style.borderRadius = '4px';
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
      screenW,
      screenH,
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
      throw new Error(
        'renderer: cannot register a null, undefined, or non-object system',
      );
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
      view: this.canvas,
      width: this.context.screenW,
      height: this.context.screenH,
      antialias: false,
      resolution: 1,
      backgroundColor: 0x1a1a1a,
      preference: 'webgl',
    });

    this.context.stage.addChild(this.context.worldContainer);
    this.initialized = true;

    for (const system of this.systems) {
      system.onInit?.(this.context);
    }

    this.tickerCb = (ticker: PIXI.Ticker) => {
      this.renderTime += ticker.deltaTime;
      this.renderFrame();
    };
    this.context.app.ticker.add(this.tickerCb);
  }

  /** Rebuild the visible set of tiles and entities each frame. Pure compute is
   *  in computeVisibleFrame(); the built-in frame system applies the commands
   *  to pooled sprites. Other systems may mutate the commands first. */
  private renderFrame(): void {
    if (!this.initialized) return;

    const ctx = this.context;
    const options: FrameOptions = {
      cameraX: ctx.camera.state.x,
      cameraY: ctx.camera.state.y,
      zoom: ctx.camera.state.zoom,
      world: ctx.world,
      entities: ctx.entities,
      seasonIndex: ctx.seasonIndex,
      artReady: ctx.artReady,
      screenW: ctx.screenW,
      screenH: ctx.screenH,
      selected: ctx.selected,
      renderTime: this.renderTime,
    };
    const { commands } = computeVisibleFrame(options);

    for (const system of this.systems) {
      system.onFrame?.(ctx, commands);
    }
    // The built-in frame system runs last so command mutations (or world/entity
    // swaps by an integration system) take effect before sprites are applied.
    this.frameRender.onFrame(ctx, commands);

    ctx.worldContainer.sortChildren();

    const lines: string[] = [];
    for (const system of this.systems) {
      const extra = system.onOverlay?.(ctx, commands);
      if (extra) lines.push(...extra);
    }
    ctx.overlay.textContent = lines.join('\n');
  }

  destroy(): void {
    if (this.tickerCb) this.context.app.ticker.remove(this.tickerCb);
    for (const system of this.systems) {
      system.onDestroy?.(this.context);
    }
    this.context.app.destroy(true);
    this.context.overlay.remove();
  }
}
