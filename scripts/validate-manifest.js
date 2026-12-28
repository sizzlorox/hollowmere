#!/usr/bin/env node
/**
 * validate-manifest.js: the provenance gate for Hollowmere art.
 *
 *   node scripts/validate-manifest.js [--root <dir>] [--shots <file.json>]
 *
 * --shots also checks a screenshot set's table (docs/devlog/season-shots.json,
 * written by npm run season-shots): it fails on any unflagged placeholder
 * (the coloured iso diamond) and on a key drawn as a stand-in that the
 * manifest does not flag, and lists the flagged stand-ins on screen.
 *
 * Reads <root>/assets/manifest.json (root defaults to the cwd) composed with
 * every assets/manifest.d/*.json fragment (manifest-read.js), and fails
 * (exit 1) on a registry conflict (a key in two fragments, assets in the root
 * file, a malformed fragment) or unless every asset entry:
 *  - records how it was made: pixellab.tool (the PixelLab tool name),
 *    pixellab.id (the real PixelLab job/asset UUID, never an invented pl_*
 *    string) and pixellab.params (the generation parameters object);
 *  - points at a file that exists and is a PNG;
 *  - has a PNG whose decoded width/height matches its frame data, using the
 *    renderer's sheet layout (src/renderer/art.ts frameRect): one row per
 *    direction, frameCount / directions columns; a single frame is the
 *    whole image;
 *  - has a foot anchor [x, y] inside the frame;
 *  - if it is a stand-in (made without a paid generation, stand-ins.js),
 *    says so with "standIn": true and a standInReason, and its pixellab id
 *    does not pass for a paid generation (chargedGenerations 0; a derived
 *    one borrows its source's id; no other carries a generated entry's id).
 *
 * On success it prints the stand-in count and lists every stand-in with its
 * reason, grouped by fragment.
 *
 * The style lock (style.palette + style.reference) is checked by
 * style-lock.js: a ~32-colour palette and one PixelLab reference image drawn
 * with it. No fragments (no assets) is valid: the renderer draws placeholders.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readManifest } from './manifest-read.js';
import { checkStyleLock } from './style-lock.js';
import { checkStandIn, checkStandInIds, standInReport } from './stand-ins.js';
import { checkShots } from './season-shots-plan.js';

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
  else if (!PIXELLAB_ID.test(p.id))
    err(`pixellab.id ${JSON.stringify(p.id)} is not a real PixelLab id (expected a UUID)`);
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

/** Validate the composed manifest under root; returns { errors, count, standIns }. */
function validateManifest(root) {
  const { manifest, sources, errors } = readManifest(root);
  const standIns = [];
  if (!manifest) return { errors, count: 0, standIns };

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
  for (const [key, a] of Object.entries(manifest.assets)) {
    const err = (msg) => errors.push(`assets["${key}"] (${sources[key]}): ${msg}`);
    if (!isObject(a)) {
      err('not an object');
      continue;
    }
    checkPixellab(a.pixellab, err);
    const frameOk = checkFrameData(a.frameData, err);
    checkAnchor(a.anchor, a.frameData, frameOk, err);
    checkFile(root, a.file, a.frameData, frameOk, err);
    if (checkStandIn(key, a, err)) standIns.push({ key, source: sources[key], reason: a.standInReason });
  }
  checkStandInIds(manifest.assets, (key, msg) => errors.push(`assets["${key}"] (${sources[key]}): ${msg}`));
  return { errors, count: Object.keys(manifest.assets).length, standIns };
}

/**
 * --shots: check a screenshot set's table (the .json npm run season-shots
 * writes beside docs/devlog/season-shots.md) against the manifest
 * (season-shots-plan.js checkShots). Returns { errors, lines }.
 */
function validateShots(root, file) {
  let table;
  try {
    table = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (e) {
    return { errors: [`--shots ${file}: cannot read it (${e instanceof Error ? e.message : String(e)})`], lines: [] };
  }
  const results = isObject(table) && Array.isArray(table.results) ? table.results : [];
  if (results.length === 0) return { errors: [`--shots ${file}: no shot results`], lines: [] };
  const { manifest } = readManifest(root);
  const check = checkShots(results, manifest?.assets ?? {});
  const placeholders = results.reduce(
    (a, r) => a + (typeof r.placeholderCount === 'number' ? r.placeholderCount : 0),
    0,
  );
  const lines = [
    `shots OK: ${results.length} shots, ${placeholders} unflagged placeholders (${file})`,
    `stand-ins on screen: ${check.onScreen.length} key(s)`,
    ...check.onScreen.map((s) => `  ${s.key}: ${s.frames} frames in ${s.shots.join(', ')}`),
  ];
  return { errors: check.errors.map((e) => `shots ${e}`), lines };
}

function main(argv) {
  const i = argv.indexOf('--root');
  const root = path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : process.cwd());
  const s = argv.indexOf('--shots');
  if (s >= 0 && (!argv[s + 1] || argv[s + 1].startsWith('--'))) {
    console.error('validate-manifest: --shots needs a file (e.g. docs/devlog/season-shots.json)');
    return 1;
  }
  const { errors, count, standIns } = validateManifest(root);
  const shots = s >= 0 ? validateShots(root, argv[s + 1]) : { errors: [], lines: [] };
  if (errors.length > 0) {
    console.error(`manifest INVALID (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
  }
  if (shots.errors.length > 0) {
    console.error(`shots FAIL (${shots.errors.length} error(s)):`);
    for (const e of shots.errors) console.error(`  - ${e}`);
  }
  if (errors.length > 0 || shots.errors.length > 0) return 1;
  console.log(`manifest OK: ${count} asset(s), every entry traced to PixelLab`);
  for (const line of standInReport(standIns)) console.log(line);
  for (const line of shots.lines) console.log(line);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
