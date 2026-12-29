import * as PIXI from 'pixi.js';
import { glideCommand, isMover, type DrawCommand, type PlaceEntity } from '../frame.js';
import { MotionProbe, walkGlide } from '../interpolate.js';
import { spritePlacement, type Camera, type ScreenRect } from '../camera.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import { PlaceholderTally, StandInTally } from '../game-id.js';
import { TownFraming } from '../town-frame.js';
import { largestClearRect, measureLayout } from '../../ui/layout.js';
import type { Standing } from '../town-frame.js';

/** The biggest part of the canvas no HUD strip or open panel covers; null
 *  until the HUD strip has drawn (it is empty, so unmeasured, at first). */
function clearMap(camera: Camera): ScreenRect | null {
  if (typeof document === 'undefined') return { left: 0, top: 0, right: camera.width, bottom: camera.height };
  const boxes = measureLayout(document);
  if (!boxes.some((b) => b.id === 'hud')) return null;
  return largestClearRect(camera.width, camera.height, boxes);
}

/** Rebuilds the visible set of tiles and entities each frame, applying the
 *  draw commands from computeVisibleFrame() to pooled sprites. Villagers and
 *  animals glide between tick positions; the camera opens framing the town. */
export class FrameRenderSystem implements RendererSystem {
  readonly name = 'frame-render';
  private readonly glide = walkGlide();
  /** How far each drawn villager moves frame to frame (window.Hollowmere.motion()). */
  private readonly motion = new MotionProbe();
  private readonly framing = new TownFraming();
  /** The entities of the last frame, for drawnRects. */
  private entities: ReadonlyArray<PlaceEntity> = [];
  private readonly atlasTextures: Map<string, PIXI.Texture>;
  /** Live sprite per command key; `seen` is the last frame that drew it (a
   *  stamp instead of a per-frame Set of keys: less garbage per frame). */
  private sprites = new Map<string, SpriteEntry>();
  private frameNo = 0;
  private pool: PIXI.Sprite[] = [];
  /** Keys that glide this frame; one Set reused every frame (no garbage). */
  private readonly gliding = new Set<string>();
  // Sub-frame texture cache: art texture -> packed frame rect -> PIXI.Texture.
  // Avoids a new Texture, and a string key, every frame for animated sprites.
  private subFrameCache = new Map<PIXI.Texture, Map<number, PIXI.Texture>>();
  private readonly placeholders = new PlaceholderTally();
  private readonly standIns = new StandInTally();

  constructor(atlasTextures: Map<string, PIXI.Texture>) {
    this.atlasTextures = atlasTextures;
  }

  /** Whether the last frame drew every mover arrived on its tile. */
  get atRest(): boolean {
    return this.glide.atRest;
  }

  /** The renderer starts on the map centre; frame the town in the map the
   *  panels leave clear until the player takes the camera (town-frame.ts).
   *  Call before the frame's commands are laid out from the camera. */
  frameTown(ctx: RendererContext): void {
    this.framing.update(
      ctx.camera,
      ctx.entities,
      () => clearMap(ctx.camera),
      () => this.drawnVillagers(),
    );
  }

