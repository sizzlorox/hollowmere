import { describe, it, expect } from 'vitest';
import { Glide, MotionProbe, walkGlide } from '../../src/renderer/interpolate.js';

describe('Glide: villagers and animals move smoothly between tick positions', () => {
  it('snaps to the first position it sees', () => {
    const g = new Glide(300);
    expect(g.at('v1', 5, 7, 1000)).toEqual({ x: 5, y: 7 });
  });

  it('moves from the old tile to the new tile over the glide duration', () => {
    const g = new Glide(300);
    g.at('v1', 5, 5, 0);
    expect(g.at('v1', 6, 5, 100)).toEqual({ x: 5, y: 5 }); // move seen at t=100
    const mid = g.at('v1', 6, 5, 250);
    expect(mid.x).toBeCloseTo(5.5, 5);
    expect(mid.y).toBeCloseTo(5, 5);
    expect(g.at('v1', 6, 5, 400)).toEqual({ x: 6, y: 5 });
    expect(g.at('v1', 6, 5, 5000)).toEqual({ x: 6, y: 5 });
  });

  it('a new target mid-glide starts from where the entity is drawn, not from its tile', () => {
    const g = new Glide(300);
    g.at('v1', 0, 0, 0);
    g.at('v1', 1, 0, 0);
    const before = g.at('v1', 1, 0, 150); // halfway to (1, 0)
    expect(before.x).toBeCloseTo(0.5, 5);
    const after = g.at('v1', 1, 1, 150); // retarget at the same instant
    expect(after.x).toBeCloseTo(0.5, 5);
    expect(after.y).toBeCloseTo(0, 5);
    const end = g.at('v1', 1, 1, 450);
    expect(end).toEqual({ x: 1, y: 1 });
  });

  it('snaps on a teleport (load, new world) instead of sliding across the map', () => {
    const g = new Glide(300, 3);
    g.at('v1', 0, 0, 0);
    expect(g.at('v1', 40, 40, 10)).toEqual({ x: 40, y: 40 });
  });

  it('keeps pace with tiles arriving faster than the glide (3x, 10x): no growing lag, no snap', () => {
    // A villager walks a straight line, one tile per arrival. At 10x a tile
    // arrives every 25 ms; the renderer draws every 16 ms. A fixed 250 ms glide
    // falls further behind each step until the gap passes the snap distance
    // and the sprite teleports; the glide must instead run at the arrival pace.
    for (const everyMs of [250, 83, 25]) {
      const g = new Glide(250, 4);
      const probe = new MotionProbe();
      let tile = 0;
      let lag = 0;
      for (let now = 0; now <= 100 * everyMs; now += 16) {
        tile = Math.floor(now / everyMs);
        const p = g.at('v', tile, 0, now);
        probe.begin(); probe.see('v', p.x, p.y); probe.end();
        lag = Math.max(lag, tile - p.x);
      }
      const r = probe.report();
      // 1x and 3x walk well under a tile a frame. At 10x the villager itself
      // covers 0.64 tiles a frame, so the bar there is no snap (a snap is a
      // jump of 4+ tiles) and a lag that does not grow.
      expect(r.maxJump, `every ${everyMs} ms`).toBeLessThanOrEqual(everyMs >= 83 ? 1 : 2);
      expect(lag, `every ${everyMs} ms`).toBeLessThanOrEqual(2);
      expect(r.walked).toBeGreaterThan(95);
    }
  });

  it('a step posted late then one on time (worker or message jitter at 1x) does not dash a tile in a frame', () => {
    // 1x posts a tile every 250 ms, but a busy main thread or a late worker
    // timer bunches two arrivals: one 200 ms late, the next on schedule 50 ms
    // after it. Gliding the second step in that 50 ms gap moves the sprite a
    // tile and a half in a couple of frames: the teleport check-pace saw.
    const arrivals = [0, 250, 500, 750, 1200, 1250, 1500, 1750, 2000, 2250, 2700, 2730, 3000, 3250, 3500];
    const g = new Glide(250, 4);
    const probe = new MotionProbe();
    let lag = 0;
    for (let now = 0; now <= 4500; now += 26) {
      const tile = arrivals.filter((t) => t <= now).length;
      const p = g.at('v', tile, 0, now);
      probe.begin(now); probe.see('v', p.x, p.y); probe.end();
      lag = Math.max(lag, tile - p.x);
    }
    expect(probe.report().maxJump).toBeLessThanOrEqual(0.5);
    expect(lag).toBeLessThanOrEqual(2.5);
    expect(g.at('v', arrivals.length, 0, 4500)).toEqual({ x: arrivals.length, y: 0 });
  });

  /** Draw a villager walking one tile per 250 ms at 1x on `frames` (ms), each
   *  frame seeing the tile `tileAt` gives; what check-pace would measure. */
  function walk(frames: readonly number[], tileAt: (now: number) => number) {
    const g = walkGlide();
    const probe = new MotionProbe();
    let lag = 0;
    for (const now of frames) {
      const tile = tileAt(now);
      const p = g.at('v', tile, 0, now);
      probe.begin(now); probe.see('v', p.x, p.y); probe.end();
      lag = tile - p.x;
    }
    return { ...probe.report(), lag };
  }

  it('walks off the backlog of a stalled page instead of teleporting across it', () => {
    // Measured by check-pace on a busy machine: no frame for 1564 ms, then the
    // stream's 7-tile backlog lands in the frame 15 ms after the late one.
    for (const stallMs of [600, 1564, 2100, 3000]) {
      const frames: number[] = [];
      for (let now = 0; now <= 2000; now += 16) frames.push(now);
      const back = 2000 + stallMs;
      for (let now = back; now <= back + 4000; now += 15) frames.push(now);
      const r = walk(frames, (now) => Math.floor((now === back ? 2000 : now) / 250));
      expect(r.maxJump, `stall ${stallMs} ms`).toBeLessThan(1);
      expect(r.lag, `stall ${stallMs} ms`).toBeLessThanOrEqual(1);
    }
  });

  it('stalls that follow each other, even mid catch-up, never move it a tile in a frame', () => {
    // Late and prompt frames alternate, so arrival gaps alternate too, then
    // the page recovers for two seconds; five times over.
    const cluster = [700, 16, 500, 16, 16, 300, ...Array<number>(125).fill(16)];
    const frames: number[] = [];
    for (let now = 0, i = 0; i < 5 * cluster.length; now += cluster[i++ % cluster.length]!) frames.push(now);
    const r = walk(frames, (now) => Math.floor(now / 250));
    expect(r.maxJump).toBeLessThan(1);
    expect(r.walked).toBeGreaterThan(20);
  });

  it('the game glide still snaps on a load or a new world', () => {
    const g = walkGlide();
    g.at('v', 0, 0, 0);
    expect(g.at('v', 40, 40, 16)).toEqual({ x: 40, y: 40 });
  });

  it('tracks each key separately and forgets keys that are pruned', () => {
    const g = new Glide(300);
    g.at('a', 0, 0, 0);
    g.at('b', 10, 10, 0);
    g.at('a', 1, 0, 0);
    expect(g.at('b', 10, 10, 150)).toEqual({ x: 10, y: 10 });
    g.prune(new Set(['b']));
    expect(g.size).toBe(1);
    // 'a' was forgotten, so seeing it again snaps.
    expect(g.at('a', 3, 3, 160)).toEqual({ x: 3, y: 3 });
  });
});

