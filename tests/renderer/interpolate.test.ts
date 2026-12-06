import { describe, it, expect } from 'vitest';
import { Glide } from '../../src/renderer/interpolate.js';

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
