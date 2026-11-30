import * as PIXI from 'pixi.js';
import type { DrawCommand } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** Rebuilds the visible set of tiles and entities each frame, applying the
 *  draw commands from computeVisibleFrame() to pooled sprites. */
export class FrameRenderSystem implements RendererSystem {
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