describe('MotionProbe: the largest step any sprite takes between two drawn frames', () => {
  it('measures the biggest per-frame jump in tiles and which key made it', () => {
    const p = new MotionProbe();
    p.begin(); p.see('a', 0, 0); p.see('b', 5, 5); p.end();
    p.begin(); p.see('a', 0.25, 0); p.see('b', 5, 7); p.end();
    p.begin(); p.see('a', 0.5, 0); p.see('b', 5, 7.5); p.end();
    const r = p.report();
    expect(r.frames).toBe(3);
    expect(r.maxJump).toBeCloseTo(2, 9);
    expect(r.maxJumpKey).toBe('b');
    expect(r.walked).toBeCloseTo(0.5 + 2.5, 9);
  });

  it('a diagonal step counts its true length, not one axis', () => {
    const p = new MotionProbe();
    p.begin(); p.see('a', 0, 0); p.end();
    p.begin(); p.see('a', 3, 4); p.end();
    expect(p.report().maxJump).toBeCloseTo(5, 9);
  });

  it('a sprite that was not drawn last frame (woke, came out of a door) is not a jump', () => {
    const p = new MotionProbe();
    p.begin(); p.see('a', 0, 0); p.end();
    p.begin(); p.end();
    p.begin(); p.see('a', 30, 30); p.end();
    expect(p.report().maxJump).toBe(0);
  });

  it('reset starts a new window and forgets the last frame', () => {
    const p = new MotionProbe();
    p.begin(); p.see('a', 0, 0); p.end();
    p.begin(); p.see('a', 9, 0); p.end();
    p.reset();
    p.begin(); p.see('a', 9.5, 0); p.end();
    expect(p.report()).toEqual({ frames: 1, maxJump: 0, maxJumpKey: null, maxJumpFrameMs: null, walked: 0 });
  });

  it('records how long the frame of the biggest jump took, so a stalled page reads apart from a teleport', () => {
    const p = new MotionProbe();
    p.begin(0); p.see('a', 0, 0); p.end();
    p.begin(16); p.see('a', 0.1, 0); p.end();
    p.begin(316); p.see('a', 1.3, 0); p.end(); // the page stalled 300 ms
    p.begin(332); p.see('a', 1.4, 0); p.end();
    expect(p.report().maxJump).toBeCloseTo(1.2, 9);
    expect(p.report().maxJumpFrameMs).toBeCloseTo(300, 9);
  });
});
