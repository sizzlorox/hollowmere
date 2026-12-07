/**
 * Villager variants: child, elder, sick and three adult outfits, each with a
 * walk and an idle sheet (assets/manifest.d/villager-variants.json).
 *
 * Every variant is DERIVED from the base villager's real PixelLab sheets by
 * scripts/derive-villager-variant.js, following a recipe recorded in the
 * manifest entry (palette swaps, a stoop, a smaller body). The tests read the
 * real manifest and PNGs: each checked-in sheet must be exactly what its
 * recorded recipe makes from the base sheet, so the manifest documents how
 * every pixel came to be. They also pin what the variants promise on screen:
 * a child is much smaller than an adult, an elder is stooped and grey, the
 * sick are pale and slower, and the outfits differ in clothing only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { deriveSheet } from '../../scripts/derive-villager-variant.js';
import { REPO, validate } from './manifest-fixture';
import { VILLAGER_OUTFITS, BASE_VILLAGER } from '../../src/renderer/game-id.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const manifest: Json = readManifest(REPO).manifest!;
const fragment: Json = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.d', 'villager-variants.json'), 'utf8'));
const palette = new Set<string>(JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors);
const entry = (key: string): Json => manifest.assets[key];
const sheet = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, entry(key).file)));

const OUTFITS = [...VILLAGER_OUTFITS.male, ...VILLAGER_OUTFITS.female].filter((v) => v !== BASE_VILLAGER);
const VARIANTS = ['villager_child', 'villager_elder', 'villager_sick', ...OUTFITS];
const ACTIONS = ['walk', 'idle'] as const;
const BASE_CHARACTER = entry('character/villager_base').pixellab.id as string;

const hex = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((j) => img.rgba[i + j].toString(16).padStart(2, '0')).join('');

/** Opaque bounding box of one cell. */
function box(img: DecodedPng, fw: number, fh: number, col: number, row: number) {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (img.rgba[((row * fh + y) * img.width + col * fw + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  return { minX, minY, maxX, maxY, h: maxY - minY + 1, w: maxX - minX + 1 };
}

/** Colour counts of one cell. */
function colours(img: DecodedPng, fw: number, fh: number, col: number, row: number): Map<string, number> {
  const out = new Map<string, number>();
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const i = ((row * fh + y) * img.width + col * fw + x) * 4;
      if (img.rgba[i + 3] === 0) continue;
      const c = hex(img, i);
      out.set(c, (out.get(c) ?? 0) + 1);
    }
  }
  return out;
}

describe('deriveSheet (scripts/derive-villager-variant.js)', () => {
  // A 1-direction sheet of one 6x6 cell: a 2x4 body standing on row 4.
  const O = [30, 26, 23, 255]; // outline #1e1a17
  const T = [181, 162, 138, 255]; // tunic #b5a28a
  const make = (rows: string[]) => {
    const rgba = new Uint8Array(6 * 6 * 4);
    rows.forEach((r, y) => [...r].forEach((ch, x) => rgba.set(ch === 'O' ? O : ch === 'T' ? T : [0, 0, 0, 0], (y * 6 + x) * 4)));
    return { width: 6, height: 6, rgba };
  };
  const fd = { frameWidth: 6, frameHeight: 6, frameCount: 1, directions: 1 };
  const src = make(['......', '..OO..', '..TT..', '..TT..', '..OO..', '......']);
  const at = (rgba: Uint8Array, x: number, y: number) => rgba[(y * 6 + x) * 4 + 3] === 0 ? '.' : rgba[(y * 6 + x) * 4] === 30 ? 'O' : 'T';
  const draw = (rgba: Uint8Array) => [0, 1, 2, 3, 4, 5].map((y) => [0, 1, 2, 3, 4, 5].map((x) => at(rgba, x, y)).join(''));

  it('map recolours only the listed colours inside the rows it names (counted up from the foot)', () => {
    const out = deriveSheet(src, fd, [3, 4], [{ op: 'map', fromFoot: [2, 1], colours: { '#b5a28a': '#1e1a17' } }]);
    expect(draw(out)).toEqual(['......', '..OO..', '..OO..', '..OO..', '..OO..', '......']);
    const none = deriveSheet(src, fd, [3, 4], [{ op: 'map', fromFoot: [0, 0], colours: { '#b5a28a': '#1e1a17' } }]);
    expect(draw(none)).toEqual(draw(src.rgba));
  });

  it('map with halfWidth leaves columns further than that from the foot alone (a tool held out)', () => {
    const wide = make(['......', '..OO..', 'TTTT..', '..TT..', '..OO..', '......']);
    const out = deriveSheet(wide, fd, [3, 4], [{ op: 'map', halfWidth: 1, colours: { '#b5a28a': '#1e1a17' } }]);
    expect(draw(out)).toEqual(['......', '..OO..', 'TTOO..', '..OO..', '..OO..', '......']);
  });

  it('sink drops everything above a row onto it, shortening the body and leaving the feet', () => {
    const out = deriveSheet(src, fd, [3, 4], [{ op: 'sink', above: 2, by: 1, lean: 0 }]);
    expect(draw(out)).toEqual(['......', '......', '..OO..', '..TT..', '..OO..', '......']);
  });

  it('scale shrinks the body about the foot anchor and re-outlines its edge', () => {
    const big = make(['.OOOO.', '.OTTO.', '.OTTO.', '.OTTO.', '.OOOO.', '......']);
    const out = deriveSheet(big, fd, [3, 4], [{ op: 'scale', factor: 0.5 }]);
    const b = box({ width: 6, height: 6, rgba: out }, 6, 6, 0, 0);
    expect(b.maxY).toBe(4); // feet stay on the anchor row
    expect(b.h).toBeLessThanOrEqual(3);
    expect(b.w).toBeLessThanOrEqual(3);
    // every remaining edge pixel is outline
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) if (at(out, x, y) === 'T') {
      expect([at(out, x - 1, y), at(out, x + 1, y), at(out, x, y - 1), at(out, x, y + 1)]).not.toContain('.');
    }
  });
});

