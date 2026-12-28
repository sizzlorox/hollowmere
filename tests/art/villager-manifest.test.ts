/**
 * scripts/villager-manifest.js: the villager variant and work fragments are
 * written from assets/characters/villager/villager.spec.json and the sheet
 * PNGs, never by hand. These tests pin that the fragments on disk are exactly
 * what the spec makes, that a sheet's foot anchor stays on the body when a
 * prop leans its outline, and that the west side of every sheet really is
 * the east side mirrored, as the spec records.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { decodePng } from '../../scripts/png-pixels.js';
import { encodePng, DIRECTION_ORDER } from '../../scripts/assemble-character-sheet.js';
import { buildFragments, entryFor, readSheet, sheetFile } from '../../scripts/villager-manifest.js';
import { REPO } from './manifest-fixture';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const spec: Json = JSON.parse(
  readFileSync(join(REPO, 'assets', 'characters', 'villager', 'villager.spec.json'), 'utf8'),
);

describe('villager-manifest.js', () => {
  it('the fragments on disk are exactly what the spec and the sheets make', () => {
    const built = buildFragments(spec, REPO);
    expect(Object.keys(built).sort()).toEqual([
      'assets/manifest.d/villager-variants.json',
      'assets/manifest.d/villager-work.json',
    ]);
    for (const [file, text] of Object.entries(built)) expect(readFileSync(join(REPO, file), 'utf8'), file).toBe(text);
  });

  it('the spec has one sheet per fragment key and no spare sheets', () => {
    const keys = Object.values(spec.fragments as Record<string, string[]>).flat();
    expect(new Set(keys).size).toBe(keys.length);
    expect(spec.sheets.map((s: Json) => s.key).sort()).toEqual([...keys].sort());
  });

  it('names a sheet file after its key, the base villager without _base', () => {
    expect(sheetFile('animation/villager_moss/farm')).toBe('assets/characters/villager/villager_moss_farm.png');
    expect(sheetFile('animation/villager_base/carry')).toBe('assets/characters/villager/villager_carry.png');
  });

  it('anchors at the cell centre and the feet even when a held prop leans the outline', () => {
    // An 8-row sheet of one 8x8 cell: a 2 px wide body in columns 3-4 standing
    // on row 6, and a sack sticking out to the left in columns 0-2.
    const cell = 8;
    const rgba = new Uint8Array(cell * cell * 8 * 4);
    const put = (x: number, y: number) => rgba.set([30, 26, 23, 255], (y * cell + x) * 4);
    for (let y = 1; y <= 6; y++) {
      put(3, y);
      put(4, y);
    }
    for (let x = 0; x <= 2; x++) put(x, 2);
    const dir = mkdtempSync(join(tmpdir(), 'villager-manifest-'));
    try {
      writeFileSync(join(dir, 'sheet.png'), encodePng(cell, cell * 8, rgba));
      expect(readSheet('sheet.png', dir)).toEqual({ cell: 8, perDirection: 1, anchor: [4, 6] });
      // A line hanging below the feet, seen from the front only.
      put(3, 7);
      for (let y = 1; y <= 5; y++) put(3, 4 * cell + y);
      writeFileSync(join(dir, 'line.png'), encodePng(cell, cell * 8, rgba));
      expect(readSheet('line.png', dir).anchor).toEqual([4, 7]);
      expect(readSheet('line.png', dir, 'north').anchor).toEqual([4, 5]);
      expect(() => readSheet('line.png', dir, 'up')).toThrow(/no direction up/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a sheet whose character or motion the spec does not list', () => {
    const sheet = { cell: 64, perDirection: 6, anchor: [32, 51] };
    const s = spec.sheets[0];
    expect(() => entryFor(spec, { ...s, character: 'nobody' }, sheet)).toThrow(/unknown character nobody/);
    expect(() => entryFor(spec, { ...s, motion: 'dance' }, sheet)).toThrow(/unknown motion dance/);
  });

  it('records the generated and mirrored directions, which together are all eight', () => {
    const { generated, mirrored } = spec.directions;
    expect([...generated, ...Object.keys(mirrored)].sort()).toEqual([...DIRECTION_ORDER].sort());
    for (const from of Object.values(mirrored as Record<string, string>)) expect(generated).toContain(from);
  });

  const SHEET_KEYS: string[] = spec.sheets.map((s: Json) => s.key);
  it.each(SHEET_KEYS)('%s: each mirrored row is its source row flipped left to right', (key) => {
    const img = decodePng(readFileSync(join(REPO, sheetFile(key))));
    const cell = img.height / DIRECTION_ORDER.length;
    const cols = img.width / cell;
    for (const [to, from] of Object.entries(spec.directions.mirrored as Record<string, string>)) {
      const [rt, rf] = [DIRECTION_ORDER.indexOf(to), DIRECTION_ORDER.indexOf(from)];
      let differ = 0,
        drawn = 0;
      for (let c = 0; c < cols; c++) {
        for (let y = 0; y < cell; y++) {
          for (let x = 0; x < cell; x++) {
            const a = ((rt * cell + y) * img.width + c * cell + x) * 4;
            const b = ((rf * cell + y) * img.width + c * cell + (cell - 1 - x)) * 4;
            if (img.rgba[a + 3]) drawn++;
            if ([0, 1, 2, 3].some((j) => img.rgba[a + j] !== img.rgba[b + j])) differ++;
          }
        }
      }
      expect(drawn, `${to} is drawn`).toBeGreaterThan(0);
      expect(differ, `${to} mirrors ${from}`).toBe(0);
    }
  });
});
