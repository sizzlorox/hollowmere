/**
 * The disrepair tint on buildings marks damage where the art cannot: on a
 * placeholder, or on art borrowed from another stage. Over a stage's own art
 * (damaged roofs with holes, a burnt ruin) it only muddied the picture: the
 * new winter damaged art drew beige snow next to white ground.
 */
import { describe, it, expect } from 'vitest';
import { buildingStageTint } from '../../src/renderer/frame.js';

const WHITE = 0xffffff;

describe('buildingStageTint', () => {
  it('leaves a building in good repair untinted', () => {
    expect(buildingStageTint('active', 'building/mill/active/Winter')).toBe(WHITE);
    expect(buildingStageTint('under-construction', null)).toBe(WHITE);
  });

  it('does not tint a damaged or ruined building drawn with its own stage art, in any season', () => {
    expect(buildingStageTint('damaged', 'building/mill/damaged/Winter')).toBe(WHITE);
    expect(buildingStageTint('damaged', 'building/mill/damaged/Summer')).toBe(WHITE);
    expect(buildingStageTint('ruin', 'building/tent/ruin/Summer')).toBe(WHITE);
  });

  it('tints a damaged or ruined building drawn as a placeholder or with another stage art', () => {
    expect(buildingStageTint('damaged', null)).not.toBe(WHITE);
    expect(buildingStageTint('damaged', 'building/mill/active/Summer')).not.toBe(WHITE);
    expect(buildingStageTint('ruin', 'building/mill/damaged/Summer')).not.toBe(WHITE);
  });

  it('keeps tinting abandoned: its art is the damaged picture, so the tint is what tells them apart', () => {
    expect(buildingStageTint('abandoned', 'building/mill/abandoned/Winter')).not.toBe(WHITE);
    expect(buildingStageTint('abandoned', 'building/mill/abandoned/Winter')).not.toBe(
      buildingStageTint('damaged', null),
    );
  });
});
