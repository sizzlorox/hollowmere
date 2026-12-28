/**
 * Villager variants: child, elder, sick and three adult outfits, each with a
 * walk and an idle sheet (assets/manifest.d/villager-variants.json).
 *
 * Every variant is real PixelLab art (task 50, 2026-12-21): an
 * animate_character animation of the variant's own character (a
 * create_character_state of the base villager, the woman villager made with
 * create_character, or the child made with create_character), written into
 * the manifest by scripts/villager-manifest.js from
 * assets/characters/villager/villager.spec.json. The tests read the real
 * manifest and PNGs and pin what the variants promise on screen: a child is
 * much smaller than an adult, an elder is grey but grown, the sick are pale
 * and slower, each outfit has its own colour, and the women's outfits are
 * worn by a woman, not by the base man.
 *
 * deriveSheet (scripts/derive-villager-variant.js) made the stand-ins these
 * replaced; its unit tests stay while the script does.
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
  let minX = Infinity,
    minY = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (img.rgba[((row * fh + y) * img.width + col * fw + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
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
    rows.forEach((r, y) =>
      [...r].forEach((ch, x) => rgba.set(ch === 'O' ? O : ch === 'T' ? T : [0, 0, 0, 0], (y * 6 + x) * 4)),
    );
    return { width: 6, height: 6, rgba };
  };
  const fd = { frameWidth: 6, frameHeight: 6, frameCount: 1, directions: 1 };
  const src = make(['......', '..OO..', '..TT..', '..TT..', '..OO..', '......']);
  const at = (rgba: Uint8Array, x: number, y: number) =>
    rgba[(y * 6 + x) * 4 + 3] === 0 ? '.' : rgba[(y * 6 + x) * 4] === 30 ? 'O' : 'T';
  const draw = (rgba: Uint8Array) =>
    [0, 1, 2, 3, 4, 5].map((y) => [0, 1, 2, 3, 4, 5].map((x) => at(rgba, x, y)).join(''));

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
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < 6; x++)
        if (at(out, x, y) === 'T') {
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
    for (const key of Object.keys(fragment.assets))
      expect(key).toMatch(/^animation\/villager_(?!base\/)[a-z]+\/[a-z]+$/);
  });

  const FRAGMENT_KEYS = Object.keys(fragment.assets).map((k) => k.split('/').slice(1) as [string, string]);

  it('outfits also chop, so a dyed villager keeps its colours at work', () => {
    for (const o of OUTFITS) expect(fragment.assets).toHaveProperty(`animation/${o}/chop`);
  });

  it.each(FRAGMENT_KEYS)(
    "%s %s is a paid PixelLab animation of the variant's own character, not a recolour of the base",
    (variant, action) => {
      const e = entry(`animation/${variant}/${action}`);
      expect(e.derivation).toBeUndefined();
      expect(e.pixellab.tool).toBe('animate_character');
      expect(e.pixellab.chargedGenerations).toBeGreaterThan(0);
      expect(e.pixellab.characterId).not.toBe(BASE_CHARACTER);
      const base = entry(`animation/villager_base/${action}`);
      if (base) expect(e.pixellab.id).not.toBe(base.pixellab.id);
      // Every sheet of one variant animates the same character.
      const own = Object.keys(fragment.assets).filter((k) => k.split('/')[1] === variant);
      expect(new Set(own.map((k) => entry(k).pixellab.characterId))).toEqual(new Set([e.pixellab.characterId]));
    },
  );

  it("the women's outfits are worn by the woman villager, a character of her own", () => {
    const [woad, madder] = VILLAGER_OUTFITS.female.map((o) => entry(`animation/${o}/walk`).pixellab);
    expect(woad.character.tool).toBe('create_character');
    expect(woad.character.sourceId).toBeUndefined();
    expect(woad.character.params.description).toMatch(/woman/);
    expect(madder.character.sourceId).toBe(woad.characterId);
    for (const m of VILLAGER_OUTFITS.male.filter((o) => o !== BASE_VILLAGER)) {
      expect(entry(`animation/${m}/walk`).pixellab.character.sourceId).toBe(BASE_CHARACTER);
    }
  });

  it.each(FRAGMENT_KEYS)('%s %s draws only locked palette colours', (v, a) => {
    const img = sheet(`animation/${v}/${a}`);
    const off = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4)
      if (img.rgba[i + 3] > 0 && !palette.has(hex(img, i))) off.add(hex(img, i));
    expect([...off]).toEqual([]);
  });

  /** Mean body height over every cell of a sheet. */
  const meanHeight = (key: string) => {
    const fd = entry(key).frameData;
    const img = sheet(key);
    const cols = fd.frameCount / fd.directions;
    let sum = 0;
    for (let r = 0; r < fd.directions; r++)
      for (let c = 0; c < cols; c++) sum += box(img, fd.frameWidth, fd.frameHeight, c, r).h;
    return sum / (fd.directions * cols);
  };
  /** Bounding box and colour counts of south frame 0, each sheet at its own cell size. */
  const south0 = (key: string) => {
    const fd = entry(key).frameData;
    return {
      box: box(sheet(key), fd.frameWidth, fd.frameHeight, 0, 0),
      colours: colours(sheet(key), fd.frameWidth, fd.frameHeight, 0, 0),
    };
  };

  /** Mean opaque pixels per cell of a sheet (size-independent, unlike a box width a big head can stretch). */
  const meanArea = (key: string) => {
    const fd = entry(key).frameData;
    const img = sheet(key);
    let n = 0;
    for (let i = 3; i < img.rgba.length; i += 4) if (img.rgba[i] > 0) n++;
    return n / fd.frameCount;
  };

  it.each(ACTIONS)('a child is at most 80%% of an adult tall, and covers less than 80%% of its area (%s)', (a) => {
    const adult = meanHeight(`animation/villager_base/${a}`);
    expect(meanHeight(`animation/villager_child/${a}`)).toBeLessThanOrEqual(adult * 0.8);
    expect(meanArea(`animation/villager_child/${a}`)).toBeLessThan(meanArea(`animation/villager_base/${a}`) * 0.8);
  });

  it.each(ACTIONS)('an elder is grey-haired and still grown, not child-sized (%s)', (a) => {
    const adult = meanHeight(`animation/villager_base/${a}`);
    expect(meanHeight(`animation/villager_elder/${a}`)).toBeGreaterThan(adult * 0.85);
    const grey = (key: string) => {
      const c = south0(key).colours;
      return (c.get('#a4a8a6') ?? 0) + (c.get('#7e8486') ?? 0);
    };
    expect(grey(`animation/villager_base/${a}`)).toBe(0);
    expect(grey(`animation/villager_elder/${a}`)).toBeGreaterThan(15);
  });

  it.each(ACTIONS)('the sick are pale (no warm skin left) and play slower (%s)', (a) => {
    const sick = south0(`animation/villager_sick/${a}`).colours;
    const well = south0(`animation/villager_base/${a}`).colours;
    expect(well.get('#c79f6e') ?? 0).toBeGreaterThan(10);
    expect(sick.get('#c79f6e') ?? 0).toBe(0);
    expect(entry(`animation/villager_sick/${a}`).frameData.animations[a].fps).toBeLessThan(
      entry(`animation/villager_base/${a}`).frameData.animations[a].fps,
    );
  });

  it.each(ACTIONS)('each outfit changes the clothing colour, and no two outfits share one (%s)', (a) => {
    const clothing = (key: string) => {
      const c = south0(key).colours;
      c.delete('#1e1a17'); // outline and hair
      c.delete('#2e2722');
      return [...c.entries()].sort((x, y) => y[1] - x[1])[0][0]; // then the commonest colour is the tunic or dress
    };
    const seen = new Set([clothing(`animation/villager_base/${a}`)]);
    for (const o of OUTFITS) {
      const t = clothing(`animation/${o}/${a}`);
      expect(seen.has(t)).toBe(false);
      seen.add(t);
    }
  });
});
