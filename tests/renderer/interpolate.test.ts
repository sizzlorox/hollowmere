import { describe, it, expect } from 'vitest';
import { Glide, MotionProbe, walkGlide } from '../../src/renderer/interpolate.js';
import { StreamFlow } from '../../src/worker/stream-flow.js';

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
        probe.begin();
        probe.see('v', p.x, p.y);
        probe.end();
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

  it.each([
    ['1x', 250],
    ['3x', 83],
  ])('a carrier under a heavy load walks on without a stop between tiles at %s', (_speed, tickMs) => {
    // It makes a step on most ticks and none on some (movement.ts): 1.56 ticks a
    // tile. Glided in one tick each, it would stand still on every third.
    const STEP_TICKS = 1.56;
    const g = walkGlide();
    let last = 0;
    let stillMs = 0;
    let longestStillMs = 0;
    let lag = 0;
    let fastest = 0;
    for (let now = 0; now <= 60 * tickMs; now += 16) {
      // Step n is made on the first tick by which the n before it are walked.
      const tile = Math.floor(Math.floor(now / tickMs) / STEP_TICKS);
      // Someone with free hands steps every tick: that is how fast time passes.
      g.at('w', Math.floor(now / tickMs), 9, now);
      const { x } = g.at('v', tile, 0, now, STEP_TICKS);
      stillMs = x === last ? stillMs + 16 : 0;
      // A fresh page takes any speed for 1x at first (PACE_WINDOW), and everyone
      // falls behind until it has seen enough ticks.
      if (now > 12 * tickMs) {
        longestStillMs = Math.max(longestStillMs, stillMs);
        lag = Math.max(lag, tile - x);
        fastest = Math.max(fastest, ((x - last) * tickMs) / 16);
      }
      last = x;
    }
    expect(longestStillMs).toBeLessThanOrEqual(32);
    expect(lag).toBeLessThanOrEqual(2);
    // Tiles a tick: never the pace of someone with free hands.
    expect(fastest).toBeLessThan(0.9);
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
      probe.begin(now);
      probe.see('v', p.x, p.y);
      probe.end();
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
      probe.begin(now);
      probe.see('v', p.x, p.y);
      probe.end();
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

  /** Play a villager walking a tile per tick through the worker's real stream
   *  flow control. The main thread stalls once: it reads no packet and draws
   *  no frame for `stallMs`, then reads one packet per frame, so the unread
   *  packets arrive a frame apart. */
  function stalledStream(tickMs: number, stallAt: number, stallMs: number) {
    const inbox: number[] = [];
    let tile = 0;
    let shown = 0;
    const flow = new StreamFlow(() => inbox.push(tile));
    const g = walkGlide();
    const probe = new MotionProbe();
    let drawn = 0;
    let dash = 0; // furthest moved in an on-time frame
    let late = true;
    for (let now = 0, nextFrame = 0; now <= stallAt + stallMs + 6000; now++) {
      if (now > 0 && now % tickMs === 0) {
        tile++;
        flow.advanced();
      }
      if (now < nextFrame) continue;
      if (inbox.length > 0) {
        shown = inbox.shift()!;
        flow.acked();
      }
      const p = g.at('v', shown, 0, now);
      probe.begin(now);
      probe.see('v', p.x, p.y);
      probe.end();
      if (!late) dash = Math.max(dash, p.x - drawn);
      drawn = p.x;
      late = now < stallAt && now + 16 >= stallAt;
      nextFrame = late ? stallAt + stallMs : now + 16;
    }
    return { ...probe.report(), dash, lag: tile - drawn };
  }

  it('unread packets landing a frame apart after a stall are not mistaken for 10x: no teleport at 1x or 3x', () => {
    // The day-200 app-pace failure. The stall leaves two one-tile packets and
    // one with the whole backlog; when the next tick falls in the frame after
    // them, three gaps in a row are a frame long, as at 10x. Whether it does
    // depends on where in the tick the stall ends, so try every phase.
    for (const tickMs of [250, 83]) {
      for (const stallMs of [600, 1300, 2000]) {
        for (let phase = 0; phase < tickMs; phase += 5) {
          // At 3x a longer stall passes the 16-tile limit, which snaps on purpose.
          if (stallMs / tickMs > 15) continue;
          const r = stalledStream(tickMs, 4000 + phase, stallMs);
          const at = `tick ${tickMs} ms, stall ${stallMs} ms, phase ${phase}`;
          expect(r.maxJump, at).toBeLessThan(1);
          // Once frames are on time again it hurries, it does not dash: at 1x
          // under 0.4 tiles a frame (it walks 0.064).
          if (tickMs === 250) expect(r.dash, at).toBeLessThanOrEqual(0.4);
          expect(r.lag, at).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('stalls so close together that their lag adds up past a load-sized gap still walk it off', () => {
    // No single stall is as long as a load looks (16 tiles), but one frame
    // between them is no time to catch up, so the sprite ends up 20+ behind.
    for (const [tickMs, stallMs] of [
      [250, 2000],
      [83, 900],
    ] as const) {
      const frames: number[] = [];
      let now = 0;
      for (; now < 2000; now += 16) frames.push(now);
      for (let i = 0; i < 4; i++) frames.push((now += stallMs));
      for (const end = now + 6000; now < end;) frames.push((now += 16));
      const g = walkGlide();
      const probe = new MotionProbe();
      let furthest = 0;
      let lag = 0;
      let drawn = 0;
      for (const at of frames) {
        const tile = Math.floor(at / tickMs);
        furthest = Math.max(furthest, tile - drawn);
        drawn = g.at('v', tile, 0, at).x;
        probe.begin(at);
        probe.see('v', drawn, 0);
        probe.end();
        lag = tile - drawn;
      }
      expect(furthest, `tick ${tickMs} ms: the scenario reaches a load-sized lag`).toBeGreaterThan(16);
      expect(probe.report().maxJump, `tick ${tickMs} ms`).toBeLessThan(1);
      expect(lag, `tick ${tickMs} ms`).toBeLessThanOrEqual(2);
    }
  });

  it('switching from 1x to 10x or 30x hurries the sprite up to speed: no snap, then no lag', () => {
    // At 30x a villager covers two tiles a frame, so the bar is three: a snap
    // to its tile was 9 when the lag alone decided it.
    for (const tickMs of [25, 1000 / 120]) {
      for (let phase = 0; phase < 250; phase += 7) {
        const g = walkGlide();
        const switched = 1000 + phase;
        let drawn = 0;
        for (let now = 0; now <= 4000; now += 16) {
          const tile = Math.floor(Math.min(now, switched) / 250) + Math.floor(Math.max(0, now - switched) / tickMs);
          const p = g.at('v', tile, 0, now);
          const at = `a tile every ${tickMs} ms, phase ${phase}, ${now} ms`;
          expect(p.x - drawn, at).toBeLessThanOrEqual(3 + 1e-9);
          if (now > switched + 1000) expect(tile - p.x, at).toBeLessThanOrEqual(4);
          drawn = p.x;
        }
      }
    }
  });

  it('keeps up with a tile that moves several tiles a frame: 10x and 30x on a slow page', () => {
    // A walker catching up at 3 tiles a step (0.9 a frame) fell without bound
    // behind a villager that moves more: 30x at 30 fps, 10x and up at 20 fps.
    for (const [tickMs, frameMs] of [
      [1000 / 120, 33],
      [25, 50],
      [1000 / 120, 50],
    ] as const) {
      const g = walkGlide();
      let lag = 0;
      // Twelve seconds of walking.
      for (let now = 0; now <= 12000; now += frameMs) {
        const tile = Math.floor(now / tickMs);
        lag = tile - g.at('v', tile, 0, now).x;
        if (now > 3000)
          expect(lag, `a tile every ${tickMs} ms, ${frameMs} ms frames, ${now} ms`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('never trails without bound on a page too slow to walk each tile: 1x, 3x and 10x', () => {
    // One or two tiles a frame is no pace and 0.9 a frame is less than the
    // villager walks, so the sprite ended up hundreds of tiles off the map.
    for (const [tickMs, frameMs] of [
      [250, 300],
      [1000 / 12, 100],
      [1000 / 12, 200],
      [25, 160],
      [25, 300],
    ] as const) {
      const g = walkGlide();
      let drawn = 0;
      for (let now = 0; now <= 60000; now += frameMs) {
        const tile = Math.floor(now / tickMs);
        const p = g.at('v', tile, 0, now);
        const at = `a tile every ${tickMs} ms, ${frameMs} ms frames, ${now} ms`;
        expect(tile - p.x, at).toBeLessThanOrEqual(48 + 1e-9);
        // It keeps walking with the villager; it does not teleport to it.
        expect(p.x - drawn, at).toBeLessThanOrEqual(frameMs / tickMs + 2);
        drawn = p.x;
      }
    }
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
    p.begin();
    p.see('a', 0, 0);
    p.see('b', 5, 5);
    p.end();
    p.begin();
    p.see('a', 0.25, 0);
    p.see('b', 5, 7);
    p.end();
    p.begin();
    p.see('a', 0.5, 0);
    p.see('b', 5, 7.5);
    p.end();
    const r = p.report();
    expect(r.frames).toBe(3);
    expect(r.maxJump).toBeCloseTo(2, 9);
    expect(r.maxJumpKey).toBe('b');
    expect(r.walked).toBeCloseTo(0.5 + 2.5, 9);
  });

  it('a diagonal step counts its true length, not one axis', () => {
    const p = new MotionProbe();
    p.begin();
    p.see('a', 0, 0);
    p.end();
    p.begin();
    p.see('a', 3, 4);
    p.end();
    expect(p.report().maxJump).toBeCloseTo(5, 9);
  });

  it('a sprite that was not drawn last frame (woke, came out of a door) is not a jump', () => {
    const p = new MotionProbe();
    p.begin();
    p.see('a', 0, 0);
    p.end();
    p.begin();
    p.end();
    p.begin();
    p.see('a', 30, 30);
    p.end();
    expect(p.report().maxJump).toBe(0);
  });

  it('reset starts a new window and forgets the last frame', () => {
    const p = new MotionProbe();
    p.begin();
    p.see('a', 0, 0);
    p.end();
    p.begin();
    p.see('a', 9, 0);
    p.end();
    p.reset();
    p.begin();
    p.see('a', 9.5, 0);
    p.end();
    expect(p.report()).toEqual({ frames: 1, maxJump: 0, maxJumpKey: null, maxJumpFrameMs: null, walked: 0 });
  });

  it('records how long the frame of the biggest jump took, so a stalled page reads apart from a teleport', () => {
    const p = new MotionProbe();
    p.begin(0);
    p.see('a', 0, 0);
    p.end();
    p.begin(16);
    p.see('a', 0.1, 0);
    p.end();
    p.begin(316);
    p.see('a', 1.3, 0);
    p.end(); // the page stalled 300 ms
    p.begin(332);
    p.see('a', 1.4, 0);
    p.end();
    expect(p.report().maxJump).toBeCloseTo(1.2, 9);
    expect(p.report().maxJumpFrameMs).toBeCloseTo(300, 9);
  });
});
