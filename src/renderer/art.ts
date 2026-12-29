/**
 * PixelLab art manifest bridge for the Hollowmere isometric renderer.
 *
 * Loads the art manifest (the contract mapping game ids to PixelLab ids,
 * files, foot-pivot anchors and frame data): assets/manifest.json holds the
 * conventions and style lock, and each piece of art registers its entries in
 * its own assets/manifest.d/<piece>.json fragment. Resolves textures and computes
 * source rectangles for directional / animated sprites.
 *
 * Which key an entity draws is decided by the convention in game-id.ts; this
 * module turns that key into a source rectangle (direction row, animation
 * frame) and a foot anchor. Where no key resolves, the renderer draws its
 * coloured isometric placeholder: the renderer never throws when art is
 * missing.
 */

import * as PIXI from 'pixi.js';
import { composeManifest, type ManifestFragment } from '../../scripts/manifest-compose.js';
import { buildingFootprint } from './atlas.js';
import {
  actionAnimation,
  animalAnimation,
  entitySubject,
  gameIdOf,
  resolveGameId,
  type ArtSubject,
  type VillagerAnimation,
} from './game-id.js';
import type { PlaceEntity } from './frame.js';
import { TILE_HEIGHT, TILE_WIDTH } from './iso.js';
import { bundledManifestFragments } from './manifest-fragments.js';

export interface AnimationDef {
  framesPerDirection: number;
  fps: number;
  directionRows?: boolean; // true: each direction is a row of frames
}

export interface FrameData {
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  directions: number; // 1 or 8
  seasons: number; // 1 or 4
  animations: Record<string, AnimationDef>;
  /** Direction name of each sheet row, e.g. ['south', 'south-west', ...]. */
  directionOrder?: string[];
}

/** Provenance of a generated asset; checked by `npm run validate-art`. */
export interface PixelLabSource {
  tool: string; // PixelLab tool that made it, e.g. 'create_isometric_tile'
  id: string; // real PixelLab job/asset UUID
  params: Record<string, unknown>; // generation parameters, for regeneration
}

export interface AssetEntry {
  pixellab: PixelLabSource;
  file: string;
  anchor: [number, number]; // foot pivot in pixels from the frame top-left
  /** Houses: chimney top in pixels from the frame top-left, where hearth
   *  smoke starts (src/renderer/systems/effects.ts). */
  chimney?: [number, number];
  /** Kilns: how many top rows of the picture hold nothing but smoke PixelLab
   *  painted there. A painted plume never moves, so these rows are not drawn
   *  (loadTexture) and live smoke rises from `chimney` instead. */
  paintedSmokeRows?: number;
  /** Flat plots (the field marker): centre of the ground diamond in pixels
   *  from the frame top-left, where the crop lies (frame-entities.ts). */
  groundCentre?: [number, number];
  frameData: FrameData;
  /** Made without a paid generation, in place of one (scripts/stand-ins.js);
   *  standInReason says how and what real art it waits for. */
  standIn?: true;
  standInReason?: string;
  category?: string;
  season?: string;
  stage?: string;
  variants?: string[];
}

/** The one style reference image every later PixelLab call is anchored to. */
export interface StyleReference {
  file: string; // e.g. 'assets/style/reference.png'
  width: number;
  height: number;
  pixellab: PixelLabSource; // params.palette equals the locked palette
}

export interface Manifest {
  version: number;
  // Conventions plus the style lock, checked by `npm run validate-art`.
  style: {
    view: string;
    tileSize: [number, number];
    anchor: 'foot';
    palette: string; // path to assets/style/palette.json ({ colors: hex[] })
    reference: StyleReference;
    verticalSlice?: Record<string, string[]>;
  };
  seasons: string[];
  assets: Record<string, AssetEntry>;
}

export interface FrameRequest {
  gameId: string;
  direction?: number; // 0..7 (0 = south, clockwise)
  frame?: number; // frame within the animation
  action?: string; // e.g. 'walk' | 'idle' | 'carry' | 'chop' | ...
  elapsedMs?: number; // for animated sprites
}

export interface FrameResult {
  texture: PIXI.Texture | null; // null => use placeholder
  frame: PIXI.Rectangle | null; // source rectangle; null => whole texture
  anchor: [number, number]; // foot pivot
  frameIndex: number;
}