  /** Each villager where it was last drawn, which on a slow page is well short
   *  of its tile. */
  private drawnVillagers(): Standing[] {
    return this.glide
      .lastDrawn()
      .filter(({ key }) => key.includes(':villager:'))
      .map(({ x, y }) => ({ kind: 'villager', tx: x, ty: y }));
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    this.entities = ctx.entities;
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const zoom = ctx.camera.state.zoom;
    const frameNo = ++this.frameNo;
    const gliding = this.gliding;
    gliding.clear();
    this.placeholders.begin();
    this.standIns.begin();
    this.motion.begin(now);
    for (let command of commands) {
      if (isMover(command.entityKind)) {
        gliding.add(command.key);
        const p = this.glide.at(command.key, command.tx, command.ty, now, command.stepTicks);
        if (command.entityKind === 'villager') this.motion.see(command.key, p.x, p.y);
        if (p.x !== command.tx || p.y !== command.ty) command = glideCommand(command, p.x, p.y, zoom);
      }
      let entry = this.sprites.get(command.key);
      if (!entry) {
        entry = newEntry(this.takeSprite(), frameNo);
        this.sprites.set(command.key, entry);
        ctx.worldContainer.addChild(entry.sprite);
      }
      entry.seen = frameNo;
      applyCommand(entry, this.resolveTexture(ctx, command), command, zoom);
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
    this.motion.end();
    this.publishPlaceholders();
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
    const useArt = command.texture !== command.placeholder && ctx.art !== null && ctx.artReady;
    const art = useArt && ctx.art ? ctx.art.textureSync(command.texture) : null;
    if (art === null) {
      this.placeholders.hit(command.texture);
      return this.textureFor(command.placeholder);
    }
    if (ctx.art) this.standIns.drew(ctx.art, command.texture);

    const frame = command.frame;
    if (!frame) return art;
    let frames = this.subFrameCache.get(art);
    if (!frames) {
      frames = new Map();
      this.subFrameCache.set(art, frames);
    }
    const cacheKey = packFrame(frame);
    let tex = frames.get(cacheKey);
    if (!tex) {
      tex = new PIXI.Texture({
        source: art.source,
        frame: new PIXI.Rectangle(frame.x, frame.y, frame.w, frame.h),
      });
      frames.set(cacheKey, tex);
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
    w.Hollowmere.motion ??= () => this.motion.report();
    w.Hollowmere.motionReset ??= () => this.motion.reset();
    w.Hollowmere.drawnRects ??= (kinds: readonly string[]) => this.drawnRects(kinds);
  }

  /** How many entities of `kinds` the world has, and the screen rectangle of
   *  each one's sprite drawn last frame (off-screen ones are culled, so have
   *  none): what scripts/check-framing.mjs checks the panels against. */
  private drawnRects(kinds: readonly string[]): {
    total: number;
    rects: { kind: string; key: string; left: number; top: number; right: number; bottom: number }[];
  } {
    const rects = [];
    for (const [key, { sprite }] of this.sprites) {
      const kind = key.split(':')[1] ?? '';
      if (!kinds.includes(kind)) continue;
      rects.push({
        kind,
        key,
        left: sprite.x,
        top: sprite.y,
        right: sprite.x + sprite.width,
        bottom: sprite.y + sprite.height,
      });
    }
    const total = this.entities.filter((e) => kinds.includes(e.kind)).length;
    return { total, rects };
  }

  private takeSprite(): PIXI.Sprite {
    const s = this.pool.pop() ?? new PIXI.Sprite(this.textureFor('floor/grass'));
    return s;
  }

  private freeSprite(s: PIXI.Sprite): void {
    this.pool.push(s);
  }
}

/** A live sprite and what was last written to it. Most commands are the same
 *  as last frame (floor, trees, buildings under a still camera); comparing
 *  against these skips Pixi's setters, of which `tint` parses a colour on
 *  every write. Only this system writes these sprites. */
interface SpriteEntry {
  readonly sprite: PIXI.Sprite;
  seen: number;
  texture: PIXI.Texture | null;
  tint: number;
  alpha: number;
  /** The command and zoom the sprite was last placed by. Kept commands are
   *  read-only but for their tint (frame-cache.ts re-tints water in place). */
  command: DrawCommand | null;
  zoom: number;
}

function newEntry(sprite: PIXI.Sprite, frameNo: number): SpriteEntry {
  // NaN never equals a command's value: the first apply writes everything,
  // so a sprite back from the pool keeps nothing of its previous key.
  return { sprite, seen: frameNo, texture: null, tint: NaN, alpha: NaN, command: null, zoom: NaN };
}

/** Write a command to its sprite: texture, foot-pivot placement scaled by
 *  the integer zoom (textures are nearest-filtered, so pixels stay crisp),
 *  depth, tint and alpha; unchanged values are not rewritten. */
function applyCommand(entry: SpriteEntry, texture: PIXI.Texture, command: DrawCommand, zoom: number): void {
  const sprite = entry.sprite;
  if (entry.texture !== texture) {
    sprite.texture = texture;
    entry.texture = texture;
  }
  // The same command object as last frame (a still camera's floor,
  // frame-cache.ts) has the same place and depth; only its tint may change.
  if (entry.command !== command || entry.zoom !== zoom) {
    const p = spritePlacement(command.x, command.y, command.anchor, zoom);
    sprite.position.set(p.x, p.y);
    sprite.scale.set(p.scale);
    sprite.zIndex = command.zIndex;
    entry.command = command;
    entry.zoom = zoom;
  }
  if (entry.tint !== command.tint) {
    sprite.tint = command.tint;
    entry.tint = command.tint;
  }
  if (entry.alpha !== command.alpha) {
    sprite.alpha = command.alpha;
    entry.alpha = command.alpha;
  }
}

/** One number per source rectangle: 13 bits a field, 52 in all, exact in a
 *  double. Sheets are far below 8192 px, the largest texture WebGL promises. */
function packFrame(f: { x: number; y: number; w: number; h: number }): number {
  return ((f.x * 8192 + f.y) * 8192 + f.w) * 8192 + f.h;
}
