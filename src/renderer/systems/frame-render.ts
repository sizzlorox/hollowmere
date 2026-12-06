import * as PIXI from 'pixi.js';
import { campFocus, glideCommand, type DrawCommand } from '../frame.js';
import { Glide } from '../interpolate.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** How long one villager/animal step takes to draw: about one sim tick
 *  interval (sim-client posts a tick every 300 ms). */
const GLIDE_MS = 300;

/** Rebuilds the visible set of tiles and entities each frame, applying the
 *  draw commands from computeVisibleFrame() to pooled sprites. Villagers and
 *  animals glide between tick positions; the camera starts on the camp. */
export class FrameRenderSystem implements RendererSystem {
  readonly name = 'frame-render';
  private readonly glide = new Glide(GLIDE_MS);
  private campFocused = false;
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
    this.focusOnCampOnce(ctx);
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const zoom = ctx.camera.state.zoom;
    const active = new Set<string>();
    const gliding = new Set<string>();
    for (let command of commands) {
      active.add(command.key);
      if (command.entityKind === 'villager' || command.entityKind === 'animal') {
        gliding.add(command.key);
        const p = this.glide.at(command.key, command.tx, command.ty, now);
        if (p.x !== command.tx || p.y !== command.ty) command = glideCommand(command, p.x, p.y, zoom);
      }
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
    this.glide.prune(gliding);
  }

  /** The renderer starts on the map centre; once the sim has placed the camp,
   *  move the camera there (one time only, so it never fights the player). */
  private focusOnCampOnce(ctx: RendererContext): void {
    if (this.campFocused) return;
    const camp = campFocus(ctx.entities);
    if (!camp) return;
    ctx.camera.focus(camp.x, camp.y);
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
