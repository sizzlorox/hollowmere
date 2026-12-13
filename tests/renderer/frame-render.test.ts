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
    camera: { state: { x: 0, y: 0, zoom: 1 }, width: 800, height: 600, focusAt: () => {} },
    entities: [],
    art: null,
    artReady: false,
  } as unknown as RendererContext;
}

describe('FrameRenderSystem sprite pool', () => {
  it('keeps one sprite per drawn key, reuses it next frame, and drops sprites that left view', () => {
    const system = new FrameRenderSystem(new Map([['floor/grass', new PIXI.Texture()]]));
    const ctx = fakeCtx();
    const children = () => ctx.worldContainer.children as PIXI.Sprite[];

    system.onFrame(ctx, [floor(1), floor(2)]);
    expect(children()).toHaveLength(2);
    const second = children().find((s) => s.position.x === 64);
    expect(second).toBeDefined();

    system.onFrame(ctx, [floor(2), floor(3)]);
    expect(children()).toHaveLength(2);
    // Tile 2 kept its sprite across frames; tile 1's went back to the pool.
    expect(children()).toContain(second);
    expect(children().map((s) => s.position.x).sort((a, b) => a - b)).toEqual([64, 96]);

    system.onFrame(ctx, []);
    expect(children()).toHaveLength(0);

    // The pooled sprites come back for new keys.
    system.onFrame(ctx, [floor(5)]);
    expect(children()).toHaveLength(1);
  });
});
