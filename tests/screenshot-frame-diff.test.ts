import { describe, it, expect } from 'vitest';
import {
  frameDiffProblems,
  identicalVillagerShare,
  indicatorKey,
  villagerBoxes,
  MAX_IDENTICAL_VILLAGER_SHARE,
  canvasPixels,
  // @ts-expect-error plain .mjs script without type declarations
} from '../scripts/screenshot-frame-diff.mjs';

/** A W x H frame of textured ground (a pattern, so a moved sprite always
 *  leaves different pixels behind) with 16 x 16 "villagers" painted at their
 *  feet, all multiplied by a light tint like the lighting system's. */
const W = 160;
const H = 120;
interface V {
  id: number;
  screen: { x: number; y: number } | null;
  zoom: number;
  drawn: boolean;
  carry: string | null;
}
function frame(
  villagers: V[],
  tint: [number, number, number] = [1, 1, 1],
  progress = { stockpileGoods: 10, stages: {} },
) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = 60 + ((x * 7 + y * 3) % 90);
      rgba[i + 1] = 110 + ((x * 5 + y * 11) % 80);
      rgba[i + 2] = 40 + ((x * 13 + y) % 60);
      rgba[i + 3] = 255;
    }
  }
  for (const v of villagers) {
    const foot = v.screen;
    if (!v.drawn || !foot) continue;
    for (let y = foot.y - 16; y < foot.y; y++) {
      for (let x = foot.x - 8; x < foot.x + 8; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = (y * W + x) * 4;
        rgba[i] = 230;
        rgba[i + 1] = 200 - (x - foot.x) * 6;
        rgba[i + 2] = 90 + (y % 4) * 30;
      }
    }
  }
  for (let i = 0; i < rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(rgba[i + c] * tint[c]);
  }
  return { width: W, height: H, rgba, villagers, progress };
}
const villager = (id: number, x: number, y: number, extra: Partial<V> = {}): V => ({
  id,
  screen: { x, y },
  zoom: 0.5,
  drawn: true,
  carry: null,
  ...extra,
});
const NIGHT: [number, number, number] = [0x7c / 255, 0x8c / 255, 0xd0 / 255];

describe('canvasPixels: the canvas cut out of a page screenshot', () => {
  it('keeps the canvas box, so villager screen pixels index it', () => {
    const page = { width: 4, height: 3, rgba: new Uint8Array(4 * 3 * 4).map((_, i) => Math.floor(i / 4)) };
    const cut = canvasPixels(page, { x: 1, y: 1, width: 2, height: 5 });
    expect(cut.width).toBe(2);
    expect(cut.height).toBe(2); // clipped to the page
    expect([cut.rgba[0], cut.rgba[4], cut.rgba[8], cut.rgba[12]]).toEqual([5, 6, 9, 10]);
    expect(() => canvasPixels(page, null)).toThrow(/bounding box/);
  });
});

describe('villagerBoxes: the canvas pixels a villager sprite can cover', () => {
  it('a box around each drawn villager foot, scaled by zoom and clipped to the frame', () => {
    const boxes = villagerBoxes(
      [
        villager(1, 80, 60),
        villager(2, 2, 2),
        villager(3, 50, 50, { drawn: false }),
        villager(4, 0, 0, { screen: null }),
      ],
      W,
      H,
    );
    expect(boxes).toHaveLength(2);
    const [a, b] = boxes;
    expect(a.x0).toBeLessThan(80 - 8);
    expect(a.x1).toBeGreaterThan(80 + 8);
    expect(a.y0).toBeLessThan(60 - 16);
    expect(a.y1).toBeGreaterThanOrEqual(60);
    expect(b).toMatchObject({ x0: 0, y0: 0 });
    // Zoom 2 doubles the box.
    const [z2] = villagerBoxes([villager(1, 80, 60, { zoom: 1 })], W, H);
    expect(z2.x1 - z2.x0).toBeGreaterThan(a.x1 - a.x0);
  });
});

