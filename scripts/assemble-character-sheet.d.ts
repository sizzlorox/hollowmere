// Hand-written typings for ./assemble-character-sheet.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
/** Types for the parts of assemble-character-sheet.js the tests import. */
export const DIRECTION_ORDER: string[];
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer;
export function snapToPalette(rgba: Uint8Array, palette: string[]): number;
export function subjectPalette(rotations: Uint8Array[], palette: string[]): string[];
export function dropColours(rgba: Uint8Array, colours: string[]): number;
export function keepLargestShape(
  rgba: Uint8Array,
  sheetW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): number;
