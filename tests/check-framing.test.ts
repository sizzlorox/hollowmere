import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { framingProblems } from '../scripts/check-framing.mjs';

const view = { width: 1280, height: 800 };
const panel = (id: string, left: number, top: number, right: number, bottom: number) => ({ id, rect: { left, top, right, bottom } });
const sprite = (key: string, left: number, top: number, right: number, bottom: number) => ({ kind: key.split(':')[1], key, left, top, right, bottom });

describe('framingProblems', () => {
  const boxes = [panel('hud', 10, 10, 1270, 56), panel('inspector', 950, 62, 1272, 130)];

  it('passes a town drawn whole in the clear map', () => {
    const town = { total: 2, rects: [sprite('1:villager:1', 400, 300, 432, 348), sprite('1:building:9', 500, 200, 628, 330)] };
    expect(framingProblems(view, boxes, town)).toEqual([]);
  });

  it('flags a sprite under a panel, one cut by the edge, and culled ones', () => {
    const town = {
      total: 4,
      rects: [sprite('1:villager:1', 1000, 100, 1032, 148), sprite('1:building:9', -20, 300, 108, 430), sprite('1:villager:2', 400, 300, 432, 348)],
    };
    expect(framingProblems(view, boxes, town)).toEqual([
      '1 of 4 off screen (culled)',
      '1:villager:1 under #inspector at (1000,100)',
      '1:building:9 cut by the canvas edge at (-20,300)',
    ]);
  });

  it('fails an empty world rather than passing it', () => {
    expect(framingProblems(view, boxes, { total: 0, rects: [] })).toEqual(['no villagers or buildings in the world']);
  });
});
