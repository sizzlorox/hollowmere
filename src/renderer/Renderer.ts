/**
 * Isometric renderer for Hollowmere (PixiJS v8).
 *
 * Renders the procedurally generated world as 2:1 diamond floor tiles with
 * cliff and slope elevation tiles, entity sprites, depth sorting by world foot
 * position (y, then x, then layer), a pan/zoom camera at integer pixel scales
 * with nearest-neighbour filtering, click-to-inspect and follow mode, and
 * visible-chunk culling with sprite batching over one texture atlas.
 *
 * The per-frame compute (culling, depth sort, frame resolution) lives in
 * `./frame.js` and is pure/headless so its cost can be measured without the DOM
 * or WebGL. This class applies the resulting draw commands to pooled sprites.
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
import { buildPlaceholderAtlas, type PlaceholderAtlas } from './atlas.js';
import {
  ArtManifest,
  loadManifest,
  type Manifest,
} from './art.js';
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

export class Renderer {
  private app: PIXI.Application;
  private camera: Camera;
  private world: World;
  private atlas: PlaceholderAtlas;
  private atlasTextures = new Map<string, PIXI.Texture>();
  private art: ArtManifest | null = null;
  private artReady = false;
  private worldContainer: PIXI.Container;
  private entities: PlaceEntity[] = [];
  private sprites = new Map<string, PIXI.Sprite>();
  private pool: PIXI.Sprite[] = [];
  // Sub-frame texture cache: (baseTexture uid, frame) -> PIXI.Texture. Avoids
  // allocating a new Texture every frame for animated sprites.
  private subFrameCache = new Map<string, PIXI.Texture>();
  private selected: { tx: number; ty: number } | null = null;
  private follow = false;
  private overlay: HTMLDivElement;
  private dragPointerId: number | null = null;
  private dragLastX = 0;
  private dragLastY = 0;
  private dragging = false;
  private readonly screenW: number;
  private readonly screenH: number;
  private readonly canvas: HTMLCanvasElement;
  private initialized = false;
  private renderTime = 0; // ms, drives animation frame cycling
  private seasonIndex = 0;
  private tickerCb: ((ticker: PIXI.Ticker) => void) | null = null;

  constructor(container: HTMLElement, seed: number = WORLD_SEED) {
    this.world = generateWorld(seed);
    this.atlas = buildPlaceholderAtlas();
    this.entities = placeEntities(this.world, seed, 220);
    for (const [name, f] of Object.entries(this.atlas.frames)) {
      this.atlasTextures.set(
        name,
        new PIXI.Texture({
          source: this.atlas.texture.baseTexture,
          frame: new PIXI.Rectangle(f.x, f.y, f.w, f.h),
        }),
      );
    }

    this.screenW = SCREEN_W;
    this.screenH = SCREEN_H;
    this.camera = new Camera(this.screenW, this.screenH);
    this.camera.focus(Math.floor(this.world.width / 2), Math.floor(this.world.height / 2));

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.screenW;
    this.canvas.height = this.screenH;
    this.canvas.style.display = 'block';
    this.canvas.style.background = '#1a1a1a';
    container.appendChild(this.canvas);

    this.app = new PIXI.Application();

    this.worldContainer = new PIXI.Container();
    this.worldContainer.sortableChildren = true;

    this.overlay = document.createElement('div');
    this.overlay.style.position = 'absolute';
    this.overlay.style.left = '10px';
    this.overlay.style.top = '10px';
    this.overlay.style.color = '#eee';
    this.overlay.style.fontFamily = 'monospace, sans-serif';
    this.overlay.style.fontSize = '13px';
    this.overlay.style.background = 'rgba(0,0,0,0.6)';
    this.overlay.style.padding = '8px 12px';
    this.overlay.style.borderRadius = '4px';
    this.overlay.style.pointerEvents = 'none';
    container.appendChild(this.overlay);

    this.setupInput(this.canvas);
  }

  /** Async part of initialisation: awaits the Pixi app, loads the art manifest,
   *  preloads textures, then starts rendering. */
  async init(): Promise<void> {
    await this.app.init({
      view: this.canvas,
      width: this.screenW,
      height: this.screenH,
      antialias: false,
      resolution: 1,
      backgroundColor: 0x1a1a1a,
      preference: 'webgl',
    });

    this.app.stage.addChild(this.worldContainer);
    this.initialized = true;

    // Load the PixelLab art manifest in the background; placeholders are used
    // until (and unless) manifest art files exist.
    void this.loadArt();

    this.tickerCb = (ticker: PIXI.Ticker) => {
      this.renderTime += ticker.deltaTime;
      this.render();
    };
    this.app.ticker.add(this.tickerCb);
  }

  /** Load the manifest and preload textures for the entities' game ids. */
  private async loadArt(): Promise<void> {
    let manifest: Manifest;
    try {
      manifest = await loadManifest();
    } catch (e) {
      // No manifest yet: keep drawing coloured placeholders.
      this.artReady = true;
      return;
    }
    this.art = new ArtManifest(manifest);
    this.seasonIndex = manifest.seasons.indexOf(this.entities[0]?.season ?? SEASONS[0]);
    if (this.seasonIndex < 0) this.seasonIndex = 0;

    // Preload textures for every distinct game id the entities reference.
    const gameIds = new Set<string>();
    for (const e of this.entities) {
      const g = entityGameId(e);
      if (g) gameIds.add(g);
    }
    await Promise.all([...gameIds].map((g) => this.art!.texture(g)));
    this.artReady = true;
  }

  private textureFor(name: string): PIXI.Texture {
    const tex = this.atlasTextures.get(name);
    if (!tex) {
      throw new Error(`renderer: missing atlas texture ${name}`);
    }
    return tex;
  }



  /** Resolve a command's texture: PixelLab art when available, else the
   *  placeholder atlas frame. Sub-frame (animated) textures are cached so a new
   *  PIXI.Texture is not allocated every frame. */
  private resolveTexture(command: DrawCommand): PIXI.Texture {
    const useArt =
      command.texture !== command.placeholder &&
      this.art !== null &&
      this.artReady;
    let base: PIXI.Texture | null = null;
    if (useArt && this.art) {
      base = this.art.textureSync(command.texture) ?? null;
    }
    if (base === null) {
      base = this.textureFor(command.placeholder);
    }

    const frame = command.frame;
    if (!frame) return base;
    const cacheKey = `${base.baseTexture.uid}:${frame.x},${frame.y},${frame.w},${frame.h}`;
    let tex = this.subFrameCache.get(cacheKey);
    if (!tex) {
      tex = new PIXI.Texture({ source: base.baseTexture, frame: new PIXI.Rectangle(frame.x, frame.y, frame.w, frame.h) });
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

  /** Rebuild the visible set of tiles and entities each frame. Pure compute is
   *  in computeVisibleFrame(); this applies the commands to pooled sprites. */
  private render(): void {
    if (!this.initialized) return;

    const options: FrameOptions = {
      cameraX: this.camera.state.x,
      cameraY: this.camera.state.y,
      zoom: this.camera.state.zoom,
      world: this.world,
      entities: this.entities,
      seasonIndex: this.seasonIndex,
      artReady: this.artReady,
      screenW: this.screenW,
      screenH: this.screenH,
      selected: this.selected,
      renderTime: this.renderTime,
    };
    const { commands } = computeVisibleFrame(options);

    const active = new Set<string>();
    for (const command of commands) {
      active.add(command.key);
      let sprite = this.sprites.get(command.key);
      if (!sprite) {
        sprite = this.takeSprite();
        this.sprites.set(command.key, sprite);
        this.worldContainer.addChild(sprite);
      }
      sprite.texture = this.resolveTexture(command);
      this.placeSprite(sprite, command.x, command.y, command.anchor);
      sprite.zIndex = command.zIndex;
      sprite.tint = command.tint;
      sprite.alpha = command.alpha;
    }

    // Return sprites that fell out of view to the pool.
    for (const [key, sprite] of this.sprites) {
      if (!active.has(key)) {
        this.worldContainer.removeChild(sprite);
        this.freeSprite(sprite);
        this.sprites.delete(key);
      }
    }

    this.worldContainer.sortChildren();
    this.drawOverlay(commands);
  }

  private drawOverlay(_commands: DrawCommand[]): void {
    const s = this.camera.state;
    const tile = this.selected ? this.world.getTile(this.selected.tx, this.selected.ty) : undefined;
    const artMode = this.artReady ? 'art' : 'placeholder';
    // Count visible tiles from the commands for the overlay.
    let visibleTiles = 0;
    for (const c of _commands) {
      if (c.kind === 'floor') visibleTiles++;
    }
    const lines = [
      'Hollowmere — isometric render (PixiJS v8)',
      `seed ${this.world.seed}  ${this.world.width}x${this.world.height}`,
      `art ${artMode}  season ${SEASONS[this.seasonIndex]}`,
      `camera (${s.x.toFixed(0)},${s.y.toFixed(0)}) zoom ${s.zoom}x`,
      `visible tiles ${visibleTiles}`,
      `sprites ${this.sprites.size}`,
      '',
      'Controls: drag to pan, wheel to zoom, click to inspect, F to toggle follow',
    ];
    if (tile) {
      lines.push(
        `selected tile (${this.selected!.tx},${this.selected!.ty}) terrain=${tile.terrain} elev=${tile.elevation.toFixed(2)}`,
      );
    } else {
      lines.push('selected tile: none');
    }
    this.overlay.textContent = lines.join('\n');
  }

  private setupInput(canvas: HTMLCanvasElement): void {
    const toCanvasPos = (evt: PointerEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    };

    const startDrag = (evt: PointerEvent) => {
      if (evt.button !== 0) return;
      this.dragPointerId = evt.pointerId;
      this.dragging = false;
      const p = toCanvasPos(evt);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
      canvas.setPointerCapture(evt.pointerId);
    };

    const doDrag = (p: { x: number; y: number }) => {
      this.dragging = true;
      const z = this.camera.state.zoom;
      const dx = (this.dragLastX - p.x) / z;
      const dy = (this.dragLastY - p.y) / z;
      const wdx = (dx / TILE_WIDTH + dy / TILE_HEIGHT) / 2;
      const wdy = (dy / TILE_HEIGHT - dx / TILE_WIDTH) / 2;
      this.camera.pan(wdx, wdy);
      this.dragLastX = p.x;
      this.dragLastY = p.y;
    };

    canvas.addEventListener('pointerdown', startDrag);

    window.addEventListener('pointermove', (evt) => {
      if (this.dragPointerId === null || evt.pointerId !== this.dragPointerId) return;
      const rect = canvas.getBoundingClientRect();
      doDrag({ x: evt.clientX - rect.left, y: evt.clientY - rect.top });
    });

    window.addEventListener('pointerup', (evt) => {
      if (this.dragPointerId !== null && evt.pointerId === this.dragPointerId) {
        canvas.releasePointerCapture(evt.pointerId);
        this.dragPointerId = null;
      }
      if (this.dragging) {
        this.dragging = false;
        return;
      }
      const p = toCanvasPos(evt);
      const { tx, ty } = this.camera.toWorld(p.x, p.y);
      this.select(tx, ty);
    });

    canvas.addEventListener('wheel', (evt) => {
      evt.preventDefault();
      this.camera.zoomTo(this.camera.state.zoom + (evt.deltaY > 0 ? -1 : 1));
    }, { passive: false });

    window.addEventListener('keydown', (evt) => {
      if (evt.key === 'f' || evt.key === 'F') {
        this.follow = !this.follow;
        if (this.follow && this.selected) {
          this.camera.focus(this.selected.tx, this.selected.ty);
        }
        return;
      }
      if (evt.key === 's' || evt.key === 'S') {
        // Cycle through the four seasons for visual verification.
        this.seasonIndex = (this.seasonIndex + 1) % SEASONS.length;
        return;
      }
      if (evt.key === 'ArrowUp' || evt.key === 'ArrowDown' || evt.key === 'ArrowLeft' || evt.key === 'ArrowRight') {
        evt.preventDefault();
        const step = 2;
        if (evt.key === 'ArrowUp') this.camera.pan(0, -step);
        if (evt.key === 'ArrowDown') this.camera.pan(0, step);
        if (evt.key === 'ArrowLeft') this.camera.pan(-step, 0);
        if (evt.key === 'ArrowRight') this.camera.pan(step, 0);
      }
    });
  }

  private select(tx: number, ty: number): void {
    this.selected = { tx, ty };
    this.follow = true;
    this.camera.focus(tx, ty);
  }

  destroy(): void {
    if (this.tickerCb) this.app.ticker.remove(this.tickerCb);
    this.app.destroy(true);
    this.overlay.remove();
  }
}
