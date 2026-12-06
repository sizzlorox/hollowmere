#!/usr/bin/env node
/**
 * validate-manifest.js: the provenance gate for Hollowmere art.
 *
 *   node scripts/validate-manifest.js [--root <dir>]
 *
 * Reads <root>/assets/manifest.json (root defaults to the cwd) and fails
 * (exit 1) unless every asset entry:
 *  - records how it was made: pixellab.tool (the PixelLab tool name),
 *    pixellab.id (the real PixelLab job/asset UUID, never an invented pl_*
 *    string) and pixellab.params (the generation parameters object);
 *  - points at a file that exists and is a PNG;
 *  - has a PNG whose decoded width/height matches its frame data, using the
 *    renderer's sheet layout (src/renderer/art.ts frameRect): one row per
 *    direction, frameCount / directions columns; a single frame is the
 *    whole image;
 *  - has a foot anchor [x, y] inside the frame.
 *
 * The style lock (style.palette + style.reference) is checked by
 * style-lock.js: a ~32-colour palette and one PixelLab reference image drawn
 * with it. An empty `assets` map is valid: the renderer draws placeholders.
 */
import fs from 'node:fs';
import path from 'node:path';
import { checkStyleLock } from './style-lock.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// PixelLab job, character, object and tile ids are UUIDs.
const PIXELLAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPositiveInt = (v) => Number.isInteger(v) && v > 0;
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;

/** Width/height from the PNG IHDR chunk, or null if the bytes are not a PNG. */
function pngSize(bytes) {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Expected sheet size for frame data, mirroring frameRect in art.ts. */
function sheetSize(fd) {
  if (fd.frameCount <= 1) return { width: fd.frameWidth, height: fd.frameHeight };
  return { width: (fd.frameCount / fd.directions) * fd.frameWidth, height: fd.directions * fd.frameHeight };
}

function checkPixellab(p, err) {
  if (!isObject(p)) {
    err('pixellab.tool, pixellab.id and pixellab.params are required (missing pixellab block)');
    return;
  }
  if (!isNonEmptyString(p.tool)) err('pixellab.tool must name the PixelLab tool that made it');
  if (!isNonEmptyString(p.id)) err('pixellab.id must be the PixelLab job/asset id');
  else if (!PIXELLAB_ID.test(p.id)) err(`pixellab.id ${JSON.stringify(p.id)} is not a real PixelLab id (expected a UUID)`);
  if (!isObject(p.params)) err('pixellab.params must be the generation parameters object');
}

function checkFrameData(fd, err) {
  if (!isObject(fd)) {
    err('frameData is missing');
    return false;
  }
  let ok = true;
  for (const k of ['frameWidth', 'frameHeight', 'frameCount']) {
    if (!isPositiveInt(fd[k])) {
      err(`frameData.${k} must be a positive integer`);
      ok = false;
    }
  }
  if (fd.directions !== 1 && fd.directions !== 8) {
    err('frameData.directions must be 1 or 8');
    ok = false;
  } else if (isPositiveInt(fd.frameCount) && fd.frameCount > 1 && fd.frameCount % fd.directions !== 0) {
    err(`frameData.frameCount ${fd.frameCount} is not a multiple of directions ${fd.directions}`);
    ok = false;
  }
  if (fd.seasons !== 1) err('frameData.seasons must be 1 (one manifest entry per season)');
  if (fd.animations !== undefined && !isObject(fd.animations)) err('frameData.animations must be an object');
  return ok;
}

function checkAnchor(anchor, fd, frameOk, err) {
  const isPair =
    Array.isArray(anchor) && anchor.length === 2 && anchor.every((n) => typeof n === 'number' && Number.isFinite(n));
  if (!isPair) {
    err('anchor (foot pivot [x, y]) is missing');
    return;
  }
  if (!frameOk) return;
  const [x, y] = anchor;
  if (x < 0 || y < 0 || x > fd.frameWidth || y > fd.frameHeight) {
    err(`anchor [${x}, ${y}] lies outside the ${fd.frameWidth}x${fd.frameHeight} frame`);
  }
}

function checkFile(root, file, fd, frameOk, err) {
  if (!isNonEmptyString(file)) {
    err('file must be a path relative to the repo root');
    return;
  }
  const full = path.resolve(root, file);
  if (!fs.existsSync(full)) {
    err(`file ${file} is missing`);
    return;
  }
  let bytes;
  try {
    bytes = fs.readFileSync(full);
  } catch {
    bytes = Buffer.alloc(0); // a directory or unreadable file is not a PNG
  }
  const size = pngSize(bytes);
  if (!size) {
    err(`file ${file} is not a valid PNG`);
    return;
  }
  if (!frameOk) return;
  const want = sheetSize(fd);
  if (size.width !== want.width || size.height !== want.height) {
    err(`file ${file} is ${size.width}x${size.height} but frame data expects ${want.width}x${want.height}`);
  }
}

/** Validate the manifest under root; returns a list of error strings. */
function validateManifest(root) {
  const errors = [];
  const manifestPath = path.join(root, 'assets', 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return [`cannot read ${manifestPath}: ${e.message}`];
  }

  if (!isObject(manifest)) return ['manifest must be a JSON object'];

  if (manifest.version !== 1) errors.push(`version must be 1, got ${JSON.stringify(manifest.version)}`);
  if (!isObject(manifest.style)) errors.push('style is missing');
  else {
    if (manifest.style.anchor !== 'foot') {
      errors.push(`style.anchor must be "foot", got ${JSON.stringify(manifest.style.anchor)}`);
    }
    checkStyleLock(root, manifest.style, checkPixellab, errors);
  }
  if (!Array.isArray(manifest.seasons) || manifest.seasons.length === 0) {
    errors.push('seasons must be a non-empty array');
  }
  if (!isObject(manifest.assets)) {
    errors.push('assets must be an object (use {} when there is no art yet)');
    return errors;
  }

  for (const [key, a] of Object.entries(manifest.assets)) {
    const err = (msg) => errors.push(`assets["${key}"]: ${msg}`);
    if (!isObject(a)) {
      err('not an object');
      continue;
    }
    checkPixellab(a.pixellab, err);
    const frameOk = checkFrameData(a.frameData, err);
    checkAnchor(a.anchor, a.frameData, frameOk, err);
    checkFile(root, a.file, a.frameData, frameOk, err);
  }
  return errors;
}

function main(argv) {
  const i = argv.indexOf('--root');
  const root = path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : process.cwd());
  const errors = validateManifest(root);
  if (errors.length > 0) {
    console.error(`manifest INVALID (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
    return 1;
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'manifest.json'), 'utf8'));
  console.log(`manifest OK: ${Object.keys(manifest.assets).length} asset(s), every entry traced to PixelLab`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
