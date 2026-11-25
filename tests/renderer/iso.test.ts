import { describe, it, expect } from 'vitest';
import {
  TILE_HEIGHT,
  TILE_WIDTH,
  depthKey,
  screenToWorld,
  visibleTileRange,
  worldToScreen,
} from '../../src/renderer/iso.js';

describe('isometric projection', () => {
  it('maps a tile step in +x to the right and down half a tile', () => {
    const a = worldToScreen(0, 0, 0);
    const b = worldToScreen(1, 0, 0);
    expect(b.x - a.x).toBe(TILE_WIDTH / 2);
    expect(b.y - a.y).toBe(TILE_HEIGHT / 2);
  });

  it('maps a tile step in +y to the left and down half a tile', () => {
    const a = worldToScreen(0, 0, 0);
    const b = worldToScreen(0, 1, 0);
    expect(b.x - a.x).toBe(-(TILE_WIDTH / 2));
    expect(b.y - a.y).toBe(TILE_HEIGHT / 2);
  });

  it('lifts a tile up on screen with elevation', () => {
    const flat = worldToScreen(0, 0, 0);
    const up = worldToScreen(0, 0, 1);
    expect(up.y).toBe(flat.y - TILE_HEIGHT);
    expect(up.x).toBe(flat.x);
  });

  it('screenToWorld inverts worldToScreen for integer tiles', () => {
    for (let ty = -5; ty <= 5; ty++) {
      for (let tx = -5; tx <= 5; tx++) {
        const { x, y } = worldToScreen(tx, ty, 0);
        const back = screenToWorld(x, y);
        expect(back.tx).toBe(tx);
        expect(back.ty).toBe(ty);
      }
    }
  });

  it('depthKey orders by layer, then world y, then world x', () => {
    const base = depthKey(0, 0, 0);
    expect(depthKey(0, 0, 1)).toBeGreaterThan(base); // layer most significant
    expect(depthKey(0, 1, 0)).toBeGreaterThan(base); // then y
    expect(depthKey(1, 0, 0)).toBeGreaterThan(depthKey(0, 0, 0)); // then x
    // Strict ordering: (y=0,x=1) < (y=1,x=0)
    expect(depthKey(1, 0, 0)).toBeLessThan(depthKey(0, 1, 0));
  });

  it('visibleTileRange brackets the camera center', () => {
    const range = visibleTileRange(100, 100, 800, 600, 1);
    expect(range.minTx).toBeLessThanOrEqual(100);
    expect(range.maxTx).toBeGreaterThanOrEqual(100);
    expect(range.minTy).toBeLessThanOrEqual(100);
    expect(range.maxTy).toBeGreaterThanOrEqual(100);
  });
  it('visibleTileRange brackets a fractional centre at max zoom (no on-screen row culled)', () => {
    // Panning produces fractional world centres; zoom reaches 8.
    const range = visibleTileRange(0, 86.416, 960, 640, 8);
    expect(range.minTy).toBeLessThanOrEqual(86.416);
    expect(range.maxTy).toBeGreaterThanOrEqual(86.416);
    expect(range.minTx).toBeLessThanOrEqual(0);
    expect(range.maxTx).toBeGreaterThanOrEqual(0);
  });


  it('visibleTileRange shrinks as zoom grows', () => {
    const near = visibleTileRange(0, 0, 800, 600, 1);
    const far = visibleTileRange(0, 0, 800, 600, 4);
    expect(far.maxTx - far.minTx).toBeLessThan(near.maxTx - near.minTx);
    expect(far.maxTy - far.minTy).toBeLessThan(near.maxTy - near.minTy);
  });
});
