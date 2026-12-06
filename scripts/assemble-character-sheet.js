/**
 * assemble-character-sheet.js: turn an unzipped PixelLab character download
 * (get_character's /download ZIP) into the renderer's sprite sheets.
 *
 *   node scripts/assemble-character-sheet.js <unzipped-dir> <state> <out-dir> <prefix>
 *
 * Writes <prefix>_base.png (the 8 rotations, one per row) and
 * <prefix>_<animation>.png per animation. Layout (src/renderer/art.ts):
 * one row per direction, south first and then clockwise, frames left to
 * right. PixelLab stores some animations on a larger canvas than the
 * character (room to swing an axe), always grown evenly around it, so each
 * frame is centred in a cell the size of the largest frame. Nothing is
 * resized or recoloured. Prints the frame data and the foot anchor (bottom
 * centre of the opaque pixels of south frame 0) of every sheet as JSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng } from './png-pixels.js';

export const DIRECTION_ORDER = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** Encode RGBA pixels as an 8-bit RGBA PNG (filter 0 on every row). */
export function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Opaque bounding box of a cell inside a sheet, or null when blank. */
function cellBox(rgba, sheetW, x0, y0, w, h) {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[((y0 + y) * sheetW + x0 + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/**
 * Move every opaque pixel that is not a palette colour to the nearest one
 * (squared RGB distance). PixelLab's template animations take no palette and
 * drift a few shades off it; this pulls them back onto the lock. Returns the
 * number of pixels changed.
 */
export function snapToPalette(rgba, palette) {
  const cols = palette.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const exact = new Set(cols.map(([r, g, b]) => (r << 16) | (g << 8) | b));
  let changed = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0 || exact.has((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2])) continue;
    let best = cols[0], bestD = Infinity;
    for (const c of cols) {
      const d = (c[0] - rgba[i]) ** 2 + (c[1] - rgba[i + 1]) ** 2 + (c[2] - rgba[i + 2]) ** 2;
      if (d < bestD) { bestD = d; best = c; }
    }
    rgba.set(best, i);
    changed++;
  }
  return changed;
}

/** Lay out rows[direction] = [frame file, ...] as one sheet; snap to palette when given. */
export function assemble(rows, palette = null) {
  const frames = DIRECTION_ORDER.map((dir) => {
    if (!rows[dir] || rows[dir].length === 0) throw new Error(`no frames for direction ${dir}`);
    return rows[dir].map((file) => decodePng(fs.readFileSync(file)));
  });
  const cols = frames[0].length;
  if (frames.some((r) => r.length !== cols)) throw new Error('directions differ in frame count');
  const cell = Math.max(...frames.flat().map((f) => Math.max(f.width, f.height)));
  const sheetW = cols * cell, sheetH = DIRECTION_ORDER.length * cell;
  const rgba = new Uint8Array(sheetW * sheetH * 4);
  frames.forEach((row, r) => row.forEach((f, c) => {
    if ((cell - f.width) % 2 || (cell - f.height) % 2) throw new Error(`frame ${f.width}x${f.height} cannot centre in ${cell}`);
    const ox = c * cell + (cell - f.width) / 2, oy = r * cell + (cell - f.height) / 2;
    for (let y = 0; y < f.height; y++) {
      rgba.set(f.rgba.subarray(y * f.width * 4, (y + 1) * f.width * 4), ((oy + y) * sheetW + ox) * 4);
    }
  }));
  const snapped = palette ? snapToPalette(rgba, palette) : 0;
  const box = cellBox(rgba, sheetW, 0, 0, cell, cell);
  if (!box) throw new Error('south frame 0 is blank');
  const anchor = [Math.round((box.minX + box.maxX) / 2), box.maxY];
  return {
    png: encodePng(sheetW, sheetH, rgba),
    frameData: { frameWidth: cell, frameHeight: cell, frameCount: cols * DIRECTION_ORDER.length, directions: 8, seasons: 1, directionOrder: DIRECTION_ORDER },
    framesPerDirection: cols,
    anchor,
    snapped,
  };
}

function main([dir, state, outDir, prefix, paletteFile]) {
  if (!dir || !state || !outDir || !prefix) {
    console.error('usage: node scripts/assemble-character-sheet.js <unzipped-dir> <state> <out-dir> <prefix> [palette.json]');
    return 2;
  }
  const palette = paletteFile ? JSON.parse(fs.readFileSync(paletteFile, 'utf8')).colors : null;
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8'));
  const st = meta.states.find((s) => s.folder === state || s.character.name === state);
  if (!st) throw new Error(`state ${state} not in metadata.json`);
  const abs = (files) => files.map((f) => path.join(dir, f));
  const sheets = { base: Object.fromEntries(Object.entries(st.frames.rotations).map(([d, f]) => [d, abs([f])])) };
  for (const [name, byDir] of Object.entries(st.frames.animations ?? {})) {
    sheets[name] = Object.fromEntries(Object.entries(byDir).map(([d, files]) => [d, abs(files)]));
  }
  fs.mkdirSync(outDir, { recursive: true });
  const report = {};
  for (const [name, rows] of Object.entries(sheets)) {
    const { png, ...info } = assemble(rows, palette);
    const file = path.join(outDir, `${prefix}_${name}.png`);
    fs.writeFileSync(file, png);
    report[name] = { file: file.split(path.sep).join('/'), ...info };
  }
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
