#!/usr/bin/env node
/**
 * worn-earth-tiles.js: cuts the grass-to-worn-earth tiles of natural dirt out
 * of their PixelLab pictures, and writes their manifest fragment
 * (assets/manifest.d/worn-earth.json).
 *
 *   node scripts/worn-earth-tiles.js [--check]
 *
 * assets/terrain/worn-earth/pictures.json lists one picture per season: a
 * piece of meadow on the game's 2:1 tile grid whose corners hold every mix of
 * grass and bare earth. A tile is the 64x32 diamond at its place in the
 * picture, pixel for pixel; no pixel is drawn or recoloured here. The corner
 * mask is that of src/renderer/terrain-tiles.ts (set bit = grass).
 *
 * The picture's charge sits on its first tile (0 on the rest), as in
 * terrain-manifest.js. --check exits 1 when a file on disk is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { isMain } from './is-main.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PICTURES = 'assets/terrain/worn-earth/pictures.json';
const FRAGMENT = 'assets/manifest.d/worn-earth.json';
/** Any flat ground tile: its opaque pixels are the shape of a floor diamond. */
const DIAMOND = 'assets/terrain/grass.png';
const MASKS = Array.from({ length: 14 }, (_, i) => i + 1);

/** Corner mask (NW 8, NE 4, SW 2, SE 1) of tile (tx, ty) on the repeating grid. */
function maskAt(grid, tx, ty) {
  const n = grid.length;
  const at = (x, y) => grid[((y % n) + n) % n][((x % n) + n) % n];
  return (at(tx, ty) << 3) | (at(tx + 1, ty) << 2) | (at(tx, ty + 1) << 1) | at(tx + 1, ty + 1);
}

/** Pixel offset of the first tile with each mask that lies wholly in the picture. */
function tilePlaces(grid, picture, w, h) {
  const places = new Map();
  for (let y = 0; y + h <= picture.height; y += h / 2) {
    for (let x = 0; x + w <= picture.width; x += w / 2) {
      const across = (x + w / 2) / (w / 2); // tx - ty
      const down = y / (h / 2); // tx + ty
      if ((across + down) % 2 !== 0) continue;
      const mask = maskAt(grid, (down + across) / 2, (down - across) / 2);
      if (!places.has(mask)) places.set(mask, [x, y]);
    }
  }
  return places;
}

/** RGBA of the diamond at (x0, y0) of the picture. */
function cutTile(picture, diamond, [x0, y0]) {
  const { width: w, height: h } = diamond;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const to = (y * w + x) * 4;
      if (diamond.rgba[to + 3] === 0) continue;
      const from = ((y0 + y) * picture.width + x0 + x) * 4;
      out.set(picture.rgba.subarray(from, from + 4), to);
    }
  }
  return out;
}

/** Every file this script writes, as [path relative to root, bytes]. */
function wornEarthFiles(root) {
  const read = (file) => fs.readFileSync(path.join(root, file));
  const { grid, pictures } = JSON.parse(read(PICTURES).toString('utf8'));
  const diamond = decodePng(read(DIAMOND));
  const { width: w, height: h } = diamond;
  const files = [];
  const assets = {};
  for (const { season, file: source, dir, pixellab } of pictures) {
    const picture = decodePng(read(source));
    const places = tilePlaces(grid, picture, w, h);
    for (const mask of MASKS) {
      const place = places.get(mask);
      if (!place) throw new Error(`${source} holds no whole tile with corner mask ${mask}`);
      const file = `${dir}/tile_${mask}.png`;
      files.push([file, encodePng(w, h, cutTile(picture, diamond, place))]);
      const { tool, id, chargedGenerations, ...how } = pixellab;
      assets[`terrain-edge/grass-dirt/${season}/${mask}`] = {
        file,
        category: 'terrain',
        season,
        anchor: [w / 2, h / 2],
        frameData: { frameWidth: w, frameHeight: h, frameCount: 1, directions: 1, seasons: 1 },
        pixellab: {
          tool,
          id,
          mask,
          chargedGenerations: mask === MASKS[0] ? chargedGenerations : 0,
          ...how,
          assembly: `the 64x32 floor diamond at ${place.join(',')} of the PixelLab picture ${source}, pixel for pixel`,
        },
      };
    }
  }
  files.push([FRAGMENT, Buffer.from(JSON.stringify({ assets }, null, 1) + '\n')]);
  return files;
}

function main(argv) {
  const files = wornEarthFiles(ROOT);
  if (argv.includes('--check')) {
    const stale = files.filter(([file, bytes]) => {
      const full = path.join(ROOT, file);
      return !fs.existsSync(full) || !fs.readFileSync(full).equals(bytes);
    });
    if (stale.length > 0) {
      console.error(`stale, run node scripts/worn-earth-tiles.js: ${stale.map(([f]) => f).join(', ')}`);
      process.exit(1);
    }
    console.log(`worn earth up to date (${files.length} files)`);
    return;
  }
  for (const [file, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), bytes);
  }
  console.log(`wrote ${files.length} worn earth files`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