describe('villager variant art', () => {
  it('passes npm run validate-art with every variant registered', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    for (const v of VARIANTS) for (const a of ACTIONS) expect(manifest.assets).toHaveProperty(`animation/${v}/${a}`);
  });

  it('the fragment registers only villager variant animations', () => {
    for (const key of Object.keys(fragment.assets)) expect(key).toMatch(/^animation\/villager_(?!base\/)[a-z]+\/[a-z]+$/);
  });

  const FRAGMENT_KEYS = Object.keys(fragment.assets).map((k) => k.split('/').slice(1) as [string, string]);

  it('outfits also chop, so a dyed villager keeps its colours at work', () => {
    for (const o of OUTFITS) expect(fragment.assets).toHaveProperty(`animation/${o}/chop`);
  });

  it.each(FRAGMENT_KEYS)(
    '%s %s is exactly its recorded recipe applied to the base PixelLab sheet',
    (variant, action) => {
      const e = entry(`animation/${variant}/${action}`);
      const d = e.derivation;
      expect(d.script).toBe('scripts/derive-villager-variant.js');
      expect(d.from).toBe(`animation/villager_base/${action}`);
      const base = entry(d.from);
      // Provenance: the PixelLab animation and character the pixels came from.
      expect(e.pixellab.tool).toBe(base.pixellab.tool);
      expect(e.pixellab.id).toBe(base.pixellab.id);
      expect(e.pixellab.characterId).toBe(BASE_CHARACTER);
      expect(e.anchor).toEqual(base.anchor);
      expect({ ...e.frameData, animations: undefined }).toEqual({ ...base.frameData, animations: undefined });
      const want = deriveSheet(sheet(d.from), base.frameData, base.anchor, d.ops);
      expect(Buffer.from(sheet(`animation/${variant}/${action}`).rgba).equals(Buffer.from(want))).toBe(true);
    },
  );

  it.each(FRAGMENT_KEYS)('%s %s draws only locked palette colours', (v, a) => {
    const img = sheet(`animation/${v}/${a}`);
    const off = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) if (img.rgba[i + 3] > 0 && !palette.has(hex(img, i))) off.add(hex(img, i));
    expect([...off]).toEqual([]);
  });

  /** Mean body height over every cell of a sheet. */
  const meanHeight = (key: string) => {
    const fd = entry(key).frameData;
    const img = sheet(key);
    const cols = fd.frameCount / fd.directions;
    let sum = 0;
    for (let r = 0; r < fd.directions; r++) for (let c = 0; c < cols; c++) sum += box(img, fd.frameWidth, fd.frameHeight, c, r).h;
    return sum / (fd.directions * cols);
  };

  it.each(ACTIONS)('a child is at most 80%% of an adult tall, and narrower (%s)', (a) => {
    const adult = meanHeight(`animation/villager_base/${a}`);
    expect(meanHeight(`animation/villager_child/${a}`)).toBeLessThanOrEqual(adult * 0.8);
    const fd = entry(`animation/villager_base/${a}`).frameData;
    const child = box(sheet(`animation/villager_child/${a}`), fd.frameWidth, fd.frameHeight, 0, 0);
    const base = box(sheet(`animation/villager_base/${a}`), fd.frameWidth, fd.frameHeight, 0, 0);
    expect(child.w).toBeLessThan(base.w);
  });

  it.each(ACTIONS)('an elder is stooped (shorter, head leaning forward side-on) and grey-haired (%s)', (a) => {
    const adult = meanHeight(`animation/villager_base/${a}`);
    const elder = meanHeight(`animation/villager_elder/${a}`);
    expect(elder).toBeLessThanOrEqual(adult - 2);
    expect(elder).toBeGreaterThan(adult * 0.85); // still a grown-up, not a child
    const fd = entry(`animation/villager_base/${a}`).frameData;
    const east = fd.directionOrder.indexOf('east');
    const headX = (key: string) => box(sheet(key), fd.frameWidth, fd.frameHeight, 0, east).maxX;
    expect(headX(`animation/villager_elder/${a}`)).toBeGreaterThan(headX(`animation/villager_base/${a}`));
    const grey = colours(sheet(`animation/villager_elder/${a}`), fd.frameWidth, fd.frameHeight, 0, 0);
    expect((grey.get('#a4a8a6') ?? 0) + (grey.get('#7e8486') ?? 0)).toBeGreaterThan(15);
  });

  it.each(ACTIONS)('the sick are pale (no warm skin left) and play slower (%s)', (a) => {
    const fd = entry(`animation/villager_base/${a}`).frameData;
    const sick = colours(sheet(`animation/villager_sick/${a}`), fd.frameWidth, fd.frameHeight, 0, 0);
    const well = colours(sheet(`animation/villager_base/${a}`), fd.frameWidth, fd.frameHeight, 0, 0);
    expect(well.get('#c79f6e') ?? 0).toBeGreaterThan(10);
    expect(sick.get('#c79f6e') ?? 0).toBe(0);
    expect(entry(`animation/villager_sick/${a}`).frameData.animations[a].fps).toBeLessThan(fd.animations[a].fps);
  });

  it.each(ACTIONS)('each outfit changes the tunic colour, and no two outfits share a tunic (%s)', (a) => {
    const fd = entry(`animation/villager_base/${a}`).frameData;
    const tunic = (key: string) => {
      const c = colours(sheet(key), fd.frameWidth, fd.frameHeight, 0, 0);
      c.delete('#1e1a17'); // outline and hair
      c.delete('#2e2722');
      return [...c.entries()].sort((x, y) => y[1] - x[1])[0][0]; // then the commonest colour is the tunic
    };
    const seen = new Set([tunic(`animation/villager_base/${a}`)]);
    for (const o of OUTFITS) {
      const t = tunic(`animation/${o}/${a}`);
      expect(seen.has(t)).toBe(false);
      seen.add(t);
      // Outfits keep the body: same silhouette as the base villager.
      expect(box(sheet(`animation/${o}/${a}`), fd.frameWidth, fd.frameHeight, 0, 0)).toEqual(
        box(sheet(`animation/villager_base/${a}`), fd.frameWidth, fd.frameHeight, 0, 0),
      );
    }
  });
});
