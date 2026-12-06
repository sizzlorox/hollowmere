/**
 * PixelLab art manifest bridge for the Hollowmere isometric renderer.
 *
 * Loads the art manifest (the contract mapping game ids to PixelLab ids,
 * files, foot-pivot anchors and frame data): assets/manifest.json holds the
 * conventions and style lock, and each piece of art registers its entries in
 * its own assets/manifest.d/<piece>.json fragment. Resolves textures and computes
 * source rectangles for directional / animated sprites.
 *
 * Until PixelLab art files exist, every resolver returns null and the renderer
 * keeps drawing its coloured isometric placeholders. The renderer never throws
 * when art is missing: placeholder is the deliberate fallback.
 */

import * as PIXI from 'pixi.js';
import { composeManifest, type ManifestFragment } from '../../scripts/manifest-compose.js';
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
  frameData: FrameData;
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
    return (this.manifest.assets[gameId] ?? null);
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
      // Crisp pixel art: nearest-neighbour filtering, no premultiply alpha.
      const texture = await PIXI.Texture.from(entry.file);
      texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
      return texture;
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
