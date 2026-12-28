import { describe, it, expect, vi } from 'vitest';
import { OverlayLayerSystem, type OverlaySource } from '../../src/renderer/systems/overlays.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { DrawCommand } from '../../src/renderer/frame-types.js';
import type { OverlayGrid } from '../../src/ui/types.js';

const polys: number[][] = [];

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  class FakeGraphics {
    clear(): void {
      polys.length = 0;
    }
    poly(points: number[]): void {
      polys.push(points);
    }
    fill(): void {}
    destroy(): void {}
  }
  return { ...actual, Graphics: FakeGraphics };
});

const grid: OverlayGrid = {
  id: 'fertility',
  label: 'fertility',
  width: 1,
  height: 1,
  values: new Float32Array([0.5]),
  min: 0,
  max: 1,
  scale: 'linear',
};
const source: OverlaySource = { active: () => ['fertility'], grid: () => grid };
const tileAt = (x: number): DrawCommand => ({ kind: 'floor', tx: 0, ty: 0, x, y: 0 }) as unknown as DrawCommand;

describe('debug overlay after a window resize', () => {
  it('follows the tiles to their new place under an unmoved camera', () => {
    const context = (screenW: number): RendererContext =>
      ({
        screenW,
        screenH: 800,
        world: { width: 1, height: 1 },
        camera: { state: { x: 0, y: 0, zoom: 1 } },
        worldContainer: { addChild: () => {} },
      }) as unknown as RendererContext;
    const layer = new OverlayLayerSystem(source);
    layer.onInit(context(1280));
    layer.onFrame(context(1280), [tileAt(640)]);
    layer.onFrame(context(1312), [tileAt(656)]);
    expect(polys.map((p) => p[6])).toEqual([656]);
  });
});
