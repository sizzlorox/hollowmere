#!/usr/bin/env node
/**
 * derive-villager-variant.js: make a villager variant sheet from the base
 * villager's PixelLab sheet by the recipe recorded in its manifest entry.
 *
 *   node scripts/derive-villager-variant.js <game id> [<game id> ...]
 *   node scripts/derive-villager-variant.js --all
 *
 * The entry (assets/manifest.d/villager-variants.json) carries
 * `derivation: { script, from, ops }`: `from` is the base sheet's game id,
 * `ops` run in order on every frame cell. Rows are counted up from the foot
 * (the entry's anchor y), so a recipe means the same body part in every
 * frame. Ops:
 *
 *   { op: 'map', colours: { '#from': '#to' }, fromFoot?: [hi, lo],
 *     fromTop?: [a, b], interior?: true }
 *       recolour exact colours in rows foot-hi..foot-lo (or rows a..b below
 *       the cell's top opaque row); interior: only pixels whose 4 neighbours
 *       are opaque (hair that shares the outline colour, never the outline);
 *       halfWidth: only columns within that many pixels of the foot (the
 *       tunic, not an axe held out); beyond: only columns MORE than that
 *       many pixels from the foot (the axe held out, not the tunic).
 *   { op: 'sink', above: n, by: k, lean: dx }
 *       move everything above row foot-n down k rows (and dx pixels towards
 *       the facing, side views only): a stoop, or a shorter torso.
 *       byFrame: [k0, k1, ...] sinks frame c by byFrame[c % length] instead
 *       of `by` (a bend that goes down and comes up again).
 *   { op: 'stamp', rows: ['..OO..', ...], colours: { O: '#hex' }, top, front, side }
 *       draw a small sprite (a carried sack) over the cell: its top `top`
 *       rows below the cell's top opaque row, centred `front` px right of the
 *       foot in south/north views, `side` px towards the facing in side
 *       views (negative: behind the back), mirrored when facing west. '.'
 *       is transparent. frames: [{ rows?, top?, front?, side? }, ...]
 *       overrides those for frame c by frames[c % length] (a hammer raised,
 *       then struck down).
 *   { op: 'scale', factor: f }
 *       shrink the body about the foot anchor (nearest pixel), then outline
 *       its edge with the base outline colour.
 *
 * Every output colour is a source colour or a recipe colour, so a recipe on
 * the locked palette keeps the sheet on it. Deterministic: tests re-derive
 * every checked-in sheet and compare bytes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png-pixels.js';
import { encodePng } from './assemble-character-sheet.js';
import { readManifest } from './manifest-read.js';
import { isMain } from './is-main.mjs';

const OUTLINE = [0x1e, 0x1a, 0x17, 255];
/** Facing sign by direction name: +1 east side, -1 west side, 0 south/north. */
const FACING = {
  south: 0,
  'south-west': -1,
  west: -1,
  'north-west': -1,
  north: 0,
  'north-east': 1,
  east: 1,
  'south-east': 1,
};

const parseHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const keyOf = (c, i) => (c[i] << 16) | (c[i + 1] << 8) | c[i + 2];

/** One cell as its own RGBA buffer. */
function readCell(src, x0, y0, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    out.set(src.rgba.subarray(((y0 + y) * src.width + x0) * 4, ((y0 + y) * src.width + x0 + w) * 4), y * w * 4);
  return out;
}

function topRow(cell, w, h) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cell[(y * w + x) * 4 + 3] > 0) return y;
  return h;
}

function opaque(cell, w, h, x, y) {
  return x >= 0 && y >= 0 && x < w && y < h && cell[(y * w + x) * 4 + 3] > 0;
}

function mapColours(cell, w, h, footX, foot, op) {
  const table = new Map(Object.entries(op.colours).map(([f, t]) => [keyOf(parseHex(f), 0), parseHex(t)]));
  let y0 = 0,
    y1 = h - 1;
  if (op.fromFoot) [y0, y1] = [foot - op.fromFoot[0], foot - op.fromFoot[1]];
  if (op.fromTop) {
    const top = topRow(cell, w, h);
    [y0, y1] = [top + op.fromTop[0], top + op.fromTop[1]];
  }
  const half = op.halfWidth ?? w;
  const beyond = op.beyond ?? -1;
  const out = cell.slice();
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, footX - half); x <= Math.min(w - 1, footX + half); x++) {
      if (Math.abs(x - footX) <= beyond) continue;
      const i = (y * w + x) * 4;
      if (cell[i + 3] === 0) continue;
      const to = table.get(keyOf(cell, i));
      if (!to) continue;
      if (
        op.interior &&
        ![
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].every(([dx, dy]) => opaque(cell, w, h, x + dx, y + dy))
      )
        continue;
      out.set(to, i);
    }
  }
  return out;
}

