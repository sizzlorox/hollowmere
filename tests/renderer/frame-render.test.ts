import { describe, it, expect } from 'vitest';
import * as PIXI from 'pixi.js';
import { FrameRenderSystem } from '../../src/renderer/systems/frame-render.js';
import type { DrawCommand } from '../../src/renderer/frame.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';

/** A floor command at tile (tx, 0), drawn with the placeholder atlas frame. */
function floor(tx: number): DrawCommand {
  return {
    key: `floor:${tx}:0`,
    layer: 0,
    tx,
    ty: 0,
    x: tx * 32,
    y: 0,
    zIndex: tx,
    texture: 'floor/grass',
    placeholder: 'floor/grass',
    frame: null,
    anchor: [0, 0],
    tint: 0xffffff,
    alpha: 1,
    kind: 'floor',
  };
}

function fakeCtx(): RendererContext {
  return {
    worldContainer: new PIXI.Container(),
    camera: { state: { x: 0, y: 0, zoom: 1 }, width: 800, height: 600, focusAt: () => {}, halfZoomWhen: () => {} },
    entities: [],
    art: null,
    artReady: false,
  } as unknown as RendererContext;
}

/** Every sprite drawn under the world container, at any depth (the floor
 *  has a layer of its own). */
function drawn(ctx: RendererContext): PIXI.Sprite[] {
  const out: PIXI.Sprite[] = [];
  const walk = (c: PIXI.Container): void => {
    for (const child of c.children) {
      if (child instanceof PIXI.Sprite) out.push(child);
      else walk(child);
    }
  };
  walk(ctx.worldContainer);
  return out;
}

/** A villager command at tile (tx, ty), drawn with the placeholder atlas frame. */
function villager(id: number, tx: number, ty: number, zIndex: number): DrawCommand {
  return {
    ...floor(tx),
    key: `1:villager:${id}`,
    layer: 1,
    ty,
    zIndex,
    texture: 'villager/adult',
    placeholder: 'villager/adult',
    kind: 'entity',
    id,
    entityKind: 'villager',
  };
}

describe('FrameRenderSystem render groups', () => {
  it('draws floor and entities as direct children of the world, in its one render group', () => {
    // A render group of its own for the floor saved Pixi's per-frame rebuild
    // on hardware GL, but its in-place water re-tint every frame stalled
    // SwiftShader: software GL p1 fell from 6-16 fps to 4 (docs/devlog/41-p1-entity-state.md).
    const system = new FrameRenderSystem(
      new Map([
        ['floor/grass', new PIXI.Texture()],
        ['villager/adult', new PIXI.Texture()],
      ]),
    );
    const ctx = fakeCtx();
    system.onFrame(ctx, [floor(1), floor(2), villager(7, 1, 0, 1e9)]);
    expect(ctx.worldContainer.children).toHaveLength(3);
    expect(ctx.worldContainer.children.every((c) => c instanceof PIXI.Sprite && !c.isRenderGroup)).toBe(true);
  });
});

describe('FrameRenderSystem sprite pool', () => {
  it('keeps one sprite per drawn key, reuses it next frame, and drops sprites that left view', () => {
    const system = new FrameRenderSystem(new Map([['floor/grass', new PIXI.Texture()]]));
    const ctx = fakeCtx();
    const children = () => drawn(ctx);

    system.onFrame(ctx, [floor(1), floor(2)]);
    expect(children()).toHaveLength(2);
    const second = children().find((s) => s.position.x === 64);
    expect(second).toBeDefined();

    system.onFrame(ctx, [floor(2), floor(3)]);
    expect(children()).toHaveLength(2);
    // Tile 2 kept its sprite across frames; tile 1's went back to the pool.
    expect(children()).toContain(second);
    expect(
      children()
        .map((s) => s.position.x)
        .sort((a, b) => a - b),
    ).toEqual([64, 96]);

    system.onFrame(ctx, []);
    expect(children()).toHaveLength(0);

    // The pooled sprites come back for new keys.
    system.onFrame(ctx, [floor(5)]);
    expect(children()).toHaveLength(1);
  });
});

