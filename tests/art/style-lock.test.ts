/**
 * The style lock in assets/manifest.json: one palette (assets/style/palette.json)
 * and one PixelLab style reference image, checked by `npm run validate-art`.
 *
 * Every later art call passes this palette and reference, so the validator
 * insists that the lock is real: the palette is ~32 distinct hex colours,
 * the reference traces to a real PixelLab job made WITH that palette, and
 * every opaque pixel of the reference is one of the palette's colours.
 *
 * The default fixture (manifest-fixture.ts) carries a valid lock and passes;
 * each case below breaks exactly one thing.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  PALETTE,
  baseManifest,
  cleanupFixtures,
  fixture,
  hexToRgba,
  indexedPng,
  png,
  validate,
  type Json,
} from './manifest-fixture';

afterEach(cleanupFixtures);

function withStyle(mutate: (style: Json) => void, files: Record<string, Buffer> = {}) {
  const m = baseManifest({});
  mutate(m.style as Json);
  return validate(fixture(m, files));
}

const paletteFile = (colors: unknown): Record<string, Buffer> => ({
  'assets/style/palette.json': Buffer.from(JSON.stringify({ name: 'fixture', colors })),
});

const ref = (style: Json): Json => style.reference as Json;
const refPixellab = (style: Json): Json => ref(style).pixellab as Json;

describe('style lock', () => {
  it('passes a valid lock', () => {
    const r = withStyle(() => {});
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it.each([0, 1, 2, 3, 4])('decodes a reference written with PNG filter %i', (filter) => {
    // Varying neighbours make every filter predict differently; a wrong
    // unfilter yields colours outside the palette and fails.
    const image = png(12, 9, (x, y) => hexToRgba(PALETTE[(x * 5 + y * 7) % PALETTE.length]), filter);
    const r = withStyle(() => {}, { 'assets/style/reference.png': image });
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it('decodes an indexed-colour reference', () => {
    const image = indexedPng(10, 10, PALETTE, (x, y) => (x + y) % PALETTE.length);
    const r = withStyle(() => {}, { 'assets/style/reference.png': image });
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it('fails when style.palette is missing', () => {
    const r = withStyle((s) => delete s.palette);
    expect(r.status).toBe(1);
    expect(r.out).toContain('style.palette');
  });

  it('fails when the palette file is missing', () => {
    const r = withStyle((s) => (s.palette = 'assets/style/nope.json'));
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets/style/nope.json');
  });

  it.each([
    ['too few colours', PALETTE.slice(0, 8)],
    ['too many colours', [...PALETTE, ...PALETTE.map((h) => h.replace('#', '#1'))].map((h) => h.slice(0, 7))],
    ['a malformed colour', [...PALETTE.slice(0, 31), 'green']],
    ['a duplicate colour', [...PALETTE.slice(0, 31), PALETTE[0]]],
    ['not an array', 'earthy'],
  ])('fails on a palette with %s', (_why, colors) => {
    const r = withStyle(() => {}, paletteFile(colors));
    expect(r.status).toBe(1);
    expect(r.out).toContain('palette');
  });

  it('fails when style.reference is missing', () => {
    const r = withStyle((s) => delete s.reference);
    expect(r.status).toBe(1);
    expect(r.out).toContain('style.reference');
  });

  it('fails when the reference file is missing', () => {
    const r = withStyle((s) => (ref(s).file = 'assets/style/gone.png'));
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets/style/gone.png');
  });

  it('fails when the reference file is not a PNG', () => {
    const r = withStyle(() => {}, { 'assets/style/reference.png': Buffer.from('nope') });
    expect(r.status).toBe(1);
    expect(r.out).toContain('not a valid PNG');
  });

  it.each(['tool', 'id', 'params'])('fails when style.reference.pixellab.%s is missing', (field) => {
    const r = withStyle((s) => delete refPixellab(s)[field]);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`style.reference: pixellab.${field}`);
  });

  it('fails on an invented reference job id', () => {
    const r = withStyle((s) => (refPixellab(s).id = 'pl_style_reference'));
    expect(r.status).toBe(1);
    expect(r.out).toContain('pixellab.id');
  });

  it('fails when the reference was not generated with the locked palette', () => {
    const r = withStyle((s) => ((refPixellab(s).params as Json).palette = PALETTE.slice(1)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('params.palette');
  });

  it('fails when the reference params carry no palette at all', () => {
    const r = withStyle((s) => delete (refPixellab(s).params as Json).palette);
    expect(r.status).toBe(1);
    expect(r.out).toContain('params.palette');
  });

  it('fails when an opaque reference pixel is off the palette', () => {
    const image = png(8, 8, (x, y) => (x === 5 && y === 6 ? [0x12, 0x34, 0x56, 255] : hexToRgba(PALETTE[2])));
    const r = withStyle(() => {}, { 'assets/style/reference.png': image });
    expect(r.status).toBe(1);
    expect(r.out).toContain('#123456');
  });

  it('ignores the colour of fully transparent reference pixels', () => {
    const image = png(8, 8, (x) => (x < 4 ? [0x12, 0x34, 0x56, 0] : hexToRgba(PALETTE[2])));
    const r = withStyle(() => {}, { 'assets/style/reference.png': image });
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it('fails on a fully transparent reference (nothing locked)', () => {
    const r = withStyle(() => {}, { 'assets/style/reference.png': png(8, 8) });
    expect(r.status).toBe(1);
    expect(r.out).toContain('no opaque pixels');
  });
});
