#!/usr/bin/env node
/**
 * worn-earth-guides.js: draws the guides and the mask PixelLab inpainted into
 * the worn earth pictures (docs/devlog/58-worn-earth-art.md).
 *
 *   node scripts/worn-earth-guides.js [--check]
 *
 * Writes guide-spring.png, guide-summer.png and guide-mask.png to
 * docs/devlog/worn-earth-art/. A guide is the season's own grass and earth
 * tiles on the corner grid of assets/terrain/worn-earth/pictures.json, broken
 * up by noise where they meet. The mask is everything within two pixels of a
 * change of ground. No game file is written here: scripts/worn-earth-tiles.js
 * cuts the tiles. --check exits 1 when a file's pixels on disk differ.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { isMain } from './is-main.mjs';
import { readManifest } from './manifest-read.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = 'docs/devlog/worn-earth-art';
const PICTURES = 'assets/terrain/worn-earth/pictures.json';
const W = 256;
const H = 128;
const TILE_W = 64;
const TILE_H = 32;
/** Noise strength: on tile borders, inside tiles, and the fine grain of both. */
const BORDER = 0.5;
const INSIDE = 0.6;
const GRAIN = 0.5;

/** Seeded PCG64 (XSL-RR) numbers in [-1, 1). The start state is part of the
 *  guides the shipped pictures were made from: do not change it. */
function seededNoise() {
  const mult = 0x2360ed051fc65da44385df649fccf645n;
  const inc = 233193750087604940414945475171846202189n;
  let state = 304397142111423816445458517940380168174n;
  return () => {
    state = BigInt.asUintN(128, state * mult + inc);
    const x = BigInt.asUintN(64, (state >> 64n) ^ state);
    const rot = state >> 122n;
    const bits = BigInt.asUintN(64, (x >> rot) | (x << (64n - rot)));
    return -1 + 2 * (Number(bits >> 11n) / 2 ** 53);
  };
}

const smooth = (t) => t * t * (3 - 2 * t);
const straight = (t) => t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));

/** The value at (u, v) of a repeating n x n grid, blended between its points. */
function blend(values, n, u, v, ease) {
  const i = Math.floor(u);
  const j = Math.floor(v);
  const p = ease(u - i);
  const q = ease(v - j);
  const at = (a, b) => values[(((b % n) + n) % n) * n + (((a % n) + n) % n)];
  return (
    at(i, j) * (1 - p) * (1 - q) + at(i + 1, j) * p * (1 - q) + at(i, j + 1) * (1 - p) * q + at(i + 1, j + 1) * p * q
  );
}

/** For each pixel of the picture, true where the guide shows grass. */
function grassLayout(grid) {
  const random = seededNoise();
  /** Noise of `cells` cells a tile that repeats every `tiles` tiles. */
  const noise = (cells, tiles) => {
    const n = cells * tiles;
    const values = Array.from({ length: n * n }, random);
    return (u, v) => blend(values, n, u * cells, v * cells, smooth);
  };
  // Each call draws from the seeded numbers, so their order matters.
  const border = noise(5, 1);
  const wide = noise(3, 4);
  const narrow = noise(6, 4);
  const borderGrain = noise(13, 1);
  const insideGrain = noise(13, 4);
  const corners = grid.flat();

  return Array.from({ length: W * H }, (_, p) => {
    const across = ((p % W) + 0.5) / (TILE_W / 2);
    const down = (Math.floor(p / W) + 0.5) / (TILE_H / 2);
    const u = (across + down) / 2;
    const v = (down - across) / 2;
    const fu = u - Math.floor(u);
    const fv = v - Math.floor(v);
    // On a tile's border the noise repeats every tile, so any two tiles join.
    const inside = clamp01(6 * Math.min(fu, 1 - fu, fv, 1 - fv));
    const total =
      BORDER * border(u, v) * (1 - inside) +
      inside * INSIDE * (wide(u, v) + 0.7 * narrow(u, v)) +
      GRAIN * (borderGrain(u, v) * (1 - inside) + insideGrain(u, v) * inside);
    // Plain ground at the corners and along borders between like corners.
    const grass = blend(corners, grid.length, u, v, straight);
    const mixed = clamp01(4 * grass * (1 - grass) * 1.6);
    return grass + total * mixed > 0.5;
  });
}

/** Copies one ground's tile over every pixel of `rgba` that `wanted` marks. */
function layGround(rgba, tile, wanted) {
  for (let down = -1; down <= (2 * H) / TILE_H; down++) {
    for (let across = -1; across <= (2 * W) / TILE_W; across++) {
      if ((down + across) % 2 !== 0) continue;
      for (let i = 0; i < TILE_W * TILE_H; i++) {
        const x = (i % TILE_W) + ((across - 1) * TILE_W) / 2;
        const y = Math.floor(i / TILE_W) + (down * TILE_H) / 2;
        if (tile.rgba[i * 4 + 3] === 0 || x < 0 || x >= W || y < 0 || y >= H || !wanted(y * W + x)) continue;
        rgba.set(tile.rgba.subarray(i * 4, i * 4 + 4), (y * W + x) * 4);
      }
    }
  }
}

/** White within two pixels of a change of ground, black elsewhere. */
function changeMask(layout) {
  const inside = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
  const changes = layout.map((ground, p) => {
    const x = p % W;
    const y = Math.floor(p / W);
    return [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].some(([dx, dy]) => inside(x + dx, y + dy) && layout[p + dy * W + dx] !== ground);
  });
  const rgba = new Uint8Array(W * H * 4);
  for (let p = 0; p < W * H; p++) {
    let near = false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (inside((p % W) + dx, Math.floor(p / W) + dy) && changes[p + dy * W + dx]) near = true;
      }
    }
    const shade = near ? 255 : 0;
    rgba.set([shade, shade, shade, 255], p * 4);
  }
  return rgba;
}

/** Every guide file, as [path relative to root, RGBA pixels]. */
function guideFiles(root) {
  const { assets } = readManifest(root).manifest;
  const tile = (key) => decodePng(fs.readFileSync(path.join(root, assets[key].file)));
  const layout = grassLayout(JSON.parse(fs.readFileSync(path.join(root, PICTURES), 'utf8')).grid);
  const earth = tile('terrain/dirt/Summer');
  const guides = ['Spring', 'Summer'].map((season) => {
    const rgba = new Uint8Array(W * H * 4);
    layGround(rgba, earth, (p) => !layout[p]);
    layGround(rgba, tile(`terrain/grass/${season}`), (p) => layout[p]);
    return [`${OUT}/guide-${season.toLowerCase()}.png`, rgba];
  });
  return [...guides, [`${OUT}/guide-mask.png`, changeMask(layout)]];
}

function main(argv) {
  const files = guideFiles(ROOT);
  if (argv.includes('--check')) {
    const stale = files.filter(([file, rgba]) => {
      const full = path.join(ROOT, file);
      return !fs.existsSync(full) || !Buffer.from(decodePng(fs.readFileSync(full)).rgba).equals(Buffer.from(rgba));
    });
    if (stale.length > 0) {
      console.error(`stale, run node scripts/worn-earth-guides.js: ${stale.map(([f]) => f).join(', ')}`);
      process.exit(1);
    }
    console.log(`worn earth guides up to date (${files.length} files)`);
    return;
  }
  for (const [file, rgba] of files) fs.writeFileSync(path.join(ROOT, file), encodePng(W, H, rgba));
  console.log(`wrote ${files.length} worn earth guides`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
