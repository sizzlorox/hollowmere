// Hand-written typings for ./png-pixels.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
/** Types for png-pixels.js (dependency-free PNG decoder used by the art gate). */
export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function decodePng(bytes: Uint8Array): DecodedPng;
