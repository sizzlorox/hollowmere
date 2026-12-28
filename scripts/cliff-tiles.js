#!/usr/bin/env node
/**
 * cliff-tiles.js: cuts the earth-and-rock banks of terrace edges out of their
 * PixelLab picture, and writes their manifest fragment
 * (assets/manifest.d/terrain-cliffs.json).
 *
 *   node scripts/cliff-tiles.js [--check]
 *
 * assets/terrain/cliff/picture.json names the picture: a bank zigzagging along
 * the game's 2:1 tile grid through a meadow. A tile is the bank alone, pixel
 * for pixel; the meadow is left transparent, so the renderer lays one bank over
 * the ground of any season. A bank below full height is the same one with rows
 * left out of its middle. No pixel is drawn or recoloured here.
 *
 * Keys, by the corner mask of src/renderer/terrain-tiles.ts (set bit = high
 * corner) and the height in courses, which only a bank below full height names:
 *
 *   terrain-cliff/Summer/<mask>            FULL_COURSES high
 *   terrain-cliff/Summer/<mask>/<courses>
 *
 * A terrace falling away from the viewer (masks 1, 3, 5, 7) shows no wall and
 * has no tile. The picture's charge sits on its first tile (0 on the rest), as
 * in terrain-manifest.js. --check exits 1 when a file is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { MASK_MARGIN, edgeRow } from './cliff-guide.js';
import { isMain } from './is-main.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PICTURE = 'assets/terrain/cliff/picture.json';
const FRAGMENT = 'assets/manifest.d/terrain-cliffs.json';
const TILE_W = 64;
const TILE_H = 32;
/** Rows of a tile picture: the floor diamond and the bank hanging below it. */
const HEIGHT = 56;
/** Height of the highest bank, in courses (src/renderer/terraces.ts BANK_COURSES). */
const FULL_COURSES = 3;

/** The wall of a tile with corner mask `mask` over pixel column `x`: the row
 *  its high ground ends on, and the row high ground in front of it hides it
 *  from. The terrace edge runs from the middle of one tile side through the
 *  tile centre to another; a quarter of the tile faces the viewer where the
 *  corner behind it is high and the one before it low. Null: no wall there. */
function wallAt(mask, x) {
  const [nw, ne, sw, se] = [8, 4, 2, 1].map((bit) => (mask & bit) !== 0);
  const falling = Math.floor(x / 2); // from the top-left side to the bottom-right side
  const rising = TILE_H - Math.floor((x + 1) / 2); // from the top-right side to the bottom-left side
  if (x >= TILE_W / 4 && x < TILE_W / 2) {
    if (nw && !sw) return { top: falling, hidden: se ? rising : Infinity };
    if (sw && !se) return { top: rising, hidden: Infinity };
  } else if (x >= TILE_W / 2 && x < (3 * TILE_W) / 4) {
    if (nw && !ne) return { top: rising, hidden: se ? falling : Infinity };
    if (ne && !se) return { top: falling, hidden: Infinity };
  }
  return null;
}

/** Meadow: green over red, but not the near-black in the shade of the grass. */
function isMeadow(r, g, b) {
  return g > r && g >= b && g > 0x2a;
}

/** RGBA of the bank for `mask`, `courses` high, whose tile has its centre on
 *  column `centre` of the picture. */
function bank(picture, layout, centre, mask, courses) {
  const wallHeight = (layout.wallHeight * courses) / FULL_COURSES;
  const leftOut = layout.wallHeight - wallHeight;
  const rgba = new Uint8Array(TILE_W * HEIGHT * 4);
  for (let x = 0; x < TILE_W; x++) {
    const wall = wallAt(mask, x);
    if (!wall) continue;
    const px = centre - TILE_W / 2 + x;
    for (let row = -MASK_MARGIN; row < wallHeight + MASK_MARGIN; row++) {
      const y = wall.top + row;
      if (y < 0 || y >= Math.min(HEIGHT, wall.hidden)) continue;
      const py = edgeRow(layout, px) + (row < wallHeight / 2 ? row : row + leftOut);
      const at = (py * picture.width + px) * 4;
      const [r, g, b, a] = picture.rgba.subarray(at, at + 4);
      if (!isMeadow(r, g, b)) rgba.set([r, g, b, a], (y * TILE_W + x) * 4);
    }
  }
  return rgba;
}

/** Every file this script writes, as [path relative to root, bytes]. */
function cliffFiles(root) {
  const read = (file) => fs.readFileSync(path.join(root, file));
  const { file: source, layout, centres, pixellab } = JSON.parse(read(PICTURE).toString('utf8'));
  const { chargedGenerations, ...made } = pixellab;
  const picture = decodePng(read(source));
  const files = [];
  const assets = {};
  for (const [mask, centre] of Object.entries(centres)) {
    for (let courses = FULL_COURSES; courses >= 1; courses--) {
      const file = `assets/terrain/cliff/bank_${mask}_${courses}.png`;
      files.push([file, encodePng(TILE_W, HEIGHT, bank(picture, layout, centre, Number(mask), courses))]);
      const first = Object.keys(assets).length === 0;
      assets[`terrain-cliff/Summer/${mask}${courses === FULL_COURSES ? '' : `/${courses}`}`] = {
        file,
        category: 'terrain',
        season: 'Summer',
        anchor: [TILE_W / 2, TILE_H / 2],
        frameData: { frameWidth: TILE_W, frameHeight: HEIGHT, frameCount: 1, directions: 1, seasons: 1 },
        pixellab: {
          ...made,
          mask: Number(mask),
          chargedGenerations: first ? chargedGenerations : 0,
          assembly: `the bank around column ${centre} of the PixelLab picture ${source}, pixel for pixel, ${courses} of ${FULL_COURSES} courses high; the meadow is transparent`,
        },
      };
    }
  }
  files.push([FRAGMENT, Buffer.from(JSON.stringify({ assets }, null, 1) + '\n')]);
  return files;
}

function main(argv) {
  const files = cliffFiles(ROOT);
  if (argv.includes('--check')) {
    const stale = files.filter(([file, bytes]) => {
      const full = path.join(ROOT, file);
      return !fs.existsSync(full) || !fs.readFileSync(full).equals(bytes);
    });
    if (stale.length > 0) {
      console.error(`stale, run node scripts/cliff-tiles.js: ${stale.map(([f]) => f).join(', ')}`);
      process.exit(1);
    }
    console.log(`cliffs up to date (${files.length} files)`);
    return;
  }
  for (const [file, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), bytes);
  }
  console.log(`wrote ${files.length} cliff files`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
