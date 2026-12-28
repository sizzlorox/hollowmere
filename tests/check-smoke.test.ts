/** The judgement of scripts/check-smoke.mjs: what counts as smoke that moves
 *  and stays low, on made-up frames and puffs. */
import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { changedPixels, plumeBox, puffRise, smokeProblems } from '../scripts/check-smoke.mjs';

const frame = (width: number, height: number, lit: [number, number][] = []) => {
  const rgba = new Uint8Array(width * height * 4);
  for (const [x, y] of lit) rgba[(y * width + x) * 4] = 200;
  return { width, height, rgba };
};

describe('check-smoke', () => {
  it('counts only pixels that changed inside the plume box', () => {
    const box = { left: 0, right: 5, top: 0, bottom: 5 };
    expect(
      changedPixels(
        frame(10, 10),
        frame(10, 10, [
          [1, 1],
          [4, 4],
          [8, 8],
        ]),
        box,
      ),
    ).toBe(2);
    expect(changedPixels(frame(10, 10), frame(10, 10), box)).toBe(0);
  });

  it('the plume box sits above the chimney and grows with zoom', () => {
    const at = { x: 100, y: 200 };
    expect(plumeBox(at, 1).bottom).toBe(200);
    expect(200 - plumeBox(at, 2).top).toBe(2 * (200 - plumeBox(at, 1).top));
  });

  it('a puff rises from the nearest chimney below it, in zoom 1 px', () => {
    const state = {
      zoom: 2,
      emitters: [
        { x: 100, y: 200 },
        { x: 110, y: 400 },
      ],
    };
    expect(puffRise({ x: 104, y: 160 }, state)).toBe(20);
  });

  it('fails smoke that is missing, frozen or as tall as a villager; passes a low moving wisp', () => {
    expect(smokeProblems([], [])).toHaveLength(1);
    expect(smokeProblems([[40, 0, 50]], [10])[0]).toMatch(/stands still/);
    expect(smokeProblems([[40, 30, 50]], [10, 55])[0]).toMatch(/55 px above/);
    expect(
      smokeProblems(
        [
          [40, 30, 50],
          [0, 0, 0],
        ],
        [10, 28],
      ),
    ).toEqual([]);
  });
});
