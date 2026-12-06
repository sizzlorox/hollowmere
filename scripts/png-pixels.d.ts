/** Types for png-pixels.js (dependency-free PNG decoder used by the art gate). */
export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function decodePng(bytes: Uint8Array): DecodedPng;
