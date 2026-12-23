#!/usr/bin/env node
/**
 * derive-worn-earth.js: the grass-to-worn-earth transition tiles of natural
 * dirt, and their manifest fragment (assets/manifest.d/worn-earth.json).
 *
 *   node scripts/derive-worn-earth.js [--check]
 *
 * PixelLab's connectable tilesets draw a firm rim between two grounds: a
 * straight or dark-green edge that makes a bare patch read as a cut-out plot.
 * Worn ground has no rim. Each tile here is laid from two PixelLab solid
 * tiles, the season's own grass and the worn earth, pixel for pixel: every
 * pixel is one of the two at the same place, chosen by how close it lies to
 * bare corners (the corner rule of src/renderer/terrain-tiles.ts, set bit =
 * grass) and by a noise that breaks the edge into tufts and bare specks.
 *
 * No seams: the noise repeats with the tile, so along a shared edge both
 * tiles make the same choice. No new colours: both sources are on the locked
 * palette. The entries are stand-ins (scripts/stand-ins.js): made by a script,
 * tracing to the earth tile. --check exits 1 when a file on disk is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { readManifest } from './manifest-read.js';

const FRAGMENT = 'assets/manifest.d/worn-earth.json';
const EARTH = 'terrain/dirt/Summer';
/** Seasons with a set of their own; autumn draws summer ground (season-ground.ts). */
const SEASONS = ['Spring', 'Summer', 'Winter'];
/** Noise octaves: [cells across a tile, weight]. The coarse one bends the
 *  edge, the finer ones fray it into tufts. */
const OCTAVES = [[3, 0.35], [9, 0.3], [21, 0.35]];
/** Summed noise bunches around its middle: stretched by this it reaches the
 *  ends, so tufts stand well inside the earth and specks well into the grass. */
const CONTRAST = 2.4;
/** How far the noise can push the edge. Below 1, so ground that is all grass
 *  or all earth meets the solid tile without a stray pixel. */
const FRAY = 0.98;

/** Deterministic hash of two integers and a salt to 0..1. */
function hash01(x, y, salt) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** Value noise in 0..1 with `cells` cells across a tile, repeating per tile. */
function tileNoise(u, v, cells) {
  const x = u * cells, y = v * cells;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const wrap = (i) => ((i % cells) + cells) % cells;
  const at = (i, j) => hash01(wrap(i), wrap(j), cells);
  const sx = smooth(x - x0), sy = smooth(y - y0);
  return lerp(lerp(at(x0, y0), at(x0 + 1, y0), sx), lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), sx), sy);
}

/** Whether the point (u, v) of a tile with grass-corner `mask` shows earth;
 *  u runs along +tx, v along +ty, both 0..1 across the tile. */
export function showsEarth(mask, u, v) {
  const [nw, ne, sw, se] = [8, 4, 2, 1].map((bit) => (mask & bit ? 0 : 1));
  const su = smooth(Math.min(1, Math.max(0, u))), sv = smooth(Math.min(1, Math.max(0, v)));
  const bare = lerp(lerp(nw, ne, su), lerp(sw, se, su), sv);
  const noise = OCTAVES.reduce((sum, [cells, weight]) => sum + weight * tileNoise(u, v, cells), 0);
  const push = Math.min(0.5, Math.max(-0.5, (noise - 0.5) * CONTRAST));
  return bare + FRAY * push > 0.5;
}

/** RGBA of the transition tile for `mask`, laid from the two solid tiles. */
export function wornEarthTile(grass, earth, mask) {
  const { width: w, height: h } = grass;
  const out = Uint8Array.from(grass.rgba);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (grass.rgba[i + 3] === 0 || earth.rgba[i + 3] === 0) continue;
      // The 2:1 diamond: +tx runs down-right, +ty down-left.
      const across = (x + 0.5) / w - 0.5;
      const down = (y + 0.5) / h / 2;
      if (showsEarth(mask, down + across, down - across)) out.set(earth.rgba.subarray(i, i + 4), i);
    }
  }
  return out;
}

/** Every file this script writes, as [path relative to root, bytes]. */
export function wornEarthFiles(root) {
  const { manifest, errors } = readManifest(root);
  if (!manifest) throw new Error(errors.join('; '));
  const picture = (key) => decodePng(fs.readFileSync(path.join(root, manifest.assets[key].file)));
  const earth = picture(EARTH);
  const { pixellab, anchor, frameData } = manifest.assets[EARTH];
  const files = [];
  const assets = {};
  for (const season of SEASONS) {
    const grassKey = `terrain/grass/${season}`;
    const grass = picture(grassKey);
    for (let mask = 1; mask <= 14; mask++) {
      const file = `assets/terrain/worn-earth-${season.toLowerCase()}/tile_${mask}.png`;
      files.push([file, encodePng(grass.width, grass.height, wornEarthTile(grass, earth, mask))]);
      assets[`terrain-edge/grass-dirt/${season}/${mask}`] = {
        file,
        category: 'terrain',
        season,
        anchor,
        frameData,
        standIn: true,
        standInReason: `worn earth fraying into ${season} grass, laid from two PixelLab solid tiles by a script: PixelLab's own grass-to-dirt sets draw a firm rim that reads as a plot (docs/devlog/54-smoke-and-dirt.md)`,
        derivation: { script: 'scripts/derive-worn-earth.js', from: EARTH, grass: grassKey, mask },
        pixellab: { ...pixellab, chargedGenerations: 0 },
      };
    }
  }
  files.push([FRAGMENT, Buffer.from(JSON.stringify({ assets }, null, 1) + '\n')]);
  return files;
}

function main(argv) {
  const root = process.cwd();
  const files = wornEarthFiles(root);
  if (argv.includes('--check')) {
    const stale = files.filter(([file, bytes]) => {
      const full = path.join(root, file);
      return !fs.existsSync(full) || !fs.readFileSync(full).equals(bytes);
    });
    if (stale.length > 0) throw new Error(`stale, run node scripts/derive-worn-earth.js: ${stale.map(([f]) => f).join(', ')}`);
    console.log(`worn earth up to date (${files.length} files)`);
    return;
  }
  for (const [file, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), bytes);
  }
  console.log(`wrote ${files.length} worn earth files`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
