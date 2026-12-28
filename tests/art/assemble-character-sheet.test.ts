/**
 * scripts/assemble-character-sheet.js: the optional colour drop that strips a
 * baked-in ground shadow (PixelLab drew one, in a single colour, on some
 * quadruped rotations) before the palette snap and the foot anchor.
 */
import { describe, it, expect } from 'vitest';
import {
  dropColours,
  keepLargestShape,
  snapToPalette,
  subjectPalette,
} from '../../scripts/assemble-character-sheet.js';

const px = (...rgba: number[]) => new Uint8Array(rgba);

/** A w x h RGBA buffer from rows of '#' (opaque) and '.' (clear). */
function grid(rows: string[]): { rgba: Uint8Array; w: number } {
  const w = rows[0].length;
  const rgba = new Uint8Array(w * rows.length * 4);
  rows.forEach((r, y) =>
    [...r].forEach((c, x) => {
      if (c === '#') rgba.set([9, 9, 9, 255], (y * w + x) * 4);
    }),
  );
  return { rgba, w };
}
function opaque(rgba: Uint8Array, w: number, h: number): string[] {
  return Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => (rgba[(y * w + x) * 4 + 3] ? '#' : '.')).join(''),
  );
}

describe('subjectPalette', () => {
  it('keeps only the palette colours the rotations draw, in palette order', () => {
    const rotation = px(0xc7, 0x9f, 0x6e, 255, 0x1e, 0x1a, 0x17, 255, 0xb5, 0xa2, 0x8a, 0);
    expect(subjectPalette([rotation], ['#1e1a17', '#b5a28a', '#c79f6e'])).toEqual(['#1e1a17', '#c79f6e']);
  });

  it("then a drifted shade snaps to the subject's own colour, not a nearer stranger", () => {
    const palette = ['#1e1a17', '#b5a28a', '#c79f6e'];
    const own = subjectPalette([px(0xc7, 0x9f, 0x6e, 255, 0x1e, 0x1a, 0x17, 255)], palette);
    const drift = () => px(0xd1, 0xaf, 0x8d, 255);
    const full = drift();
    snapToPalette(full, palette);
    expect([...full.subarray(0, 3)]).toEqual([0xb5, 0xa2, 0x8a]); // the full palette picks a grey
    const mine = drift();
    snapToPalette(mine, own);
    expect([...mine.subarray(0, 3)]).toEqual([0xc7, 0x9f, 0x6e]);
  });
});

describe('keepLargestShape', () => {
  it('clears every opaque pixel not 8-connected to the largest shape of the cell', () => {
    const { rgba, w } = grid([
      '###...',
      '###...',
      '..#...', // joined diagonally below: still part of the shape
      '...#..',
      '.....#', // a lone stroke, not touching
    ]);
    expect(keepLargestShape(rgba, w, 0, 0, w, 5)).toBe(1);
    expect(opaque(rgba, w, 5)).toEqual(['###...', '###...', '..#...', '...#..', '......']);
  });

  it('works on one cell of a wider sheet and leaves the other cells alone', () => {
    const { rgba, w } = grid(['##.#.#.##', '##...#.##']);
    // cell 0 = columns 0..3, cell 1 = columns 5..8 (column 4 is padding)
    expect(keepLargestShape(rgba, w, 0, 0, 4, 2)).toBe(1);
    expect(opaque(rgba, w, 2)).toEqual(['##...#.##', '##...#.##']);
  });
});

describe('dropColours', () => {
  it('makes every pixel of a listed colour transparent and counts them', () => {
    const rgba = px(0x1f, 0x2a, 0x1e, 255, 0x7a, 0x68, 0x57, 255, 0x1f, 0x2a, 0x1e, 255);
    expect(dropColours(rgba, ['#1F2A1E'])).toBe(2);
    expect([...rgba]).toEqual([0x1f, 0x2a, 0x1e, 0, 0x7a, 0x68, 0x57, 255, 0x1f, 0x2a, 0x1e, 0]);
  });

  it('leaves other colours and already-transparent pixels alone', () => {
    const rgba = px(0x1f, 0x2a, 0x1f, 255, 0x1f, 0x2a, 0x1e, 0);
    expect(dropColours(rgba, ['#1f2a1e'])).toBe(0);
    expect([...rgba]).toEqual([0x1f, 0x2a, 0x1f, 255, 0x1f, 0x2a, 0x1e, 0]);
  });

  it('drops nothing for an empty list', () => {
    const rgba = px(1, 2, 3, 255);
    expect(dropColours(rgba, [])).toBe(0);
    expect(rgba[3]).toBe(255);
  });
});
