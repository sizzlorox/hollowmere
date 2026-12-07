import { describe, it, expect } from 'vitest';
import { OverlaySystem } from '../../src/renderer/systems/overlay.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';

function hud(artReady: boolean): string[] {
  const ctx = {
    artReady,
    camera: { state: { x: 0, y: 0, zoom: 1 } },
    selected: null,
    seasonIndex: 0,
    world: { seed: 42, width: 8, height: 8, getTile: () => undefined },
    worldContainer: { children: [] },
  } as unknown as RendererContext;
  return new OverlaySystem().onOverlay(ctx, []);
}

describe('status line art state', () => {
  it('reads "art loaded" once the manifest art is in, not "art art"', () => {
    const lines = hud(true);
    expect(lines).toContain('art loaded  season Spring');
    expect(lines.join(' ')).not.toMatch(/art art/);
  });

  it('reads "art placeholder" before the art is in', () => {
    expect(hud(false)).toContain('art placeholder  season Spring');
  });
});