/**
 * Pure frame-rectangle math for a sprite sheet. Directions are rows, frames
 * within a direction are columns, so sprite index = direction * framesPerDir +
 * frameWithinDir. Returns null for a single-frame asset (whole texture).
 */
export function frameRect(fd: FrameData, direction = 0, frame = 0): PIXI.Rectangle | null {
  if (fd.frameCount <= 1) return null;
  const dirs = Math.max(1, fd.directions);
  const framesPerDir = Math.max(1, Math.floor(fd.frameCount / dirs));
  const d = Math.max(0, Math.min(dirs - 1, Math.floor(direction)));
  const f = Math.max(0, Math.min(framesPerDir - 1, Math.floor(frame)));
  return new PIXI.Rectangle(f * fd.frameWidth, d * fd.frameHeight, fd.frameWidth, fd.frameHeight);
}

/**
 * Resolve an animated frame from an action definition and elapsed time.
 */
export function animationFrame(
  fd: FrameData,
  action: string,
  direction = 0,
  elapsedMs = 0,
): { rect: PIXI.Rectangle | null; frameIndex: number } | null {
  const def = fd.animations?.[action];
  if (!def) return null;
  const framesPerDir = Math.max(1, def.framesPerDirection);
  const frameIndex = Math.floor((elapsedMs / 1000) * def.fps) % framesPerDir;
  return { rect: frameRect(fd, direction, frameIndex), frameIndex };
}

/** Game direction names: index = PlaceEntity.direction (0 = screen south,
 *  clockwise), as computed from movement by worker render-state directionOf. */
export const GAME_DIRECTIONS = [
  'south',
  'south-west',
  'west',
  'north-west',
  'north',
  'north-east',
  'east',
  'south-east',
] as const;

/** The sheet row that draws game direction `direction`: the row whose
 *  directionOrder name matches, else the index itself; 0 for 1-dir sheets. */
export function directionRow(fd: FrameData, direction: number): number {
  if (fd.directions <= 1) return 0;
  const d = ((Math.floor(direction) % 8) + 8) % 8;
  const row = fd.directionOrder?.indexOf(GAME_DIRECTIONS[d]) ?? -1;
  return row >= 0 ? row : Math.min(d, fd.directions - 1);
}

/**
 * Sprite pivot for a manifest foot anchor, relative to a draw command's
 * (x, y): the tile's top-left, so the tile centre is half a tile right and
 * down. The foot lands on the centre of the entity's footprint (the tile
 * centre for 1x1; for a w x h building, the middle of its ground diamond).
 */
export function footAnchor(anchor: readonly [number, number], footprint = { w: 1, h: 1 }): [number, number] {
  const offX = (footprint.w - 1 - (footprint.h - 1)) * (TILE_WIDTH / 4);
  const offY = (footprint.w - 1 + (footprint.h - 1)) * (TILE_HEIGHT / 4);
  return [anchor[0] - TILE_WIDTH / 2 - offX, anchor[1] - TILE_HEIGHT / 2 - offY];
}

/** The animation a villager plays: carry (or walk) while it moved since the
 *  last sim state or is still on a slow step, else its plan action's pose
 *  (game-id actionAnimation). */
export function villagerAnimation(e: PlaceEntity): VillagerAnimation {
  const moved = (e.prevTx !== undefined && e.prevTx !== e.tx) || (e.prevTy !== undefined && e.prevTy !== e.ty);
  if (moved || e.stepTicks !== undefined) return e.carrying ? 'carry' : 'walk';
  return actionAnimation(e.action, e.work);
}

/** What the pure frame compute needs from the manifest. */
export interface ArtLookup {
  entry(gameId: string): AssetEntry | null;
}

/** Resolved art for one sprite: manifest key, source rect, pivot. */
export interface SpriteArt {
  gameId: string;
  frame: { x: number; y: number; w: number; h: number } | null;
  anchor: [number, number];
}

/** Offsets each entity's animation clock so a crowd does not move in step. */
const PHASE_MS_PER_ID = 137;

/** Resolved manifest key per subject key, per manifest. Manifest entries never
 *  change, and building the fallback chain for every entity every frame was
 *  a visible share of the frame. */
