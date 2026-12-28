#!/usr/bin/env node
/**
 * terrain-manifest.js: writes assets/manifest.d/terrain-transitions.json from
 * the tileset list in assets/terrain/tilesets.json.
 *
 *   node scripts/terrain-manifest.js [--check]
 *
 * Every PixelLab connectable tileset (create_tiles_pro tile_feature tileset,
 * create_path_tiles) is downloaded unedited to assets/terrain/<dir>/tile_<n>.png
 * (PixelLab's own tile numbering). This turns each set into the manifest keys
 * src/renderer/terrain-tiles.ts picks from, so no one hand-types 200 entries:
 *
 *   edge  -> terrain-edge/<first>-<second>/<season>/<mask>  masks 1..14 (tile_<mask>)
 *   cliff -> terrain-cliff/<season>/<mask>                  the set's cliffTiles by corner mask (set bit = high corner)
 *   road  -> terrain-road/<season>/<mask>                   the set's road pieces by edge mask
 *   solid -> terrain/<ground>/<season>                      named tiles of a set
 *
 * The set's charge sits on its first entry (0 on the rest), as in
 * world-slice.json; the generation ledger is docs/devlog/art-budget.md.
 * --check exits 1 when the fragment on disk differs from what would be written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png-pixels.js';

const ROOT = process.cwd();
const SPEC = path.join(ROOT, 'assets', 'terrain', 'tilesets.json');
const OUT = path.join(ROOT, 'assets', 'manifest.d', 'terrain-transitions.json');

const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'));
const palette = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'style', 'palette.json'), 'utf8')).colors;

function entry(set, tile, extra, charged) {
  const file = `assets/terrain/${set.dir}/tile_${tile}.png`;
  const img = decodePng(fs.readFileSync(path.join(ROOT, file)));
  const anchor = set.anchor ?? [img.width / 2, img.height - 16];
  return {
    file,
    category: 'terrain',
    season: set.season,
    anchor,
    frameData: { frameWidth: img.width, frameHeight: img.height, frameCount: 1, directions: 1, seasons: 1 },
    ...(set.note ? { note: set.note } : {}),
    pixellab: {
      tool: set.tool,
      id: set.id,
      tile: `tile_${tile}`,
      ...extra,
      chargedGenerations: charged,
      createdAt: set.createdAt,
      assembly: `${set.assembly}; tile_${tile} saved straight from PixelLab's storage URL, unedited`,
      params: { ...set.params, palette_name: 'Hollowmere Frontier', palette },
    },
  };
}

const assets = {};
function add(key, value) {
  if (assets[key]) throw new Error(`terrain-manifest: ${key} registered twice`);
  assets[key] = value;
}

for (const set of spec.sets) {
  let charged = set.chargedGenerations;
  const take = () => {
    const c = charged;
    charged = 0;
    return c;
  };
  if (set.kind === 'edge') {
    const [first, second] = set.pair;
    for (let m = 1; m <= 14; m++)
      add(`terrain-edge/${first}-${second}/${set.season}/${m}`, entry(set, m, { mask: m }, take()));
  } else if (set.kind === 'cliff') {
    for (const [mask, tile] of Object.entries(set.cliffTiles))
      add(`terrain-cliff/${set.season}/${mask}`, entry(set, tile, { mask: Number(mask) }, take()));
  } else if (set.kind === 'road') {
    for (const [mask, tile] of Object.entries(set.roadTiles))
      add(`terrain-road/${set.season}/${mask}`, entry(set, tile, { edgeMask: Number(mask) }, take()));
  } else if (set.kind !== 'solid') {
    throw new Error(`terrain-manifest: unknown kind ${set.kind} for ${set.dir}`);
  }
  for (const [ground, tile] of Object.entries(set.solid ?? {})) {
    add(`terrain/${ground}/${set.season}`, entry(set, tile, { mask: tile }, take()));
  }
}

const text = JSON.stringify({ assets }, null, 1) + '\n';
if (process.argv.includes('--check')) {
  const disk = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (disk !== text) {
    console.error('terrain-transitions.json is stale: run node scripts/terrain-manifest.js');
    process.exit(1);
  }
  console.log(`terrain-transitions.json up to date (${Object.keys(assets).length} entries)`);
} else {
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${path.relative(ROOT, OUT)} (${Object.keys(assets).length} entries)`);
}
