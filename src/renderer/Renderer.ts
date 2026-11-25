/**
 * Isometric renderer for Hollowmere (PixiJS v8).
 *
 * Renders the procedurally generated world as 2:1 diamond floor tiles with
 * cliff and slope elevation tiles, entity sprits, depth sorting by world foot
 * position (y, then x, then layer), a pan/zoom camera at integer pixel scales
 * with nearest-neighbour filtering, click-to-inspect and follow mode, and
 * visible-chunk culling with sprite batching over one texture atlas.
 *
 * Art: loads assets/manifest.json (PixelLab art contract). When a manifest
 * asset file exists it is drawn with its foot-pivot anchor and directional /
 * animated frame; when it is missing (PixelLab art not yet generated) the
 * renderer falls back to the coloured placeholder atlas so the simulation is
 * never blocked on art. The renderer is pure presentation: it reads the world
 * and never mutates simulation state.
 */
import * as PIXI from 'pixi.js';
import { generateWorld, type Tile, type World } from '../sim/worldgen.js';
import {
  TILE_WIDTH,
  TILE_HEIGHT,
  HALF_TH,
  depthKey,
  visibleTileRange,
} from './iso.js';
import { Camera } from './camera.js';
import { buildPlaceholderAtlas, type PlaceholderAtlas } from './atlas.js';
import {
  ArtManifest,
  loadManifest,
  animationFrame,
  type Manifest,
} from './art.js';

const WORLD_SEED = 42;
const LAYER_FLOOR = 0;
const LAYER_ENTITY = 1;
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

type EntityKind = 'tree' | 'animal' | 'villager' | 'building';

interface PlaceEntity {
  id: number;
  kind: EntityKind;
  tx: number;
  ty: number;
  season: string;
  direction: number; // 0..7 (0 = south, clockwise)
  action: string; // 'idle' | 'walk' | 'carry' | 'chop' | ... ('' for non-actors)
  species?: string; // tree / animal species
  stage?: string; // tree age stage / building construction stage
  buildingType?: string;
}

/** Deterministic pseudo-random entity placement from (seed, tx, ty). */
function hash2(seed: number, a: number, b: number): number {
  let h = (seed * 31 + a) * 31 + b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = ((h >> 16) ^ h) * 0x45d9f3b;
  h = (h >> 16) ^ h;
  return h >>> 0;
}

function pick<T>(seed: number, a: number, b: number, options: T[]): T {
  return options[hash2(seed, a, b) % options.length];
}

function placeEntities(world: World, seed: number, count: number): PlaceEntity[] {
  const entities: PlaceEntity[] = [];
  const actions = ['idle', 'walk', 'carry'];
  const treeSpecies = ['oak', 'birch', 'pine', 'apple'];
  const treeStages = ['sapling', 'young', 'mature', 'old'];
  const buildingTypes = [
    'tent',
    'wooden_house',
    'storehouse',
    'woodcutter',
    'hunters_lodge',
    'fishers_hut',
    'smithy',
  ];
  const buildingStages = ['planned', 'cleared', 'materials', 'under-construction', 'active', 'damaged'];
  let id = 0;
  for (let ty = 0; ty < world.height; ty += 4) {
    for (let tx = 0; tx < world.width; tx += 4) {
      if (id >= count) break;
      const tile = world.getTile(tx, ty);
      if (!tile) continue;
      const kind: EntityKind = pick(seed, tx * 7 + 1, ty * 7 + 2, [
        'tree',
        'animal',
        'villager',
        'building',
      ]);
      const season = pick(seed, tx * 3 + 5, ty * 3 + 6, SEASONS);
      const direction = hash2(seed, tx * 11 + 9, ty * 11 + 10) % 8;
      let action = '';
      let species: string | undefined;
      let stage: string | undefined;
      let buildingType: string | undefined;
      if (kind === 'villager') {
        action = pick(seed, tx * 13 + 3, ty * 13 + 4, actions);
      } else if (kind === 'tree') {
        species = pick(seed, tx * 17 + 1, ty * 17 + 2, treeSpecies);
        stage = pick(seed, tx * 17 + 3, ty * 17 + 4, treeStages);
      } else if (kind === 'animal') {
        species = pick(seed, tx * 19 + 1, ty * 19 + 2, ['deer', 'boar', 'rabbit', 'wolf']);
      } else if (kind === 'building') {
        buildingType = pick(seed, tx * 23 + 1, ty * 23 + 2, buildingTypes);
        stage = pick(seed, tx * 23 + 3, ty * 23 + 4, buildingStages);
      }
      entities.push({ id: id++, kind, tx, ty, season, direction, action, species, stage, buildingType });
    }
    if (id >= count) break;
  }
  return entities;
}

