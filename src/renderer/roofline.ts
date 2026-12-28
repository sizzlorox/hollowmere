/**
 * The skyline of a building's drawing: where its topmost opaque pixel is,
 * across the frame. see-through.ts asks it whether a building really hides
 * the villager behind it, so every building is judged by its own art.
 *
 * assets/rooflines.json holds the skyline of every building sprite in the
 * manifest, by manifest key. It is measured, never edited: after adding or
 * changing building art run `npm run rooflines` (scripts/rooflines.mts).
 * tests/renderer/roofline.test.ts fails while the file and the PNGs differ.
 */
import measured from '../../assets/rooflines.json';

/** Frame pixels between two measured columns. */
export const ROOFLINE_STEP = 4;
/** A pixel hides what is behind it above this alpha (0..255). */
const OPAQUE_ALPHA = 127;

/** Top opaque row of columns 0, ROOFLINE_STEP, 2 * ROOFLINE_STEP, ... of the
 *  frame; null where a column is empty. */
export type Roofline = ReadonlyArray<number | null>;

const ROOFLINES = measured as Readonly<Record<string, Roofline>>;

/** Measure the first `width` x `height` frame of a decoded sheet, from row
 *  `from` down (a kiln's painted smoke above it is not drawn). */
export function measureRoofline(
  png: { width: number; rgba: Uint8Array },
  width: number,
  height: number,
  from = 0,
): Roofline {
  const out: Array<number | null> = [];
  for (let x = 0; x < width; x += ROOFLINE_STEP) {
    let top: number | null = null;
    for (let y = from; y < height && top === null; y++)
      if (png.rgba[(y * png.width + x) * 4 + 3] > OPAQUE_ALPHA) top = y;
    out.push(top);
  }
  return out;
}

/** The measured skyline of a manifest key, or null (a placeholder, or no building). */
export function rooflineOf(texture: string): Roofline | null {
  return ROOFLINES[texture] ?? null;
}

/** Top opaque row at frame column `x`; null outside the drawing. */
export function roofAt(line: Roofline, x: number): number | null {
  return line[Math.round(x / ROOFLINE_STEP)] ?? null;
}
