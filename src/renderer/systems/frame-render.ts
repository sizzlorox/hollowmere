import * as PIXI from 'pixi.js';
import { campFocus, glideCommand, type DrawCommand } from '../frame.js';
import { GLIDE_MS, Glide } from '../interpolate.js';
import { spritePlacement } from '../camera.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import { PlaceholderTally, StandInTally } from '../game-id.js';

/** Where the camp's ground opens on screen, as a share of the canvas height
 *  from the top: the chronicle and statistics panels dock over the bottom ~40%
 *  of the map, so the camp (whose tents rise above their ground tiles) sits in
 *  the clear map between the top bar and those panels, not against them. */
export const CAMP_SCREEN_Y = 0.4;

/** Rebuilds the visible set of tiles and entities each frame, applying the
 *  draw commands from computeVisibleFrame() to pooled sprites. Villagers and
 *  animals glide between tick positions; the camera starts on the camp. */
export class FrameRenderSystem implements RendererSystem {
  readonly name = 'frame-render';
  private readonly glide = new Glide(GLIDE_MS);
  private campFocused = false;
  private readonly atlasTextures: Map<string, PIXI.Texture>;
  /** Live sprite per command key; `seen` is the last frame that drew it (a
   *  stamp instead of a per-frame Set of keys: less garbage per frame). */
  private sprites = new Map<string, { sprite: PIXI.Sprite; seen: number }>();
  private frameNo = 0;
  private pool: PIXI.Sprite[] = [];
  // Sub-frame texture cache: (baseTexture uid, frame) -> PIXI.Texture. Avoids
  // allocating a new Texture every frame for animated sprites.
  private subFrameCache = new Map<string, PIXI.Texture>();
  private readonly placeholders = new PlaceholderTally();
  private readonly standIns = new StandInTally();

  constructor(atlasTextures: Map<string, PIXI.Texture>) {
    this.atlasTextures = atlasTextures;
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    this.focusOnCampOnce(ctx);
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const zoom = ctx.camera.state.zoom;
    const frameNo = ++this.frameNo;
    const gliding = new Set<string>();
    this.placeholders.begin();
    this.standIns.begin();
    for (let command of commands) {
      if (command.entityKind === 'villager' || command.entityKind === 'animal') {
        gliding.add(command.key);
        const p = this.glide.at(command.key, command.tx, command.ty, now);
        if (p.x !== command.tx || p.y !== command.ty) command = glideCommand(command, p.x, p.y, zoom);
      }
      let entry = this.sprites.get(command.key);
      if (!entry) {
        entry = { sprite: this.takeSprite(), seen: frameNo };
        this.sprites.set(command.key, entry);
        ctx.worldContainer.addChild(entry.sprite);
      }
      entry.seen = frameNo;
      const sprite = entry.sprite;
      sprite.texture = this.resolveTexture(ctx, command);
      this.placeSprite(sprite, command.x, command.y, command.anchor, zoom);
      sprite.zIndex = command.zIndex;
      sprite.tint = command.tint;
      sprite.alpha = command.alpha;
    }

    // Return sprites that fell out of view to the pool.
    for (const [key, entry] of this.sprites) {
      if (entry.seen !== frameNo) {
        ctx.worldContainer.removeChild(entry.sprite);
        this.freeSprite(entry.sprite);
        this.sprites.delete(key);
      }
    }
    this.glide.prune(gliding);
    this.publishPlaceholders();
  }

  /** The renderer starts on the map centre; once the sim has placed the camp,
   *  move the camera there (one time only, so it never fights the player). */
  private focusOnCampOnce(ctx: RendererContext): void {
    if (this.campFocused) return;
    const camp = campFocus(ctx.entities);
    if (!camp) return;
    const { camera } = ctx;
    camera.focusAt(camp.x, camp.y, camera.width / 2, Math.round(camera.height * CAMP_SCREEN_Y));
    this.campFocused = true;
  }

  private textureFor(name: string): PIXI.Texture {
    const tex = this.atlasTextures.get(name);
    if (!tex) {
      throw new Error(`renderer: missing atlas texture ${name}`);
    }
    return tex;
  }

  /** Resolve a command's texture: PixelLab art when available, else the
   *  placeholder atlas frame (counted in the placeholder tally). Sub-frame
   *  (animated) textures are cached so a new PIXI.Texture is not allocated
   *  every frame. */
  private resolveTexture(ctx: RendererContext, command: DrawCommand): PIXI.Texture {
    const useArt =
      command.texture !== command.placeholder &&
      ctx.art !== null &&
      ctx.artReady;
    const art = useArt && ctx.art ? ctx.art.textureSync(command.texture) : null;
    if (art === null) {
      this.placeholders.hit();
      return this.textureFor(command.placeholder);
    }
    if (ctx.art) this.standIns.drew(ctx.art, command.texture);

    const frame = command.frame;
    if (!frame) return art;
    const cacheKey = `${art.source.uid}:${frame.x},${frame.y},${frame.w},${frame.h}`;
    let tex = this.subFrameCache.get(cacheKey);
    if (!tex) {
      tex = new PIXI.Texture({
        source: art.source,
        frame: new PIXI.Rectangle(frame.x, frame.y, frame.w, frame.h),
      });
      this.subFrameCache.set(cacheKey, tex);
    }
    return tex;
  }

  /** Publish this frame's placeholder and stand-in counts on window.Hollowmere. */
  private publishPlaceholders(): void {
    if (typeof window === 'undefined') return;
    const w = window as unknown as { Hollowmere?: Record<string, unknown> };
    w.Hollowmere ??= {};
    this.placeholders.publish(w.Hollowmere);
    this.standIns.publish(w.Hollowmere);
  }

  private takeSprite(): PIXI.Sprite {
    const s = this.pool.pop() ?? new PIXI.Sprite(this.textureFor('floor/grass'));
    return s;
  }

  private freeSprite(s: PIXI.Sprite): void {
    this.pool.push(s);
  }

  /** Position a sprite so its foot-pivot anchor sits on the tile's foot, scaled
   *  by the integer zoom (textures are nearest-filtered, so pixels stay crisp). */
  private placeSprite(sprite: PIXI.Sprite, x: number, y: number, anchor: [number, number], zoom: number): void {
    const p = spritePlacement(x, y, anchor, zoom);
    sprite.position.set(p.x, p.y);
    sprite.scale.set(p.scale);
  }
}
