/**
 * scripts/pix.js
 *
 * Tiny palette-indexed pixel painter used by the art generator. Index 0 is
 * transparent. Everything is integer pixel maths; no canvas or native deps.
 */

export class Pix {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.p = new Uint8Array(w * h); // 0 = transparent
  }

  get(x, y) {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return 0;
    return this.p[y * this.w + x];
  }

  set(x, y, c) {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return;
    this.p[y * this.w + x] = c;
  }

  fill(c) {
    this.p.fill(c);
  }

  /** Filled axis-aligned rectangle. */
  rect(x, y, w, h, c) {
    for (let cy = y; cy < y + h; cy++)
      for (let cx = x; cx < x + w; cx++) this.set(cx, cy, c);
  }

  /** Rectangle outline. */
  rectOutline(x, y, w, h, c) {
    for (let cx = x; cx < x + w; cx++) { this.set(cx, y, c); this.set(cx, y + h - 1, c); }
    for (let cy = y; cy < y + h; cy++) { this.set(x, cy, c); this.set(x + w - 1, cy, c); }
  }

  /** Filled circle (approx). */
  circ(cx, cy, r, c) {
    const r2 = r * r;
    for (let cy2 = cy - r; cy2 <= cy + r; cy2++)
      for (let cx2 = cx - r; cx2 <= cx + r; cx2++)
        if ((cx2 - cx) * (cx2 - cx) + (cy2 - cy) * (cy2 - cy) <= r2) this.set(cx2, cy2, c);
  }

  /** Line via Bresenham. NaN-safe: returns early on invalid input. */
  line(x0, y0, x1, y1, c) {
    if (Number.isNaN(x0) || Number.isNaN(y0) || Number.isNaN(x1) || Number.isNaN(y1)) return;
    let x = x0, y = y0;
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }

  /** Filled triangle (integer, via scanline edge walking). */
  tri(x0, y0, x1, y1, x2, y2, c) {
    const pts = [[x0, y0], [x1, y1], [x2, y2]].sort((a, b) => a[1] - b[1]);
    const [a, b, d] = pts; // a top, b mid, d bottom
    for (let y = a[1]; y <= d[1]; y++) {
      let xLeft, xRight;
      if (y <= b[1]) {
        const t = a[1] === b[1] ? 1 : (y - a[1]) / (b[1] - a[1]);
        xLeft = a[0] + (b[0] - a[0]) * t;
        const t2 = a[1] === d[1] ? 1 : (y - a[1]) / (d[1] - a[1]);
        xRight = a[0] + (d[0] - a[0]) * t2;
      } else {
        const t = b[1] === d[1] ? 1 : (y - b[1]) / (d[1] - b[1]);
        xLeft = b[0] + (d[0] - b[0]) * t;
        const t2 = a[1] === d[1] ? 1 : (y - a[1]) / (d[1] - a[1]);
        xRight = a[0] + (d[0] - a[0]) * t2;
      }
      const l = Math.ceil(Math.min(xLeft, xRight)), r = Math.floor(Math.max(xLeft, xRight));
      for (let x = l; x <= r; x++) this.set(x, y, c);
    }
  }

  /** Copy another Pix into this one at (dx,dy); index 0 in source is transparent. */
  blit(src, dx, dy) {
    for (let y = 0; y < src.h; y++)
      for (let x = 0; x < src.w; x++) {
        const c = src.get(x, y);
        if (c !== 0) this.set(dx + x, dy + y, c);
      }
  }
}

/** Clamp v to [lo, hi]. */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Lerp between two palette indices by picking the nearer endpoint by value. */
export function lerpIdx(a, b, t) {
  return t < 0.5 ? a : b;
}
