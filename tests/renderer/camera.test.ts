import { describe, it, expect } from 'vitest';
import { Camera, spritePlacement } from '../../src/renderer/camera.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';

describe('isometric camera', () => {
  const W = 960;
  const H = 640;

  it('clamps zoom to integer levels in [1, 8]', () => {
    const cam = new Camera(W, H);
    cam.zoomTo(0);
    expect(cam.state.zoom).toBe(1);
    cam.zoomTo(100);
    expect(cam.state.zoom).toBe(8);
    cam.zoomTo(3);
    expect(cam.state.zoom).toBe(3);
    cam.zoomIn();
    expect(cam.state.zoom).toBe(4);
    cam.zoomOut();
    cam.zoomOut();
    expect(cam.state.zoom).toBe(2);
  });

  it('zoom levels are always integers, whatever the input', () => {
    const cam = new Camera(W, H);
    for (const level of [1.5, 2.999, -3.2, 7.01, 0.4, 4]) {
      cam.zoomTo(level);
      expect(Number.isInteger(cam.state.zoom), `zoomTo(${level})`).toBe(true);
    }
    cam.zoomTo(2.6);
    expect(cam.state.zoom).toBe(2);
    for (let i = 0; i < 10; i++) {
      cam.zoomIn();
      expect(Number.isInteger(cam.state.zoom)).toBe(true);
    }
  });

  it('sprites scale by the integer zoom and keep their foot pivot on the tile', () => {
    // A sprite whose foot pixel is 4 px right and 18 px down of its top-left,
    // drawn with that pivot on screen point (100, 200).
    for (const zoom of [1, 2, 3]) {
      const p = spritePlacement(100, 200, [4, 18], zoom);
      expect(p.scale).toBe(zoom);
      // the pivot pixel lands on (100, 200) at every zoom
      expect(p.x + 4 * p.scale).toBe(100);
      expect(p.y + 18 * p.scale).toBe(200);
    }
  });

  it('dragging keeps the grabbed world point under the cursor, at every zoom', () => {
    for (const zoom of [1, 2, 4]) {
      const cam = new Camera(W, H);
      cam.focus(100, 100);
      cam.zoomTo(zoom);
      const before = cam.toScreen(103, 98, 0);
      const pans = cam.panCount;
      cam.dragBy(48, -20);
      const after = cam.toScreen(103, 98, 0);
      expect(after.x - before.x).toBe(48);
      expect(after.y - before.y).toBe(-20);
      expect(cam.panCount).toBe(pans + 1); // a drag is a user pan
    }
  });

  it('centreOnTile puts the middle of the drawn tile diamond on the screen centre', () => {
    for (const zoom of [1, 2, 3]) {
      const cam = new Camera(W, H);
      cam.zoomTo(zoom);
      cam.centreOnTile(10, 20);
      // a floor sprite's top-left is toScreen(tile); its diamond centre is (HALF_TW, HALF_TH) in
      const topLeft = cam.toScreen(10, 20, 0);
      expect(topLeft.x + HALF_TW * zoom).toBe(W / 2);
      expect(topLeft.y + HALF_TH * zoom).toBe(H / 2);
      // a raised tile is drawn higher; centring on it accounts for the lift
      cam.centreOnTile(10, 20, 0.75);
      const raised = cam.toScreen(10, 20, 0.75);
      expect(raised.x + HALF_TW * zoom).toBe(W / 2);
      expect(raised.y + HALF_TH * zoom).toBe(H / 2);
    }
  });

  it('programmatic moves are not user pans', () => {
    const cam = new Camera(W, H);
    cam.focus(3, 4);
    cam.moveTo(5, 6);
    cam.dragBy(0, 0);
    expect(cam.panCount).toBe(0);
  });

  it('rejects non-finite zoom input instead of producing NaN zoom', () => {
    const cam = new Camera(W, H);
    for (const level of [NaN, Infinity, -Infinity]) {
      cam.zoomTo(level as number);
      expect(cam.state.zoom).toBe(1);
    }
    // a NaN zoom must not poison subsequent projection
    cam.zoomTo(NaN);
    const scr = cam.toScreen(10, 10, 0);
    expect(Number.isFinite(scr.x)).toBe(true);
    expect(Number.isFinite(scr.y)).toBe(true);
    const back = cam.toWorld(scr.x, scr.y);
    expect(Number.isFinite(back.tx)).toBe(true);
    expect(Number.isFinite(back.ty)).toBe(true);
  });


  it('focus sets the world-space center', () => {
    const cam = new Camera(W, H);
    cam.focus(50, 60);
    expect(cam.state.x).toBe(50);
    expect(cam.state.y).toBe(60);
  });

  it('focusAt puts a world point on a chosen screen pixel, at any zoom', () => {
    const cam = new Camera(W, H);
    for (const zoom of [1, 2, 3]) {
      cam.zoomTo(zoom);
      for (const [sx, sy] of [[W / 2, H / 2], [W / 2, Math.round(H * 0.38)], [100, 500]]) {
        cam.focusAt(124, 128, sx, sy);
        expect(cam.toScreen(124, 128), `zoom ${zoom} at (${sx}, ${sy})`).toEqual({ x: sx, y: sy });
      }
    }
  });

  it('toWorld inverts toScreen (round trip)', () => {
    const cam = new Camera(W, H);
    cam.focus(100, 100);
    cam.zoomTo(2);
    for (const [tx, ty] of [
      [0, 0],
      [10, 10],
      [-5, 20],
      [50, -30],
    ]) {
      const scr = cam.toScreen(tx, ty, 0);
      const back = cam.toWorld(scr.x, scr.y);
      expect(back.tx).toBeCloseTo(tx, 0);
      expect(back.ty).toBeCloseTo(ty, 0);
    }
  });

  it('toScreen snap to integer pixels', () => {
    const cam = new Camera(W, H);
    const a = cam.toScreen(10, 10, 0);
    expect(Number.isInteger(a.x)).toBe(true);
    expect(Number.isInteger(a.y)).toBe(true);
  });

  it('higher zoom moves the projected point outward from center', () => {
    const cam = new Camera(W, H);
    cam.focus(0, 0);
    const near = cam.toScreen(10, 0, 0);
    cam.zoomTo(4);
    const far = cam.toScreen(10, 0, 0);
    expect(Math.abs(far.x - W / 2)).toBeGreaterThan(Math.abs(near.x - W / 2));
  });
});