function stamp(cell, w, h, footX, facing, base, frame) {
  const op = base.frames ? { ...base, ...base.frames[frame % base.frames.length] } : base;
  const sw = op.rows[0].length;
  const top = topRow(cell, w, h) + op.top;
  const centre = footX + (facing === 0 ? op.front : op.side * facing);
  const left = centre - Math.floor(sw / 2);
  const colours = Object.fromEntries(Object.entries(op.colours).map(([ch, c]) => [ch, [...parseHex(c), 255]]));
  const out = cell.slice();
  op.rows.forEach((row, sy) => {
    for (let sx = 0; sx < sw; sx++) {
      const ch = row[facing < 0 ? sw - 1 - sx : sx];
      if (ch === '.') continue;
      const x = left + sx,
        y = top + sy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      out.set(colours[ch], (y * w + x) * 4);
    }
  });
  return out;
}

function sink(cell, w, h, foot, facing, op, frame) {
  const cut = foot - op.above; // rows < cut move
  const by = op.byFrame ? op.byFrame[frame % op.byFrame.length] : op.by;
  const dx = by > 0 ? (op.lean ?? 0) * facing : 0; // an upright frame does not lean
  const out = cell.slice();
  // Clear the moving part, then draw it k rows lower (over the cut band).
  for (let y = 0; y < cut; y++) out.fill(0, y * w * 4, (y + 1) * w * 4);
  for (let y = 0; y < cut; y++) {
    const ty = y + by;
    if (ty >= h) continue;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const tx = x + dx;
      if (cell[i + 3] === 0 || tx < 0 || tx >= w) continue;
      out.set(cell.subarray(i, i + 4), (ty * w + tx) * 4);
    }
  }
  return out;
}

function scale(cell, w, h, footX, foot, op) {
  const f = op.factor;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.round(footX + (x - footX) / f);
      const sy = Math.round(foot + (y - foot) / f);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const si = (sy * w + sx) * 4;
      if (cell[si + 3] > 0) out.set(cell.subarray(si, si + 4), (y * w + x) * 4);
    }
  }
  // Dropped rows and columns can take the outline with them: an opaque pixel
  // on the edge becomes outline again.
  const edged = out.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!opaque(out, w, h, x, y)) continue;
      if (
        [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx, dy]) => !opaque(out, w, h, x + dx, y + dy))
      )
        edged.set(OUTLINE, (y * w + x) * 4);
    }
  }
  return edged;
}

/**
 * Apply `ops` to every cell of a sheet laid out as src/renderer/art.ts reads
 * it (one row per direction). `anchor` is the sheet's foot pivot. Returns the
 * new RGBA buffer, the same size as the source.
 */
export function deriveSheet(src, frameData, anchor, ops) {
  const { frameWidth: w, frameHeight: h } = frameData;
  const dirs = Math.max(1, frameData.directions);
  const cols = Math.max(1, Math.floor(frameData.frameCount / dirs));
  const [footX, foot] = anchor;
  const out = new Uint8Array(src.rgba.length);
  for (let r = 0; r < dirs; r++) {
    const facing = FACING[frameData.directionOrder?.[r]] ?? 0;
    for (let c = 0; c < cols; c++) {
      let cell = readCell(src, c * w, r * h, w, h);
      for (const op of ops) {
        if (op.op === 'map') cell = mapColours(cell, w, h, footX, foot, op);
        else if (op.op === 'sink') cell = sink(cell, w, h, foot, facing, op, c);
        else if (op.op === 'stamp') cell = stamp(cell, w, h, footX, facing, op, c);
        else if (op.op === 'scale') cell = scale(cell, w, h, footX, foot, op);
        else throw new Error(`derive-villager-variant: unknown op ${JSON.stringify(op.op)}`);
      }
      for (let y = 0; y < h; y++)
        out.set(cell.subarray(y * w * 4, (y + 1) * w * 4), ((r * h + y) * src.width + c * w) * 4);
    }
  }
  return out;
}

function main(argv) {
  const root = process.cwd();
  const { manifest, errors } = readManifest(root);
  if (!manifest) throw new Error(errors.join('; '));
  const keys = argv.includes('--all')
    ? Object.keys(manifest.assets).filter(
        (k) => manifest.assets[k].derivation?.script === 'scripts/derive-villager-variant.js',
      )
    : argv;
  for (const key of keys) {
    const e = manifest.assets[key];
    if (!e?.derivation) throw new Error(`${key}: no derivation recorded in the manifest`);
    const from = manifest.assets[e.derivation.from];
    const src = decodePng(fs.readFileSync(path.join(root, from.file)));
    const rgba = deriveSheet(src, from.frameData, from.anchor, e.derivation.ops);
    fs.mkdirSync(path.dirname(path.join(root, e.file)), { recursive: true });
    fs.writeFileSync(path.join(root, e.file), encodePng(src.width, src.height, rgba));
    console.log(`${key} -> ${e.file}`);
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