/** Resolve the manifest game id for a placed entity. */
function entityGameId(e: PlaceEntity): string | null {
  switch (e.kind) {
    case 'tree':
      if (e.species && e.stage) return `tree/${e.species}/${e.stage}/${e.season}`;
      return null;
    case 'animal':
      if (e.species) return `animal/${e.species}/${e.season}`;
      return null;
    case 'villager':
      return 'character/villager_base';
    case 'building':
      if (e.buildingType && e.stage) return `building/${e.buildingType}/${e.stage}/${e.season}`;
      return null;
  }
  return null;
}

export class Renderer {
  private app: PIXI.Application;
  private camera: Camera;
  private world: World;
  private atlas: PlaceholderAtlas;
  private textures = new Map<string, PIXI.Texture>();
  private art: ArtManifest | null = null;
  private artReady = false;
  private worldContainer: PIXI.Container;
  private entities: PlaceEntity[] = [];
  private sprites = new Map<string, PIXI.Sprite>();
  private pool: PIXI.Sprite[] = [];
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
      this.textures.set(
        name,
        new PIXI.Texture({
          source: this.atlas.texture.baseTexture,
          frame: new PIXI.Rectangle(f.x, f.y, f.w, f.h),
        }),
      );
    }

    this.screenW = 960;
    this.screenH = 640;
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
    const tex = this.textures.get(name);
    if (!tex) {
      throw new Error(`renderer: missing atlas texture ${name}`);
    }
    return tex;
  }

  private spriteKey(tx: number, ty: number, layer: number, id?: number): string {
    return id === undefined ? `${layer}:${tx}:${ty}` : `${layer}:${tx}:${ty}:${id}`;
  }

  private takeSprite(): PIXI.Sprite {
    const s = this.pool.pop() ?? new PIXI.Sprite(this.textureFor('floor/grass'));
    return s;
  }

  private freeSprite(s: PIXI.Sprite): void {
    this.pool.push(s);
  }

  private frameForTile(tile: Tile): string {
    switch (tile.terrain) {
      case 'grass':
        return 'floor/grass';
      case 'dirt':
        return 'floor/dirt';
      case 'water':
        return 'floor/water';
    }
    return 'floor/grass';
  }

  /** Position a sprite so its foot-pivot anchor sits on the tile's foot. */
  private placeSprite(sprite: PIXI.Sprite, tx: number, ty: number, elevation: number, anchor: [number, number]): void {
    const { x: cx, y: cy } = this.camera.toScreen(tx, ty, elevation);
    const footX = cx;
    const footY = cy + HALF_TH;
    sprite.position.set(footX - anchor[0], footY - anchor[1]);
  }

  private drawEntity(e: PlaceEntity, tile: Tile): void {
    const key = this.spriteKey(e.tx, e.ty, LAYER_ENTITY, e.id);
    let sprite = this.sprites.get(key);
    if (!sprite) {
      sprite = this.takeSprite();
      this.sprites.set(key, sprite);
      this.worldContainer.addChild(sprite);
    }

    let texture: PIXI.Texture | null = null;
    let frame: PIXI.Rectangle | null = null;
    const anchor: [number, number] = [0, 0];

    if (this.art && this.artReady) {
      const gameId = entityGameId(e);
      if (gameId) {
        texture = this.art.textureSync(gameId);
        const entry = this.art.entry(gameId);
        const action = e.action || undefined;
        if (action && entry?.frameData.animations?.[action]) {
          const resolved = animationFrame(entry!.frameData, action, e.direction, this.renderTime);
          if (resolved) {
            frame = resolved.rect;
          }
        }
        if (texture && entry) {
          anchor[0] = entry.anchor[0];
          anchor[1] = entry.anchor[1];
        }
      }
    }

    if (texture) {
      if (frame) {
        const sub = new PIXI.Texture({ source: texture.baseTexture, frame });
        sprite.texture = sub;
      } else {
        sprite.texture = texture;
      }
    } else {
      // Placeholder fallback (coloured diamond) or no art for this entity kind.
      sprite.texture = this.textureFor(this.frameForEntity(e.kind));
    }
    this.placeSprite(sprite, e.tx, e.ty, tile.elevation, anchor);
    sprite.zIndex = depthKey(e.tx, e.ty, LAYER_ENTITY);
    sprite.tint =
      this.selected && this.selected.tx === e.tx && this.selected.ty === e.ty ? 0xffaa00 : 0xffffff;
  }
  private seasonTint(): number {
    // Seasonal palette shift applied to floor tiles so the four seasons are
    // visually distinct even before PixelLab art exists.
    switch (SEASONS[this.seasonIndex]) {
      case 'Spring':
        return 0x9dd28a; // light green
      case 'Summer':
        return 0x7a9e5d; // saturated green
      case 'Autumn':
        return 0xc78f4a; // golden orange
      case 'Winter':
      default:
        return 0xd9e2ec; // pale snow
    }
  }

  private frameForEntity(kind: EntityKind): string {
    return `entity/${kind}`;
  }

  /** Rebuild the visible set of tiles and entities each frame. */
  private render(): void {
    if (!this.initialized) return;
    const z = this.camera.state.zoom;
    const range = visibleTileRange(
      this.camera.state.x,
      this.camera.state.y,
      this.screenW,
      this.screenH,
      z,
    );

    const active = new Set<string>();

    // Floor tiles for visible chunks (culled to the viewport range).
    for (let ty = range.minTy; ty <= range.maxTy; ty++) {
      for (let tx = range.minTx; tx <= range.maxTx; tx++) {
        const tile = this.world.getTile(tx, ty);
        if (!tile) continue;
        const key = this.spriteKey(tx, ty, LAYER_FLOOR);
        active.add(key);
        let sprite = this.sprites.get(key);
        if (!sprite) {
          sprite = this.takeSprite();
          this.sprites.set(key, sprite);
          this.worldContainer.addChild(sprite);
        }
        sprite.texture = this.textureFor(this.frameForTile(tile));
        const { x, y } = this.camera.toScreen(tx, ty, tile.elevation);
        sprite.position.set(x, y);
        sprite.alpha = 1 - Math.min(tile.elevation * 0.35, 0.5);
        sprite.zIndex = depthKey(tx, ty, LAYER_FLOOR);
        sprite.tint = this.selected?.tx === tx && this.selected?.ty === ty ? 0xffff00 : this.seasonTint();
      }
    }

    // Cliff sides: where a tile is higher than an orthogonal neighbour.
    const sides: [number, number][] = [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ];
    for (let ty = range.minTy; ty <= range.maxTy; ty++) {
      for (let tx = range.minTx; tx <= range.maxTx; tx++) {
        const tile = this.world.getTile(tx, ty);
        if (!tile) continue;
        sides.forEach(([dx, dy], sideIdx) => {
          const nb = this.world.getTile(tx + dx, ty + dy);
          if (!nb || nb.terrain === 'water') return;
          if (!(tile.elevation > nb.elevation + 0.05)) return;
          const key = `cliff:${tx}:${ty}:${sideIdx}`;
          active.add(key);
          let sprite = this.sprites.get(key);
          if (!sprite) {
            sprite = this.takeSprite();
            this.sprites.set(key, sprite);
            this.worldContainer.addChild(sprite);
          }
          sprite.texture = this.textureFor('cliff/side');
          const { x, y } = this.camera.toScreen(tx, ty, tile.elevation);
          const offsetX = dx < 0 ? -TILE_WIDTH / 2 : dx > 0 ? TILE_WIDTH / 2 : 0;
          const offsetY = dy < 0 ? -TILE_HEIGHT / 2 : dy > 0 ? TILE_HEIGHT / 2 : 0;
          sprite.position.set(x + offsetX, y + offsetY - tile.elevation * TILE_HEIGHT);
          sprite.zIndex = depthKey(tx, ty, LAYER_FLOOR + 0.5);
          sprite.tint = 0xffffff;
        });
      }
    }

    // Entities: art when available, coloured placeholders otherwise.
    for (const e of this.entities) {
      if (e.tx < range.minTx - 1 || e.tx > range.maxTx + 1 || e.ty < range.minTy - 1 || e.ty > range.maxTy + 1) {
        continue;
      }
      const tile = this.world.getTile(e.tx, e.ty);
      if (!tile) continue;
      const key = this.spriteKey(e.tx, e.ty, LAYER_ENTITY, e.id);
      active.add(key);
      this.drawEntity(e, tile);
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
    this.drawOverlay(range);
  }

  private drawOverlay(range: { minTx: number; maxTx: number; minTy: number; maxTy: number }): void {
    const s = this.camera.state;
    const tile = this.selected ? this.world.getTile(this.selected.tx, this.selected.ty) : undefined;
    const artMode = this.artReady ? 'art' : 'placeholder';
    const lines = [
      'Hollowmere — isometric render (PixiJS v8)',
      `seed ${this.world.seed}  ${this.world.width}x${this.world.height}`,
      `art ${artMode}  season ${SEASONS[this.seasonIndex]}`,
      `camera (${s.x.toFixed(0)},${s.y.toFixed(0)}) zoom ${s.zoom}x`,
      `visible tiles ${range.minTx}..${range.maxTx} x ${range.minTy}..${range.maxTy}`,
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
