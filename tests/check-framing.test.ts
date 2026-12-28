import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { daylightProblems, framingProblems, populationProblems } from '../scripts/check-framing.mjs';

const view = { width: 1280, height: 800 };
const panel = (id: string, left: number, top: number, right: number, bottom: number) => ({
  id,
  rect: { left, top, right, bottom },
});
const sprite = (key: string, left: number, top: number, right: number, bottom: number) => ({
  kind: key.split(':')[1],
  key,
  left,
  top,
  right,
  bottom,
});

describe('framingProblems', () => {
  const boxes = [panel('hud', 10, 10, 1270, 56), panel('inspector', 950, 62, 1272, 130)];

  it('passes a town drawn whole in the clear map', () => {
    const town = {
      total: 2,
      rects: [sprite('1:villager:1', 400, 300, 432, 348), sprite('1:building:9', 500, 200, 628, 330)],
    };
    expect(framingProblems(view, boxes, town)).toEqual([]);
  });

  it('flags a sprite under a panel, one cut by the edge, and culled ones', () => {
    const town = {
      total: 4,
      rects: [
        sprite('1:villager:1', 1000, 100, 1032, 148),
        sprite('1:building:9', -20, 300, 108, 430),
        sprite('1:villager:2', 400, 300, 432, 348),
      ],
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

describe('populationProblems', () => {
  const hud = 'Year 1 M1 day 1 · Spring · 00:07 · 6 °C rain · 8 people · food 1998 kg · 2 buildings';
  const villagers = (n: number) =>
    Array.from({ length: n }, (_, i) => sprite(`1:villager:${i}`, 400 + i * 40, 300, 432 + i * 40, 348));
  const house = sprite('1:building:9', 500, 200, 628, 330);

  it('passes when the drawn villager sprites match the population the HUD reports', () => {
    expect(populationProblems(hud, { total: 10, rects: [...villagers(8), house] })).toEqual([]);
  });

  it('flags villagers missing from the frame, counting only villager sprites', () => {
    // 7 villagers and a building are 8 sprites, but only 7 people.
    expect(populationProblems(hud, { total: 9, rects: [...villagers(7), house] })).toEqual([
      '7 villager sprites drawn for 8 people',
    ]);
  });

  it('flags more villager sprites than people (a dead one still drawn)', () => {
    expect(populationProblems(hud, { total: 9, rects: villagers(9) })).toEqual([
      '9 villager sprites drawn for 8 people',
    ]);
  });

  it('fails a HUD without a population rather than passing it', () => {
    expect(populationProblems('Year 1 M1 day 1', { total: 8, rects: villagers(8) })).toEqual([
      'HUD shows no population',
    ]);
    expect(populationProblems('0 people', { total: 0, rects: [] })).toEqual(['HUD shows no population']);
  });
});

describe('daylightProblems', () => {
  const at = (hhmm: string) => `Year 1 M1 day 1 · Spring · ${hhmm} · 6 °C · 8 people`;

  it('passes a HUD hour inside the daylight window', () => {
    expect(daylightProblems(at('07:00'), [7, 18])).toEqual([]);
    expect(daylightProblems(at('17:59'), [7, 18])).toEqual([]);
  });

  it('flags the night opening the game used to show (02:13 in the rain)', () => {
    expect(daylightProblems(at('02:13'), [7, 18])).toEqual(['HUD time 02:13 is outside daylight 07:00-18:00']);
    expect(daylightProblems(at('00:00'), [7, 18])).toEqual(['HUD time 00:00 is outside daylight 07:00-18:00']);
    expect(daylightProblems(at('18:00'), [7, 18])).toEqual(['HUD time 18:00 is outside daylight 07:00-18:00']);
  });

  it('fails a HUD with no time rather than passing it', () => {
    expect(daylightProblems('8 people', [7, 18])).toEqual(['HUD shows no time']);
  });
});
