#!/usr/bin/env node
/**
 * cliff-guide.js: draws the guide and the mask PixelLab inpainted into the
 * bank picture (assets/terrain/cliff/picture.json).
 *
 *   node scripts/cliff-guide.js [--check]
 *
 * Writes guide.png and guide-mask.png to docs/devlog/cliff-art/. The guide is
 * the spring meadow with a plain earth band where the bank hangs; the mask is
 * that band and a few pixels around it. No game file is written here:
 * scripts/cliff-tiles.js cuts the tiles. --check exits 1 when a file's pixels
 * on disk differ.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { isMain } from './is-main.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PICTURE = 'assets/terrain/cliff/picture.json';
const GRASS = 'assets/terrain/grass-dirt-spring/tile_15.png';
const OUT = 'docs/devlog/cliff-art';
const EARTH = [0x5e, 0x4f, 0x42, 255];
/** Pixels the mask reaches past the band, above and below. */
export const MASK_MARGIN = 5;

/** The row the high ground ends on over column `x` of the picture: the terrace
 *  edge zigzags along the two directions of the 2:1 tile grid. */
export function edgeRow({ apexX, apexY, period }, x) {
  const along = (((x - apexX) % period) + period) % period;
  return apexY + Math.floor(Math.min(along, period - along) / 2);
}

/** The whole picture laid with one flat tile, shifted so its grid lines up
 *  with the terrace edge. */
function meadow(tile, { width, height, apexX, apexY }) {
  const { width: w, height: h } = tile;
  const rgba = new Uint8Array(width * height * 4);
  for (let row = -2; row <= (2 * height) / h + 2; row++) {
    for (let col = -2; col <= (2 * width) / w + 2; col++) {
      if ((row + col) % 2 !== 0) continue;
      const x0 = (apexX % w) - w / 2 + (col * w) / 2;
      const y0 = (apexY % h) - h / 2 + (row * h) / 2;
      for (let i = 0; i < w * h; i++) {
        const x = x0 + (i % w);
        const y = y0 + Math.floor(i / w);
        if (tile.rgba[i * 4 + 3] === 0 || x < 0 || x >= width || y < 0 || y >= height) continue;
        rgba.set(tile.rgba.subarray(i * 4, i * 4 + 4), (y * width + x) * 4);
      }
    }
  }
  return rgba;
}

function guideFiles(root) {
  const read = (file) => fs.readFileSync(path.join(root, file));
  const { layout } = JSON.parse(read(PICTURE).toString('utf8'));
  const { width, height, wallHeight } = layout;
  const guide = meadow(decodePng(read(GRASS)), layout);
  const mask = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const below = y - edgeRow(layout, x);
      if (below >= 0 && below < wallHeight) guide.set(EARTH, at);
      const masked = below >= -MASK_MARGIN && below < wallHeight + MASK_MARGIN;
      mask.set(masked ? [255, 255, 255, 255] : [0, 0, 0, 255], at);
    }
  }
  return [
    [`${OUT}/guide.png`, { width, height, rgba: guide }],
    [`${OUT}/guide-mask.png`, { width, height, rgba: mask }],
  ];
}

function main(argv) {
  const files = guideFiles(ROOT);
  if (argv.includes('--check')) {
    const stale = files.filter(([file, img]) => {
      const full = path.join(ROOT, file);
      return !fs.existsSync(full) || !Buffer.from(decodePng(fs.readFileSync(full)).rgba).equals(Buffer.from(img.rgba));
    });
    if (stale.length > 0) {
      console.error(`stale, run node scripts/cliff-guide.js: ${stale.map(([f]) => f).join(', ')}`);
      process.exit(1);
    }
    console.log(`cliff guide up to date (${files.length} files)`);
    return;
  }
  for (const [file, img] of files) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), encodePng(img.width, img.height, img.rgba));
  }
  console.log(`wrote ${files.length} cliff guide files`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
