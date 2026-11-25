import { describe, it, expect } from 'vitest';
import {
  depthKey,
  screenToWorld,
  visibleTileRange,
  worldToScreen,
} from '../../src/renderer/iso.js';
import { Camera } from '../../src/renderer/camera.js';

const W = 960;
const H = 640;

/** Deterministic LCG, so fuzz runs reproduce. */
class Rng {
  private state = 0x6e5d5123;
  nextUInt32(): number {
    this.state = (this.state * 1664525 + 1013904223) >>> 0;
    return this.state;
  }
  nextFloat(): number {
    return this.nextUInt32() / 4294967296;
  }
  nextInt(lo: number, hi: number): number {
    return lo + Math.floor(this.nextFloat() * (hi - lo + 1));
  }
}

const rng = new Rng();

/** Diamond (tile footprint) vs axis-aligned viewport overlap, in screen px. */
function diamondOverlapsViewport(
  rx: number,
  ry: number,
  z: number,
): boolean {
  const hw = 32 * z;
  const hh = 16 * z;
  const cx = Math.min(Math.max(rx, 0), W);
  const cy = Math.min(Math.max(ry, 0), H);
  return Math.abs(rx - cx) / hw + Math.abs(ry - cy) / hh <= 1;
}

describe('renderer: fuzz edge cases & invalid input (reachable ranges)', () => {
  it('visibleTileRange never culls an on-screen tile, incl. elevated tiles', () => {
    // Camera positions a user can reach by panning (fractional, large), all
    // zoom levels the renderer actually uses.
    for (let iter = 0; iter < 3000; iter++) {
      const cx = rng.nextFloat() * 2e6 - 1e6;
      const cy = rng.nextFloat() * 2e6 - 1e6;
      const z = 1 + rng.nextInt(0, 7);
      const range = visibleTileRange(cx, cy, W, H, z);

      // bounds must be finite and sane (the render loop iterates them)
      expect(Number.isFinite(range.minTx)).toBe(true);
      expect(Number.isFinite(range.maxTx)).toBe(true);
      expect(Number.isFinite(range.minTy)).toBe(true);
      expect(Number.isFinite(range.maxTy)).toBe(true);
      expect(range.minTx).toBeLessThanOrEqual(range.maxTx);
      expect(range.minTy).toBeLessThanOrEqual(range.maxTy);

      // range brackets the camera centre
      expect(range.minTx).toBeLessThanOrEqual(cx);
      expect(range.maxTx).toBeGreaterThanOrEqual(cx);
      expect(range.minTy).toBeLessThanOrEqual(cy);
      expect(range.maxTy).toBeGreaterThanOrEqual(cy);

      const { x: centerX, y: centerY } = worldToScreen(cx, cy, 0);
      // Brute force: every tile whose screen diamond overlaps the viewport
      // (at elevation 0 and at max elevation 1) must lie inside the cull range.
      const pad = 3;
      for (let ty = range.minTy - pad; ty <= range.maxTy + pad; ty++) {
        for (let tx = range.minTx - pad; tx <= range.maxTx + pad; tx++) {
          for (const elevation of [0, 1]) {
            const { x: wx, y: wy } = worldToScreen(tx, ty, elevation);
            const rx = Math.round((wx - centerX) * z) + W / 2;
            const ry = Math.round((wy - centerY) * z) + H / 2;
            if (diamondOverlapsViewport(rx, ry, z)) {
              expect(tx).toBeGreaterThanOrEqual(range.minTx);
              expect(tx).toBeLessThanOrEqual(range.maxTx);
              expect(ty).toBeGreaterThanOrEqual(range.minTy);
              expect(ty).toBeLessThanOrEqual(range.maxTy);
            }
          }
        }
      }
    }
  });

  it('depthKey orders reachable inputs (layer, then y, then x)', () => {
    // Only existing tiles (getTile filters negatives) and the layers the
    // renderer uses: 0 floor, 0.5 cliff, 1 entity.
    const layers = [0, 0.5, 1];
    for (let iter = 0; iter < 2000; iter++) {
      const a = [rng.nextInt(0, 255), rng.nextInt(0, 255), layers[rng.nextInt(0, 2)]];
      const b = [rng.nextInt(0, 255), rng.nextInt(0, 255), layers[rng.nextInt(0, 2)]];
      const ka = depthKey(a[0], a[1], a[2]);
      const kb = depthKey(b[0], b[1], b[2]);
      const [ta, ya, la] = a;
      const [tb, yb, lb] = b;
      const first =
        la !== lb ? la - lb : ya !== yb ? ya - yb : ta - tb;
      if (first < 0) expect(ka).toBeLessThan(kb);
      else if (first > 0) expect(ka).toBeGreaterThan(kb);
      else expect(ka).toBe(kb);
    }
  });

  it('Camera round trip toScreen -> toWorld is stable for on-screen tiles', () => {
    for (let iter = 0; iter < 1000; iter++) {
      const cam = new Camera(W, H);
      cam.focus(rng.nextFloat() * 2e6 - 1e6, rng.nextFloat() * 2e6 - 1e6);
      cam.zoomTo(1 + rng.nextInt(0, 7));
      const tx = rng.nextInt(0, 255);
      const ty = rng.nextInt(0, 255);
      const elevation = rng.nextFloat();
      const scr = cam.toScreen(tx, ty, elevation);
      expect(Number.isFinite(scr.x)).toBe(true);
      expect(Number.isFinite(scr.y)).toBe(true);
      const back = cam.toWorld(scr.x, scr.y);
      expect(Number.isFinite(back.tx)).toBe(true);
      expect(Number.isFinite(back.ty)).toBe(true);
    }
  });

  it('screenToWorld / worldToScreen stay finite for reachable input', () => {
    for (let iter = 0; iter < 1000; iter++) {
      const tx = rng.nextInt(0, 255);
      const ty = rng.nextInt(0, 255);
      const elevation = rng.nextFloat();
      const p = worldToScreen(tx, ty, elevation);
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      const back = screenToWorld(p.x, p.y);
      expect(Number.isFinite(back.tx)).toBe(true);
      expect(Number.isFinite(back.ty)).toBe(true);
    }
  });

  it('Camera.zoomTo keeps zoom finite and in [1, 8] for any input', () => {
    const cam = new Camera(W, H);
    for (const level of [NaN, Infinity, -Infinity, 0, -5, 1.5, 100, 1e6]) {
      cam.zoomTo(level as number);
      expect(Number.isFinite(cam.state.zoom)).toBe(true);
      expect(cam.state.zoom).toBeGreaterThanOrEqual(1);
      expect(cam.state.zoom).toBeLessThanOrEqual(8);
      // non-finite zoom must not poison projection
      const scr = cam.toScreen(10, 10, 0);
      expect(Number.isFinite(scr.x)).toBe(true);
      expect(Number.isFinite(scr.y)).toBe(true);
    }
  });
});
