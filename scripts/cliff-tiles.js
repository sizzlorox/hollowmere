#!/usr/bin/env node
/**
 * cliff-tiles.js: cuts the earth-and-rock banks of terrace edges out of their
 * PixelLab picture, and writes their manifest fragment
 * (assets/manifest.d/terrain-cliffs.json).
 *
 *   node scripts/cliff-tiles.js [--check]
 *
 * assets/terrain/cliff/picture.json names the picture: a bank zigzagging along
 * the game's 2:1 tile grid through a meadow. A tile is the wall, pixel for
 * pixel; the meadow is left transparent, so the renderer lays the bank over the
 * ground. A lower bank is the same one with rows left out of its middle, and
 * one that ends on the tile runs down to nothing. Drawn here are only the edge
 * of the high ground (LIP) and the shadow at the foot, which tell high ground
 * from low.
 *
 * Keys, by the corner mask of src/renderer/terrain-tiles.ts (set bit = high
 * corner) and the heights in courses where the wall enters on the left and
 * leaves on the right, which only a bank below full height names:
 *
 *   terrain-cliff/<Summer|Winter>/<mask>                FULL_COURSES high
 *   terrain-cliff/<Summer|Winter>/<mask>/<left><right>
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
/** Rows of wall by height in courses: the lowest bank still shows its rock. */
const COURSE_ROWS = [0, 14, 19, 24];

/** The edge of the high ground by season, from its top row down. Summer: sun on
 *  the grass above the wall and its overhanging tufts. Winter: a cap of snow
 *  (the colours of assets/terrain/snow.png) over the top of the wall, with the
 *  tufts above and at the foot of it buried. */
const LIP = {
  Summer: {
    rows: [
      [255, 255, 220, 60],
      [255, 255, 220, 110],
    ],
    above: 2,
    tufts: true,
  },
  Winter: {
    rows: [
      [230, 234, 230, 255],
      [230, 234, 230, 255],
      [230, 234, 230, 255],
      [169, 191, 200, 255],
    ],
    above: 0,
    tufts: false,
  },
};

/** Rows of shadow at the foot of the highest bank, and how dark (alpha) its
 *  near and far halves are. */
const SHADOW_ROWS = 6;
const SHADOW_NEAR = 90;
const SHADOW_FAR = 45;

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

/** Rows of wall over column `x` of a bank `left` courses high where the wall
 *  enters the tile and `right` where it leaves it. */
function wallRows(columns, x, [left, right]) {
  const along = (x - columns[0] + 0.5) / columns.length;
  return Math.round(COURSE_ROWS[left] + (COURSE_ROWS[right] - COURSE_ROWS[left]) * along);
}

/** RGBA of the bank for `mask` with the given heights, whose tile has its
 *  centre on column `centre` of the picture. */
function bank(picture, layout, centre, mask, heights, lip) {
  const rgba = new Uint8Array(TILE_W * HEIGHT * 4);
  const columns = Array.from({ length: TILE_W }, (_, x) => x).filter((x) => wallAt(mask, x));
  for (const x of columns) {
    const wall = wallAt(mask, x);
    const rows = wallRows(columns, x, heights);
    if (rows === 0) continue;
    const px = centre - TILE_W / 2 + x;
    const margin = lip.tufts ? Math.min(MASK_MARGIN, Math.floor(rows / 2)) : 0;
    const put = (row, pixel) => {
      const y = wall.top + row;
      if (y >= 0 && y < Math.min(HEIGHT, wall.hidden)) rgba.set(pixel, (y * TILE_W + x) * 4);
    };
    const earth = [];
    for (let row = -margin; row < rows + margin; row++) {
      const py = edgeRow(layout, px) + (row < rows / 2 ? row : row + layout.wallHeight - rows);
      const at = (py * picture.width + px) * 4;
      const [r, g, b, a] = picture.rgba.subarray(at, at + 4);
      if (isMeadow(r, g, b)) continue;
      put(row, [r, g, b, a]);
      earth.push(row);
    }
    if (earth.length === 0) continue;
    const top = earth[0];
    const foot = earth[earth.length - 1] + 1;
    lip.rows.forEach((pixel, i) => put(top + i - lip.above, pixel));
    const shadow = Math.ceil((SHADOW_ROWS * rows) / layout.wallHeight);
    for (let i = 0; i < shadow; i++) put(foot + i, [0, 0, 0, i < shadow / 2 ? SHADOW_NEAR : SHADOW_FAR]);
  }
  return rgba;
}

/** Heights a bank can have on a tile with corner mask `mask`, as [left, right]
 *  courses: it changes by a course a tile at most, and a wall on one half of
 *  the tile only ends there (src/renderer/banks.ts). */
function heightsOf(mask) {
  const [left, right] = [wallAt(mask, TILE_W / 4), wallAt(mask, TILE_W / 2)];
  if (!right) return [[1, 0]];
  if (!left) return [[0, 1]];
  const heights = [];
  for (let l = FULL_COURSES; l >= 0; l--) {
    for (let r = FULL_COURSES; r >= 0; r--) if (Math.abs(l - r) <= 1 && l + r > 0) heights.push([l, r]);
  }
  return heights;
}

/** Every file this script writes, as [path relative to root, bytes]. */
function cliffFiles(root) {
  const read = (file) => fs.readFileSync(path.join(root, file));
  const { file: source, layout, centres, pixellab } = JSON.parse(read(PICTURE).toString('utf8'));
  const { chargedGenerations, ...made } = pixellab;
  const picture = decodePng(read(source));
  const files = [];
  const assets = {};
  for (const season of Object.keys(LIP)) {
    for (const [mask, centre] of Object.entries(centres)) {
      for (const heights of heightsOf(Number(mask))) {
        const [left, right] = heights;
        const file = `assets/terrain/cliff/${season.toLowerCase()}_${mask}_${left}${right}.png`;
        const rgba = bank(picture, layout, centre, Number(mask), heights, LIP[season]);
        files.push([file, encodePng(TILE_W, HEIGHT, rgba)]);
        const first = Object.keys(assets).length === 0;
        const full = left + right === 2 * FULL_COURSES;
        assets[`terrain-cliff/${season}/${mask}${full ? '' : `/${left}${right}`}`] = {
          file,
          category: 'terrain',
          season,
          anchor: [TILE_W / 2, TILE_H / 2],
          frameData: { frameWidth: TILE_W, frameHeight: HEIGHT, frameCount: 1, directions: 1, seasons: 1 },
          pixellab: {
            ...made,
            mask: Number(mask),
            chargedGenerations: first ? chargedGenerations : 0,
            assembly: `the wall around column ${centre} of the PixelLab picture ${source}, ${left} to ${right} of ${FULL_COURSES} courses high, with a ${season === 'Winter' ? 'snowy' : 'sunlit'} lip and a shadow at its foot; the meadow is transparent`,
          },
        };
      }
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
