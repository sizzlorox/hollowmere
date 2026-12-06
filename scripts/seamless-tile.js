#!/usr/bin/env node
/**
 * node scripts/seamless-tile.js <tile.png>...
 *
 * Makes a PixelLab isometric floor tile tile without seams, in place:
 *  1. clips it to the exact 2:1 diamond of its frame (grass tufts and pebbles
 *     poking past the edge drew dotted lines over the tile behind);
 *  2. replaces the RIM-pixel band on each side of every row (PixelLab's edge
 *     outline and shading, which drew a diamond grid across the ground) with
 *     the RIM pixels just inside it.
 * Pixels are copied, never invented or recoloured, so the tile stays in the
 * locked palette. Deterministic and idempotent: re-running changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';

/** Width of PixelLab's edge band on each side of a row (pixels). */
const RIM = 3;

/** Whether pixel (x, y)'s centre lies inside the w x h diamond. */
function inside(x, y, w, h) {
  return Math.abs(x + 0.5 - w / 2) / (w / 2) + Math.abs(y + 0.5 - h / 2) / (h / 2) <= 1;
}

export function seamless(width, height, rgba) {
  const out = new Uint8Array(rgba.length);
  const copy = (dx, sx, y) => {
    for (let c = 0; c < 4; c++) out[(y * width + dx) * 4 + c] = rgba[(y * width + sx) * 4 + c];
  };
  for (let y = 0; y < height; y++) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < width; x++) {
      if (!inside(x, y, width, height)) continue;
      if (left < 0) left = x;
      right = x;
      copy(x, x, y);
    }
    if (left < 0 || right - left < 2 * RIM * 2) continue; // the tips: too narrow to have an inside
    for (let i = 0; i < RIM; i++) {
      copy(left + i, left + i + RIM, y);
      copy(right - i, right - i - RIM, y);
    }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('usage: node scripts/seamless-tile.js <tile.png>...');
    process.exit(1);
  }
  for (const file of files) {
    const { width, height, rgba } = decodePng(fs.readFileSync(file));
    fs.writeFileSync(file, encodePng(width, height, seamless(width, height, rgba)));
    console.log(`seamless-tile: ${file} (${width}x${height})`);
  }
}