describe('FrameRenderSystem steady frames', () => {
  /** Count writes to `prop` on every sprite (Pixi sprites inherit the accessor). */
  function countWrites(prop: 'tint' | 'texture'): { count: () => number; restore: () => void } {
    let owner: object | null = PIXI.Sprite.prototype;
    while (owner && !Object.getOwnPropertyDescriptor(owner, prop)) owner = Object.getPrototypeOf(owner);
    if (!owner) throw new Error(`no ${prop} accessor on PIXI.Sprite`);
    const desc = Object.getOwnPropertyDescriptor(owner, prop)!;
    let n = 0;
    Object.defineProperty(owner, prop, {
      ...desc,
      set(this: PIXI.Sprite, v: unknown) {
        n++;
        desc.set!.call(this, v);
      },
    });
    return { count: () => n, restore: () => Object.defineProperty(owner!, prop, desc) };
  }

  it('does not rewrite tint or texture of a sprite whose command did not change', () => {
    const system = new FrameRenderSystem(
      new Map([
        ['floor/grass', new PIXI.Texture()],
        ['floor/sand', new PIXI.Texture()],
      ]),
    );
    const ctx = fakeCtx();
    const tints = countWrites('tint');
    const textures = countWrites('texture');
    try {
      system.onFrame(ctx, [floor(1), floor(2)]);
      const tintAfterFirst = tints.count();
      const textureAfterFirst = textures.count();
      expect(tintAfterFirst).toBeGreaterThan(0); // the spies see the writes
      // The same commands again (fresh objects, as every frame builds them).
      system.onFrame(ctx, [floor(1), floor(2)]);
      expect(tints.count()).toBe(tintAfterFirst);
      expect(textures.count()).toBe(textureAfterFirst);

      // A changed tint and texture are still applied.
      const sand = { ...floor(2), texture: 'floor/sand', placeholder: 'floor/sand', tint: 0xffff00 };
      system.onFrame(ctx, [floor(1), sand]);
      const tile2 = drawn(ctx).find((s) => s.position.x === 64)!;
      expect(tile2.tint).toBe(0xffff00);
      expect(tile2.texture).toBe(system['atlasTextures'].get('floor/sand'));
      expect(tints.count()).toBe(tintAfterFirst + 1);
    } finally {
      tints.restore();
      textures.restore();
    }
  });

  it("leaves a sprite alone when its command is last frame's object, but still takes its new tint", () => {
    const system = new FrameRenderSystem(new Map([['floor/grass', new PIXI.Texture()]]));
    const ctx = fakeCtx();
    // A still camera hands over the same floor command objects (frame-cache.ts),
    // re-tinting the water ones in place.
    const kept = [floor(1), floor(2)];
    system.onFrame(ctx, kept);
    const sprites = drawn(ctx);
    let placed = 0;
    for (const s of sprites) {
      const set = s.position.set.bind(s.position);
      s.position.set = (x?: number, y?: number) => {
        placed++;
        return set(x, y);
      };
    }
    kept[1].tint = 0x3366ff;
    system.onFrame(ctx, kept);
    expect(placed).toBe(0);
    expect(drawn(ctx).find((s) => s.position.x === 64)!.tint).toBe(0x3366ff);
    // A new command object for the same key is placed again: it may have moved.
    system.onFrame(ctx, [kept[0], { ...kept[1], x: kept[1].x + 32 }]);
    expect(placed).toBe(1);
    expect(drawn(ctx).some((s) => s.position.x === 96)).toBe(true);
  });

  it("gives a pooled sprite reused for another key that key's tint, alpha and texture", () => {
    const sandTex = new PIXI.Texture();
    const system = new FrameRenderSystem(
      new Map([
        ['floor/grass', new PIXI.Texture()],
        ['floor/sand', sandTex],
      ]),
    );
    const ctx = fakeCtx();
    const odd = { ...floor(1), texture: 'floor/sand', placeholder: 'floor/sand', tint: 0x123456, alpha: 0.5 };
    system.onFrame(ctx, [odd]);
    system.onFrame(ctx, []); // back to the pool
    system.onFrame(ctx, [floor(4)]);
    const all = drawn(ctx);
    expect(all).toHaveLength(1);
    const [s] = all;
    expect(s.tint).toBe(0xffffff);
    expect(s.alpha).toBe(1);
    expect(s.texture).not.toBe(sandTex);
  });
});
