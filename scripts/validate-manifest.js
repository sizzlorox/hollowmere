#!/usr/bin/env node
/**
 * validate-manifest.js
 *
 * Validates assets/manifest.json for the Hollowmere art pass.
 *
 * Checks:
 *  - version is 1
 *  - style lock present: ~32-colour earthy palette, view "high top-down",
 *    8 directions, foot-pivot anchor, 2:1 dimetric projection
 *  - seasons array present
 *  - assets map is non-empty and every entry has pixellabId, file, anchor
 *    (foot pivot [x, y]) and a well-formed frameData block
 *  - every verticalSlice entry resolves to an asset key
 *
 * Exit code 0 on success, 1 on any failure.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(process.cwd());
const MANIFEST_PATH = path.join(ROOT, 'assets', 'manifest.json');

let errors = [];

function err(msg) {
  errors.push(msg);
}

function isHexColour(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

function isPositiveInt(v) {
  return Number.isInteger(v) && v > 0;
}

function isAnchor(v) {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}

try {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (e) {
    err(`manifest is not valid JSON: ${e.message}`);
    process.exit(1);
  }

  // --- top-level ---
  if (manifest.version !== 1) err(`manifest.version must be 1, got ${JSON.stringify(manifest.version)}`);

  const style = manifest.style;
  if (!style || typeof style !== 'object') {
    err('manifest.style is missing');
  } else {
    if (!Array.isArray(style.palette) || style.palette.length < 24 || style.palette.length > 48) {
      err(`style.palette must have ~32 colours, got ${style.palette && style.palette.length}`);
    } else if (!style.palette.every(isHexColour)) {
      err('style.palette entries must be #RRGGBB hex colours');
    }
    if (style.view !== 'high top-down') err(`style.view must be "high top-down", got ${JSON.stringify(style.view)}`);
    if (style.directions !== 8) err(`style.directions must be 8, got ${JSON.stringify(style.directions)}`);
    if (style.anchor !== 'foot') err(`style.anchor must be "foot", got ${JSON.stringify(style.anchor)}`);
    if (style.projection !== '2:1 dimetric') err(`style.projection must be "2:1 dimetric", got ${JSON.stringify(style.projection)}`);
  }

  if (!Array.isArray(manifest.seasons) || manifest.seasons.length === 0) {
    err('manifest.seasons must be a non-empty array');
  }

  // --- assets ---
  const assets = manifest.assets;
  if (!assets || typeof assets !== 'object' || Array.isArray(assets) || Object.keys(assets).length === 0) {
    err('manifest.assets must be a non-empty object');
  } else {
    const keys = Object.keys(assets);
    for (const key of keys) {
      const a = assets[key];
      const prefix = `assets["${key}"]`;
      if (!a || typeof a !== 'object') { err(`${prefix}: not an object`); continue; }
      if (typeof a.pixellabId !== 'string' || a.pixellabId.length === 0) err(`${prefix}: pixellabId must be a non-empty string`);
      if (typeof a.file !== 'string' || a.file.length === 0) err(`${prefix}: file must be a non-empty string`);
      if (!isAnchor(a.anchor)) err(`${prefix}: anchor must be [x, y] numbers (foot pivot)`);
      const fd = a.frameData;
      if (!fd || typeof fd !== 'object') {
        err(`${prefix}: frameData is missing`);
      } else {
        if (!isPositiveInt(fd.frameWidth)) err(`${prefix}: frameData.frameWidth must be a positive integer`);
        if (!isPositiveInt(fd.frameHeight)) err(`${prefix}: frameData.frameHeight must be a positive integer`);
        if (!isPositiveInt(fd.frameCount)) err(`${prefix}: frameData.frameCount must be a positive integer`);
        if (fd.directions !== 1 && fd.directions !== 8) err(`${prefix}: frameData.directions must be 1 or 8`);
        if (!isPositiveInt(fd.seasons)) err(`${prefix}: frameData.seasons must be a positive integer`);
        if (fd.animations && typeof fd.animations !== 'object') err(`${prefix}: frameData.animations must be an object`);
      }
      if (a.category && typeof a.category !== 'string') err(`${prefix}: category must be a string`);
      if (a.season && typeof a.season !== 'string') err(`${prefix}: season must be a string`);
      if (a.variants && (!Array.isArray(a.variants) || !a.variants.every((v) => typeof v === 'string'))) {
        err(`${prefix}: variants must be an array of strings`);
      }
    }
  }

  // --- vertical slice references must resolve ---
  const vs = manifest.style && manifest.style.verticalSlice;
  if (vs && assets) {
    for (const group of Object.values(vs)) {
      if (!Array.isArray(group)) continue;
      for (const key of group) {
        if (!assets[key]) err(`verticalSlice references missing asset key "${key}"`);
      }
    }
  }

  if (errors.length > 0) {
    console.error(`manifest INVALID (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  const entryCount = assets ? Object.keys(assets).length : 0;
  console.log(`manifest OK: version 1, ${entryCount} assets, ${manifest.seasons && manifest.seasons.length} seasons, style lock present`);
  process.exit(0);
} catch (e) {
  console.error(`manifest validation failed: ${e.message}`);
  process.exit(1);
}