describe('identicalVillagerShare: how much of the villager pixels stayed the same', () => {
  it('frozen villagers on an unchanged frame are all identical', () => {
    const vs = [villager(1, 40, 40), villager(2, 100, 80)];
    const { identical, total } = identicalVillagerShare([frame(vs), frame(vs)]);
    expect(total).toBeGreaterThan(0);
    expect(identical / total).toBe(1);
  });

  it('frozen villagers stay identical when day turns to night: the light tint is factored out', () => {
    const vs = [villager(1, 40, 40), villager(2, 100, 80)];
    const { identical, total } = identicalVillagerShare([frame(vs), frame(vs, NIGHT), frame(vs)]);
    expect(identical / total).toBeGreaterThan(0.95);
  });

  it('villagers that walked leave and reach changed pixels', () => {
    const a = [villager(1, 40, 40), villager(2, 100, 80)];
    const b = [villager(1, 70, 50), villager(2, 120, 100)];
    const { identical, total } = identicalVillagerShare([frame(a), frame(b, NIGHT)]);
    expect(identical / total).toBeLessThan(MAX_IDENTICAL_VILLAGER_SHARE);
  });

  it('a pixel counts as identical only when it never changed in the whole sequence', () => {
    // Two villagers work in place for seven frames, then go indoors to sleep:
    // a live town. Six of seven frame pairs match; across the sequence every
    // pixel under them changed.
    const working = [villager(1, 40, 40), villager(2, 100, 80)];
    const asleep = working.map((v) => ({ ...v, drawn: false }));
    const day = Array.from({ length: 7 }, () => frame(working));
    const { identical, total } = identicalVillagerShare([...day, frame(asleep)]);
    expect(identical / total).toBeLessThan(MAX_IDENTICAL_VILLAGER_SHARE);
    // The same frames without the night indoors: frozen.
    const frozen = identicalVillagerShare([...day, frame(working)]);
    expect(frozen.identical / frozen.total).toBe(1);
  });

  it('a sprite stuck where the villager used to be is caught: the mask follows the data', () => {
    // The page reports villager 1 moving, but the frame still draws it at 40,40.
    const drawnStuck = frame([villager(1, 40, 40)]);
    const reportedA = { ...frame([villager(1, 40, 40)]), villagers: [villager(1, 70, 90)] };
    const reportedB = { ...drawnStuck, villagers: [villager(1, 120, 30)] };
    const { identical, total } = identicalVillagerShare([reportedA, reportedB]);
    expect(identical / total).toBe(1);
  });
});

describe('indicatorKey: the work-progress and carry indicator of a frame', () => {
  it('changes with a carried load, the stockpile or a building stage, not with position', () => {
    const base = frame([villager(1, 40, 40)]);
    expect(indicatorKey(frame([villager(1, 90, 90)]))).toBe(indicatorKey(base));
    expect(indicatorKey(frame([villager(1, 40, 40, { carry: 'log' })]))).not.toBe(indicatorKey(base));
    expect(indicatorKey(frame([villager(1, 40, 40)], undefined, { stockpileGoods: 11, stages: {} }))).not.toBe(
      indicatorKey(base),
    );
    expect(
      indicatorKey(frame([villager(1, 40, 40)], undefined, { stockpileGoods: 10, stages: { 3: 'built' } })),
    ).not.toBe(indicatorKey(base));
  });
});

describe('frameDiffProblems: the watched-sequence acceptance', () => {
  const moving = [
    frame([villager(1, 40, 40), villager(2, 100, 80)]),
    frame([villager(1, 60, 50, { carry: 'log' }), villager(2, 120, 90)], NIGHT),
    frame([villager(1, 90, 70), villager(2, 130, 110)]),
  ];

  it('a live sequence passes', () => {
    expect(frameDiffProblems(moving)).toEqual([]);
  });

  it('frozen villagers fail, even with the light changing between frames', () => {
    const vs = [villager(1, 40, 40), villager(2, 100, 80, { carry: 'log' })];
    const problems: string[] = frameDiffProblems([frame(vs), frame(vs, NIGHT), frame(vs)]);
    expect(problems.join('\n')).toMatch(/villager pixels .*identical/);
  });

  it('an indicator that never changes fails, even while villagers walk', () => {
    const still = moving.map((f) => ({ ...f, villagers: f.villagers.map((v: V) => ({ ...v, carry: null })) }));
    const problems: string[] = frameDiffProblems(still);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/indicator never changed/);
  });

  it('a sequence with no villager drawn cannot prove anything and fails', () => {
    const asleep = moving.map((f) => ({ ...f, villagers: f.villagers.map((v: V) => ({ ...v, drawn: false })) }));
    expect(frameDiffProblems(asleep).join('\n')).toMatch(/no villager drawn/);
  });
});