const RESOLVED = new WeakMap<ArtLookup, Map<string, string | null>>();

function resolveCached(art: ArtLookup, subject: ArtSubject): string | null {
  let byKey = RESOLVED.get(art);
  if (!byKey) {
    byKey = new Map();
    RESOLVED.set(art, byKey);
  }
  const key = gameIdOf(subject);
  let gameId = byKey.get(key);
  if (gameId === undefined) {
    gameId = resolveGameId((k) => art.entry(k) !== null, subject);
    byKey.set(key, gameId);
  }
  return gameId;
}

function spriteArt(
  art: ArtLookup,
  subject: ArtSubject,
  direction: number,
  action: string,
  elapsedMs: number,
  footprint?: { w: number; h: number },
): SpriteArt | null {
  const gameId = resolveCached(art, subject);
  if (gameId === null) return null;
  const entry = art.entry(gameId)!;
  const row = directionRow(entry.frameData, direction);
  const animated = animationFrame(entry.frameData, action, row, elapsedMs);
  const rect = animated ? animated.rect : frameRect(entry.frameData, row, 0);
  return {
    gameId,
    frame: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
    anchor: footAnchor(entry.anchor, footprint),
  };
}

/** The animation the renderer plays for a placed entity: a villager's pose
 *  (villagerAnimation), an animal's walk or idle for its sim behaviour, else
 *  the entity's own action. */
export function entityAnimation(e: PlaceEntity): string {
  return e.kind === 'villager' ? villagerAnimation(e) : e.kind === 'animal' ? animalAnimation(e.action) : e.action;
}

/** Art for a placed entity, or null to draw its placeholder. */
export function entityArt(art: ArtLookup, e: PlaceEntity, renderTimeMs: number): SpriteArt | null {
  const action = entityAnimation(e);
  const footprint = e.kind === 'building' ? buildingFootprint(e.buildingType) : undefined;
  return spriteArt(
    art,
    entitySubject(e, action),
    e.direction,
    action,
    renderTimeMs + e.id * PHASE_MS_PER_ID,
    footprint,
  );
}

/** True when entityArt(art, e, t) for an entity drawn with manifest key
 *  `gameId` changes with t: its animation has more than one frame
 *  (animationFrame). Otherwise one entityArt per entity serves every frame. */
export function entityArtAnimates(art: ArtLookup, e: PlaceEntity, gameId: string): boolean {
  const def = art.entry(gameId)?.frameData.animations?.[entityAnimation(e)];
  return def !== undefined && def.framesPerDirection > 1;
}

/** Art for a terrain tile in a season, or null to draw its placeholder. */
export function terrainArt(art: ArtLookup, terrain: string, season: string): SpriteArt | null {
  return spriteArt(art, { kind: 'terrain', type: terrain, season }, 0, '', 0);
}

/** `texture` with its top `rows` rows left empty: a trim, so its size and
 *  every pixel position measured on the picture stay as they were. */
export function withoutTopRows(texture: PIXI.Texture, rows: number): PIXI.Texture {
  if (rows <= 0) return texture;
  const { width, height } = texture;
  const kept = new PIXI.Rectangle(0, rows, width, height - rows);
  return new PIXI.Texture({
    source: texture.source,
    frame: kept,
    orig: new PIXI.Rectangle(0, 0, width, height),
    trim: kept.clone(),
  });
}

/**
 * Manifest-backed art resolver. Texture loading is lazy and cached by default:
 * the first texture() call for a key loads it (first miss) and the result is
 * shared; a missing or unloadable file yields null so the caller can fall back
 * to placeholders. Use preloadAll() to eagerly load every manifest key up front
 * through the same cached path (no double loads).
 */
export class ArtManifest {
  private readonly manifest: Manifest;
  private readonly textures = new Map<string, PIXI.Texture | null>();
  private readonly loads = new Map<string, Promise<PIXI.Texture | null>>();

  constructor(manifest: Manifest) {
    this.manifest = manifest;
  }

  get seasons(): string[] {
    return this.manifest.seasons;
  }

  entry(gameId: string): AssetEntry | null {
    return this.manifest.assets[gameId] ?? null;
  }

  /** All asset keys, useful for deciding what to preload. */
  keys(): string[] {
    return Object.keys(this.manifest.assets);
  }

