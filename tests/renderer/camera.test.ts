import { describe, it, expect } from 'vitest';
import { Camera, HALF_ZOOM, spritePlacement } from '../../src/renderer/camera.js';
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

  it('counts user zooms (zoomTo, zoomIn, zoomOut) that change the zoom; framing and follow zooms do not count', () => {
    const cam = new Camera(W, H);
    expect(cam.zoomCount).toBe(0);
    cam.fitTo([{ x: 10, y: 10 }], { left: 0, top: 0, right: W, bottom: H }, { left: 8, top: 8, right: 8, bottom: 8 });
    expect(cam.state.zoom).toBeGreaterThan(1); // the fit did zoom in
    cam.setViewZoom(1);
    expect(cam.state.zoom).toBe(1);
    expect(cam.zoomCount).toBe(0);
    cam.zoomOut(); // already at 1: the wheel changed nothing
    expect(cam.zoomCount).toBe(0);
    cam.zoomIn();
    cam.zoomTo(4);
    expect(cam.zoomCount).toBe(2);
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

  it('a view framed at half size gives the wheel that step too, so the player can get back to it', () => {
    const cam = new Camera(W, H);
    cam.frame({ left: -900, top: -500, right: 900, bottom: 500 }, { left: 0, top: 0, right: W, bottom: H }, HALF_ZOOM);
    expect(cam.state.zoom).toBe(HALF_ZOOM);
    cam.zoomOut(); // already as far out as it goes
    expect(cam.state.zoom).toBe(HALF_ZOOM);
    expect(cam.zoomCount).toBe(0);
    const levels: number[] = [];
    for (let i = 0; i < 3; i++) {
      cam.zoomIn();
      levels.push(cam.state.zoom);
    }
    for (let i = 0; i < 4; i++) {
      cam.zoomOut();
      levels.push(cam.state.zoom);
    }
    expect(levels).toEqual([1, 2, 3, 2, 1, HALF_ZOOM, HALF_ZOOM]);
    cam.zoomTo(NaN);
    expect(cam.state.zoom).toBe(1);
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
      for (const [sx, sy] of [
        [W / 2, H / 2],
        [W / 2, Math.round(H * 0.38)],
        [100, 500],
      ]) {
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

  describe('fitTo', () => {
    // The 1280x800 page with a HUD strip on top and the inspector on the right:
    // the clear map the town must fit in.
    const area = { left: 0, top: 130, right: 940, bottom: 760 };
    const pad = { top: 80, right: 40, bottom: 20, left: 40 };

    /** Every point's padded sprite box, as drawn, lies inside the area. */
    function insideArea(cam: Camera, points: { x: number; y: number }[], z: number): boolean {
      return points.every((p) => {
        const s = cam.toScreen(p.x, p.y, 0);
        return (
          s.x - pad.left * z >= area.left &&
          s.x + pad.right * z <= area.right &&
          s.y - pad.top * z >= area.top &&
          s.y + pad.bottom * z <= area.bottom
        );
      });
    }

    it('puts every point of a town inside the clear area, centred on it', () => {
      const town = [
        { x: 110, y: 100 },
        { x: 120, y: 102 },
        { x: 114, y: 112 },
        { x: 104, y: 106 },
      ];
      const cam = new Camera(1280, 800);
      cam.focus(0, 0);
      cam.fitTo(town, area, pad);
      expect(insideArea(cam, town, cam.state.zoom)).toBe(true);
      // Centred: the projected bounds sit mid-area (within a pixel of rounding).
      const xs = town.map((p) => cam.toScreen(p.x, p.y).x);
      const ys = town.map((p) => cam.toScreen(p.x, p.y).y);
      const midX = (Math.min(...xs) - pad.left * cam.state.zoom + Math.max(...xs) + pad.right * cam.state.zoom) / 2;
      const midY = (Math.min(...ys) - pad.top * cam.state.zoom + Math.max(...ys) + pad.bottom * cam.state.zoom) / 2;
      expect(Math.abs(midX - (area.left + area.right) / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(midY - (area.top + area.bottom) / 2)).toBeLessThanOrEqual(1);
    });

    it('picks the largest integer zoom that still fits', () => {
      const village = [
        { x: 50, y: 50 },
        { x: 54, y: 52 },
        { x: 51, y: 56 },
      ];
      const cam = new Camera(1280, 800);
      cam.fitTo(village, area, pad, 8);
      const z = cam.state.zoom;
      expect(z).toBeGreaterThan(1);
      expect(insideArea(cam, village, z)).toBe(true);
      // One step closer and something is cut off.
      const closer = new Camera(1280, 800);
      closer.fitTo(village, area, pad, 8);
      closer.zoomTo(z + 1);
      const s = village.map((p) => closer.toScreen(p.x, p.y));
      const fits =
        Math.min(...s.map((p) => p.x)) - Math.max(...s.map((p) => p.x)) + (area.right - area.left) >=
          (pad.left + pad.right) * (z + 1) &&
        Math.min(...s.map((p) => p.y)) - Math.max(...s.map((p) => p.y)) + (area.bottom - area.top) >=
          (pad.top + pad.bottom) * (z + 1);
      expect(fits).toBe(false);
    });

    it('never zooms past maxZoom, and never below 1 for a sprawling town', () => {
      const cam = new Camera(1280, 800);
      cam.fitTo([{ x: 10, y: 10 }], area, pad, 2);
      expect(cam.state.zoom).toBe(2);
      cam.fitTo(
        [
          { x: 0, y: 0 },
          { x: 300, y: 0 },
          { x: 0, y: 300 },
        ],
        area,
        pad,
      );
      expect(cam.state.zoom).toBe(1);
    });

    it('pads each point by its own sprite when it has one, so short sprites do not need roof room', () => {
      // Two villagers 576 px apart on screen with a house between: with the
      // roof pad (80 above, 20 below) on everyone that is 676 px, more than
      // the 630 px area. Padded as the small sprites they are, all fit.
      const short = { top: 10, right: 12, bottom: 5, left: 12 };
      const house = { x: 100, y: 100 };
      const people = [
        { x: 90, y: 90, pad: short },
        { x: 108, y: 108, pad: short },
      ];
      const cam = new Camera(1280, 800);
      cam.fitTo([house, ...people], area, pad);
      expect(cam.state.zoom).toBe(1);
      const inside = (p: { x: number; y: number }, own: typeof pad): boolean => {
        const s = cam.toScreen(p.x, p.y, 0);
        return (
          s.x - own.left >= area.left &&
          s.x + own.right <= area.right &&
          s.y - own.top >= area.top &&
          s.y + own.bottom <= area.bottom
        );
      };
      expect(inside(house, pad)).toBe(true);
      for (const p of people) expect(inside(p, short)).toBe(true);
      // The shared pad on everyone cannot fit them: the per-point pad is what made room.
      expect(insideArea(cam, [house, ...people], 1)).toBe(false);
    });

    it('leaves the camera alone with no points, and does not count as a user pan', () => {
      const cam = new Camera(1280, 800);
      cam.focus(7, 9);
      cam.fitTo([], area, pad);
      expect(cam.state).toEqual({ x: 7, y: 9, zoom: 1 });
      cam.fitTo([{ x: 40, y: 40 }], area, pad);
      expect(cam.panCount).toBe(0);
    });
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
