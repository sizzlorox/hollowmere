import { describe, it, expect } from 'vitest';
import { FpsMeter } from '../../src/renderer/systems/fps.js';

/** Feed `count` frames `stepMs` apart starting at `start`; returns the last time. */
function frames(meter: FpsMeter, start: number, count: number, stepMs: number): number {
  let t = start;
  for (let i = 0; i < count; i++) {
    meter.frame(t);
    t += stepMs;
  }
  return t - stepMs;
}

describe('FpsMeter', () => {
  it('reports nothing before two frames', () => {
    const m = new FpsMeter();
    expect(m.snapshot().average).toBe(0);
    m.frame(0);
    expect(m.snapshot()).toMatchObject({ average: 0, current: 0, frames: 0 });
  });

  it('measures a steady 60 fps', () => {
    const m = new FpsMeter();
    frames(m, 1000, 601, 1000 / 60);
    const s = m.snapshot();
    expect(s.average).toBeCloseTo(60, 5);
    expect(s.current).toBeCloseTo(60, 5);
    expect(s.frames).toBe(600);
    expect(s.seconds).toBeCloseTo(10, 5);
  });

  it('averages over the whole window but reports recent fps as current', () => {
    const m = new FpsMeter();
    const t = frames(m, 0, 61, 1000 / 60); // 1 s at 60 fps
    frames(m, t + 1000 / 20, 40, 1000 / 20); // then 2 s at 20 fps
    const s = m.snapshot();
    expect(s.current).toBeCloseTo(20, 5);
    // 100 frame intervals in 3 s.
    expect(s.average).toBeCloseTo(100 / 3, 5);
    expect(s.worstFrameMs).toBeCloseTo(50, 5);
  });

  it('reset() starts a fresh averaging window', () => {
    const m = new FpsMeter();
    const t = frames(m, 0, 31, 1000 / 30);
    m.reset();
    frames(m, t + 1000 / 60, 121, 1000 / 60);
    expect(m.snapshot().average).toBeCloseTo(60, 5);
    expect(m.snapshot().frames).toBe(120);
  });
});
