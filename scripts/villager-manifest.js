#!/usr/bin/env node
/**
 * villager-manifest.js: writes the villager variant and work fragments
 * (assets/manifest.d/villager-variants.json, villager-work.json) from their
 * spec, assets/characters/villager/villager.spec.json.
 *
 *   node scripts/villager-manifest.js [spec.json] [--check]
 *
 * The spec lists what PixelLab made: each character (the base villager, its
 * create_character_state variants, the women and the child made with
 * create_character, and the sack-carrying states), the motions, and each
 * animation sheet (animate_character on one character, five directions
 * generated, the west side mirrored with mirror_animation). Every sheet PNG is
 * the character download laid out by scripts/assemble-character-sheet.js (one
 * row per direction, south first then clockwise). This reads each sheet for
 * its frame data and foot anchor, so no one hand-types them.
 * --check exits 1 when a fragment on disk differs from what would be written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png-pixels.js';
import { DIRECTION_ORDER } from './assemble-character-sheet.js';
import { isMain } from './is-main.mjs';

const PALETTE = 'assets/style/palette.json';
const ASSEMBLY =
  'assemble-character-sheet.js on the character download with the locked palette: one row per direction, each frame centred in a cell the size of the largest frame';

/**
 * Frame size, frames per direction and foot anchor of an 8-row sheet. The
 * anchor's x is the cell centre: PixelLab grows an animation's canvas evenly
 * around the character and the assembler centres every frame, so the body
 * sits there in every sheet, while the opaque box of a frame leans towards
 * whatever the villager holds (a sack on one shoulder, a raised mallet).
 * Its y is the lowest opaque pixel of south frame 0: the feet. A sheet where
 * something hangs below them there (a fishing line) names in the spec another
 * direction to read them from (`feetSeenFrom`).
 */
export function readSheet(file, root = process.cwd(), feetSeenFrom = 'south') {
  const img = decodePng(fs.readFileSync(path.resolve(root, file)));
  if (img.height % DIRECTION_ORDER.length)
    throw new Error(`${file}: ${img.height} rows do not split into 8 directions`);
  const cell = img.height / DIRECTION_ORDER.length;
  if (img.width % cell) throw new Error(`${file}: width ${img.width} is not a whole number of ${cell} px cells`);
  const row = DIRECTION_ORDER.indexOf(feetSeenFrom);
  if (row < 0) throw new Error(`${file}: no direction ${feetSeenFrom}`);
  let maxY = -1;
  for (let y = 0; y < cell; y++) {
    for (let x = 0; x < cell; x++) {
      if (img.rgba[((row * cell + y) * img.width + x) * 4 + 3] !== 0) maxY = y;
    }
  }
  if (maxY < 0) throw new Error(`${file}: ${feetSeenFrom} frame 0 is blank`);
  return { cell, perDirection: img.width / cell, anchor: [cell / 2, maxY] };
}

/** The sheet file of a key: animation/villager_moss/farm -> villager_moss_farm.png (the base villager's files have no _base). */
export function sheetFile(key) {
  const [, who, name] = key.split('/');
  return `assets/characters/villager/${who.replace('villager_base', 'villager')}_${name}.png`;
}

/** The manifest entry for one spec sheet, given what readSheet found in its PNG. */
export function entryFor(spec, s, sheet) {
  const ch = spec.characters[s.character];
  if (!ch) throw new Error(`${s.key}: unknown character ${s.character}`);
  const motion = spec.motions[s.motion];
  if (!motion) throw new Error(`${s.key}: unknown motion ${s.motion}`);
  const name = s.key.split('/').pop();
  const { cell, perDirection, anchor } = sheet;
  return {
    file: sheetFile(s.key),
    anchor,
    frameData: {
      frameWidth: cell,
      frameHeight: cell,
      frameCount: perDirection * DIRECTION_ORDER.length,
      directions: 8,
      seasons: 1,
      directionOrder: DIRECTION_ORDER,
      animations: { [name]: { framesPerDirection: perDirection, fps: s.fps, loop: true, directionRows: true } },
    },
    pixellab: {
      tool: 'animate_character',
      id: s.groupId,
      characterId: ch.id,
      character: { tool: ch.tool, ...(ch.sourceId ? { sourceId: ch.sourceId } : {}), params: ch.params },
      chargedGenerations: s.chargedGenerations,
      createdAt: s.createdAt ?? spec.createdAt,
      assembly: ASSEMBLY,
      params: {
        ...motion,
        ...(s.params ?? {}),
        animation_name: name,
        palette_name: 'Hollowmere Frontier',
        palette: PALETTE,
      },
      directions: spec.directions,
      ...(s.notes ? { notes: s.notes } : {}),
    },
  };
}

/** Every fragment the spec writes, as { path: JSON text }. */
export function buildFragments(spec, root = process.cwd()) {
  const out = {};
  for (const [fragment, keys] of Object.entries(spec.fragments)) {
    const assets = {};
    for (const key of keys) {
      const s = spec.sheets.find((x) => x.key === key);
      if (!s) throw new Error(`${fragment}: no sheet in the spec for ${key}`);
      assets[key] = entryFor(spec, s, readSheet(sheetFile(key), root, s.feetSeenFrom));
    }
    out[fragment] = JSON.stringify({ assets }, null, 2) + '\n';
  }
  return out;
}

function main(argv) {
  const root = process.cwd();
  const check = argv.includes('--check');
  const specPath = argv.find((a) => !a.startsWith('--')) ?? 'assets/characters/villager/villager.spec.json';
  const spec = JSON.parse(fs.readFileSync(path.resolve(root, specPath), 'utf8'));
  let stale = false;
  for (const [fragment, text] of Object.entries(buildFragments(spec, root))) {
    const target = path.resolve(root, fragment);
    if (check) {
      const onDisk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
      if (onDisk !== text) {
        console.error(`${fragment} is stale: run node scripts/villager-manifest.js`);
        stale = true;
      } else console.log(`${fragment} up to date`);
    } else {
      fs.writeFileSync(target, text);
      console.log(`wrote ${fragment}`);
    }
  }
  return stale ? 1 : 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
