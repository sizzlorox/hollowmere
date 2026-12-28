/** Effect art (fire, smoke) on Pixi sprites: which frame of a one-row strip
 *  goes where, and the sub-frame textures behind it. */
import * as PIXI from 'pixi.js';
import type { AssetEntry } from '../art.js';
import type { RendererContext } from '../Renderer.js';

/** One effect sprite to draw: which frame of the art's sheet, whose `anchor`
 *  pixel lands on (x, y) in screen px. */
export interface EffectSprite {
  gameId: string;
  x: number;
  y: number;
  frame: { x: number; y: number; w: number; h: number };
  anchor: [number, number];
  alpha: number;
  /** Colour multiplied into the art; absent: the art's own colours. */
  tint?: number;
}

/** Sheet rectangle of frame `f` of a one-row effect strip. */
export function stripFrame(entry: AssetEntry, f: number): EffectSprite['frame'] {
  const { frameWidth: w, frameHeight: h, frameCount } = entry.frameData;
  const i = Math.max(0, Math.min(Math.max(1, frameCount) - 1, f));
  return { x: i * w, y: 0, w, h };
}

/** Puts effect sprites on Pixi sprites, making each sub-frame texture once. */
export class EffectPainter {
  /** Sub-frame textures by `<gameId>:<frame x>,<frame y>`. */
  private readonly frames = new Map<string, PIXI.Texture>();

  /** Show `s` on `sprite` at the camera zoom, or hide it when there is none. */
  place(ctx: RendererContext, sprite: PIXI.Sprite, s: EffectSprite | undefined, zoom: number): void {
    sprite.visible = s !== undefined;
    if (!s) return;
    sprite.texture = this.texture(ctx, s);
    sprite.scale.set(zoom);
    sprite.position.set(Math.round(s.x - s.anchor[0] * zoom), Math.round(s.y - s.anchor[1] * zoom));
    sprite.alpha = s.alpha;
    sprite.tint = s.tint ?? 0xffffff;
  }

  private texture(ctx: RendererContext, s: EffectSprite): PIXI.Texture {
    const k = `${s.gameId}:${s.frame.x},${s.frame.y}`;
    let t = this.frames.get(k);
    if (!t) {
      const sheet = ctx.art!.textureSync(s.gameId)!;
      t = new PIXI.Texture({
        source: sheet.source,
        frame: new PIXI.Rectangle(s.frame.x, s.frame.y, s.frame.w, s.frame.h),
      });
      this.frames.set(k, t);
    }
    return t;
  }

  destroy(): void {
    for (const t of this.frames.values()) t.destroy(false);
    this.frames.clear();
  }
}
