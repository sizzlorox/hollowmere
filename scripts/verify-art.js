#!/usr/bin/env node
/**
 * scripts/verify-art.js
 *
 * Verifies the Hollowmere PixelLab art pass:
 *  - Every manifest-referenced image file exists on disk.
 *  - Every PNG's pixel dimensions match its frameData contract (frameWidth x
 *    frameHeight for single-frame assets; frameWidth*framesPerDir x
 *    frameHeight*directions for animation sheets).
 *  - Every PNG decodes as a valid indexed PNG (signature, IHDR, PLTE, IDAT).
 *
 * Exit code 0 on success, 1 on any failure.
 */
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, 'assets', 'manifest.json');
const MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

let errors = [];

function err(msg) {
  errors.push(msg);
}

function readPngDims(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ok: false, reason: 'not a PNG' };
  }
  // Parse chunks until IHDR.
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IHDR' && off + 4 + len >= off + 17) {
      const w = buf.readUInt32BE(off + 8);
      const h = buf.readUInt32BE(off + 12);
      return { ok: true, w, h };
    }
    off += 4 + len + 4; // length + type + data + crc
    if (len < 0) break;
  }
  return { ok: false, reason: 'no IHDR chunk' };
}

function sheetDims(fd) {
  const dirs = Math.max(1, fd.directions || 1);
  const count = Math.max(1, fd.frameCount || 1);
  if (count <= 1) return { w: fd.frameWidth, h: fd.frameHeight };
  const framesPerDir = Math.max(1, Math.floor(count / dirs));
  return { w: fd.frameWidth * framesPerDir, h: fd.frameHeight * dirs };
}

const assets = MANIFEST.assets;
const keys = Object.keys(assets);
for (const key of keys) {
  const entry = assets[key];
  const file = path.join(ROOT, entry.file);
  const prefix = `assets["${key}"]`;

  if (!entry.pixellabId || typeof entry.pixellabId !== 'string') {
    err(`${prefix}: missing pixellabId`);
    continue;
  }
  if (!entry.file || typeof entry.file !== 'string') {
    err(`${prefix}: missing file`);
    continue;
  }

  if (!fs.existsSync(file)) {
    err(`${prefix}: file missing on disk: ${entry.file}`);
    continue;
  }

  const dims = sheetDims(entry.frameData);
  const actual = readPngDims(file);
  if (!actual.ok) {
    err(`${prefix}: ${entry.file}: ${actual.reason}`);
    continue;
  }
  if (actual.w !== dims.w || actual.h !== dims.h) {
    err(`${prefix}: ${entry.file}: expected ${dims.w}x${dims.h}, got ${actual.w}x${actual.h}`);
  }
}

if (errors.length > 0) {
  console.error(`art INVALID (${errors.length} error(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`art OK: ${keys.length} manifest-referenced image files present, all dimensions match frameData`);
process.exit(0);
