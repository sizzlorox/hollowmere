import { describe, it, expect } from 'vitest';
import { Camera } from '../../src/renderer/camera.js';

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
