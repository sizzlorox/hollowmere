import { describe, it, expect } from 'vitest';
import { init, tick } from '../../src/worker/lifecycle.js';
import { ww } from '../../src/worker/state.js';
import {
  renderState,
  streamRenderState,
  directionOf,
  type SimRenderState,
} from '../../src/worker/render-state.js';

/** Tiles with a tree in the live ecology, as "x,y=stage". */
function ecologyTrees(): Set<string> {
  const w = ww.currentWorld!;
  const stages = ww.ecology!.getState().treeStage;
  const out = new Set<string>();
  stages.forEach((s, i) => {
    if (s >= 0) out.add(`${i % w.width},${Math.floor(i / w.width)}=${s}`);
  });
  return out;
}

/** Apply a stream message's tree payload to a client-side copy. */
function applyTrees(client: Map<string, number>, s: SimRenderState): void {
  if (s.trees.full) client.clear();
  for (const t of s.trees.tiles) {
    const k = `${t.x},${t.y}`;
    if (t.stage < 0) client.delete(k);
    else client.set(k, t.stage);
  }
}

describe('renderState: the live world snapshot for seed 42', () => {
  it('contains the 8 starting villagers, every ecology tree and every ecology animal', () => {
    init(42);
    const s = renderState();

    expect(s.villagers.filter((v) => !v.dead)).toHaveLength(8);

    const trees = new Set(s.trees.tiles.map((t) => `${t.x},${t.y}=${t.stage}`));
    const eco = ecologyTrees();
    expect(eco.size).toBeGreaterThan(0);
    expect(s.trees.full).toBe(true);
    expect(s.trees.tiles).toHaveLength(eco.size);
    expect(trees).toEqual(eco);

    const animals = ww.ecology!.animals();
    expect(animals.length).toBeGreaterThan(0);
    expect(s.animals).toHaveLength(animals.length);
    const byId = new Map(s.animals.map((a) => [a.id, a]));
    for (const a of animals) {
      const r = byId.get(a.id);
      expect(r, `animal ${a.id}`).toBeDefined();
      expect(r!.species).toBe(a.species);
      expect([r!.x, r!.y]).toEqual([a.x, a.y]);
      expect(r!.state).toBe(a.state);
      expect(r!.direction).toBeGreaterThanOrEqual(0);
      expect(r!.direction).toBeLessThan(8);
    }
  });

  it('sends villagers with previous and current positions', () => {
    init(42);
    const first = streamRenderState();
    for (const v of first.villagers) {
      expect([v.prevX, v.prevY]).toEqual([v.x, v.y]);
    }
    for (let i = 0; i < 30; i++) tick();
    const before = new Map(first.villagers.map((v) => [v.id, v]));
    const next = streamRenderState();
    // prev is the position the client last received, so it can interpolate.
    for (const v of next.villagers) {
      const b = before.get(v.id)!;
      expect([v.prevX, v.prevY]).toEqual([b.x, b.y]);
    }
    expect(next.villagers.some((v) => v.x !== v.prevX || v.y !== v.prevY)).toBe(true);
  });

  it('sends buildings with id, type, stage and footprint once the council places one', () => {
    init(42);
    let s = renderState();
    for (let i = 0; i < 24 * 60 * 40 && s.buildings.length === 0; i++) {
      tick();
      if (i % 600 === 0) s = renderState();
    }
    s = renderState();
    expect(s.buildings.length).toBeGreaterThan(0);
    for (const b of s.buildings) {
      expect(typeof b.id).toBe('number');
      expect(typeof b.typeId).toBe('string');
      expect(b.stage).toMatch(/^(planned|cleared|materials delivered|under construction|active|damaged|abandoned|ruin)$/);
      expect(b.footprint.length).toBeGreaterThan(0);
    }
  });
});

describe('streamRenderState: trees once in full, then per-day diffs', () => {
  it('sends the full tree list first, nothing within a day, and a diff that keeps the client in sync', () => {
    init(42);
    const client = new Map<string, number>();
    const first = streamRenderState();
    expect(first.trees.full).toBe(true);
    applyTrees(client, first);

    tick();
    const sameDay = streamRenderState();
    expect(sameDay.trees.full).toBe(false);
    expect(sameDay.trees.tiles).toHaveLength(0);
    applyTrees(client, sameDay);

    // Run a game season (ticks are game minutes) so trees seed, grow and die.
    let changed = 0;
    for (let i = 0; i < 24 * 60 * 90; i++) {
      tick();
      if (i % 1440 === 0) {
        const s = streamRenderState();
        changed += s.trees.tiles.length;
        applyTrees(client, s);
      }
    }
    expect(changed).toBeGreaterThan(0);
    const last = streamRenderState();
    expect(last.trees.full).toBe(false);
    applyTrees(client, last);

    const expected = new Map([...ecologyTrees()].map((e) => e.split('=') as [string, string]).map(([k, s]) => [k, Number(s)]));
    expect(client.size).toBe(expected.size);
    expect(client).toEqual(expected);
    // A diff carries changed tiles only, far fewer than the full list.
    expect(last.trees.tiles.length).toBeLessThan(first.trees.tiles.length);
  }, 120_000);

  it('sends a full list again after a new world is initialised', () => {
    init(42);
    streamRenderState();
    init(7);
    expect(streamRenderState().trees.full).toBe(true);
  });
});

describe('directionOf: 8-way facing from a world-tile step (0 = screen south, clockwise)', () => {
  it('maps each step to its screen direction and keeps the old facing when still', () => {
    expect(directionOf(1, 1, 5)).toBe(0); // screen down
    expect(directionOf(0, 1, 5)).toBe(1); // south-west
    expect(directionOf(-1, 1, 5)).toBe(2); // west
    expect(directionOf(-1, 0, 5)).toBe(3); // north-west
    expect(directionOf(-1, -1, 5)).toBe(4); // north
    expect(directionOf(0, -1, 5)).toBe(5); // north-east
    expect(directionOf(1, -1, 5)).toBe(6); // east
    expect(directionOf(1, 0, 5)).toBe(7); // south-east
    expect(directionOf(0, 0, 3)).toBe(3);
  });
});