  /**
   * Load a texture for a game id. Resolves null when the file is absent or
   * fails to load (placeholder fallback). Results are cached.
   */
  async texture(gameId: string): Promise<PIXI.Texture | null> {
    const cached = this.textures.get(gameId);
    if (cached !== undefined) return cached;
    let promise = this.loads.get(gameId);
    if (!promise) {
      promise = this.loadTexture(gameId);
      this.loads.set(gameId, promise);
    }
    const tex = await promise;
    this.textures.set(gameId, tex);
    return tex;
  }

  /**
   * Synchronous texture lookup for already-preloaded ids. Returns null when the
   * texture has not been loaded yet (caller falls back to placeholder).
   */
  textureSync(gameId: string): PIXI.Texture | null {
    return this.textures.get(gameId) ?? null;
  }

  /** Whether any picture has loaded; false after a preload means there is
   *  nothing to draw but placeholders. */
  get hasTextures(): boolean {
    return [...this.textures.values()].some((t) => t !== null);
  }

  /**
   * Eagerly load every manifest key up front, reusing the cached lazy
   * texture() path so results are shared and there are no double loads.
   * Resolves even when every asset file is missing; missing keys cache null
   * so textureSync() returns null for them (placeholder fallback).
   */
  async preloadAll(): Promise<void> {
    await Promise.all(this.keys().map((gameId) => this.texture(gameId)));
  }

  private async loadTexture(gameId: string): Promise<PIXI.Texture | null> {
    const entry = this.entry(gameId);
    if (!entry) return null;
    try {
      // Pixi v8 loads URLs through Assets (Texture.from only reads its cache).
      // Crisp pixel art at every integer zoom: nearest-neighbour filtering.
      const texture = (await PIXI.Assets.load(entry.file)) as PIXI.Texture;
      texture.source.scaleMode = 'nearest';
      // At HALF_ZOOM, blend 2x2 pixels instead of dropping three of the four.
      // Not the floor: its blended diamond edges would show as seams.
      if (!gameId.startsWith('terrain/')) texture.source.style.minFilter = 'linear';
      return withoutTopRows(texture, entry.paintedSmokeRows ?? 0);
    } catch {
      return null;
    }
  }

  /**
   * Resolve a frame request to a texture + source rectangle + foot-pivot anchor.
   * texture === null signals "draw the placeholder instead".
   */
  async resolve(req: FrameRequest): Promise<FrameResult> {
    const entry = this.entry(req.gameId);
    if (!entry) return { texture: null, frame: null, anchor: [0, 0], frameIndex: 0 };
    const anchor = entry.anchor;
    let texture = await this.texture(req.gameId);
    let frame: PIXI.Rectangle | null = null;
    let frameIndex = 0;

    if (req.action && entry.frameData.animations?.[req.action]) {
      const resolved = animationFrame(entry.frameData, req.action, req.direction ?? 0, req.elapsedMs ?? 0);
      if (resolved) {
        frame = resolved.rect;
        frameIndex = resolved.frameIndex;
      }
    } else if (req.direction !== undefined || req.frame !== undefined) {
      frame = frameRect(entry.frameData, req.direction ?? 0, req.frame ?? 0);
    }

    return { texture, frame, anchor, frameIndex };
  }
}

/**
 * Load the manifest: the conventions in assets/manifest.json composed with
 * every registered fragment (default: the assets/manifest.d/*.json files
 * bundled with the app). Throws on a missing/invalid file or a registry
 * conflict, such as one key registered by two fragments.
 */
export async function loadManifest(
  manifestPath = 'assets/manifest.json',
  fragments: ManifestFragment[] = bundledManifestFragments(),
): Promise<Manifest> {
  const response = await fetch(manifestPath);
  if (!response.ok) {
    throw new Error(`art manifest: ${response.status} ${response.statusText} for ${manifestPath}`);
  }
  const root: unknown = await response.json();
  const { manifest, errors } = composeManifest(root, fragments);
  if (errors.length > 0) throw new Error(`art manifest: ${errors.join('; ')}`);
  if (manifest.version !== 1) throw new Error(`art manifest: malformed manifest at ${manifestPath}`);
  return manifest as Manifest;
}
