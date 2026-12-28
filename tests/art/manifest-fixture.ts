/**
 * Shared fixtures for the art-manifest validator tests: a tiny PNG encoder,
 * a temp-dir fixture root (assets/manifest.json + files) and a runner for
 * the real scripts/validate-manifest.js CLI.
 *
 * Every fixture root carries a valid style lock (palette + reference) by
 * default, so a test that breaks one thing fails for that thing alone.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

export const REPO = resolve(__dirname, '..', '..');
const SCRIPT = join(REPO, 'scripts', 'validate-manifest.js');
export const REAL_ID = '3f2a9c4e-1b7d-4e8a-9c21-5d6e7f809a1b';
export const STYLE_ID = '9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d';

export type Json = Record<string, unknown>;
/** One pixel: [r, g, b, a]. */
export type Rgba = [number, number, number, number];

/** 32 distinct greys, #000000 .. #f8f8f8: a valid fixture palette. */
export const PALETTE: string[] = Array.from(
  { length: 32 },
  (_, i) => `#${(i * 8).toString(16).padStart(2, '0').repeat(3)}`,
);

export function hexToRgba(hex: string, alpha = 255): Rgba {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Apply PNG filter `type` (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth) to one row. */
function filterRow(type: number, row: Buffer, prev: Buffer, bpp: number): Buffer {
  const out = Buffer.alloc(row.length);
  for (let i = 0; i < row.length; i++) {
    const a = i >= bpp ? row[i - bpp] : 0;
    const b = prev[i];
    const c = i >= bpp ? prev[i - bpp] : 0;
    const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][type];
    out[i] = (row[i] - pred) & 255;
  }
  return out;
}

/**
 * RGBA PNG of the given size. `pixel(x, y)` picks each colour (default fully
 * transparent); `filter` is the PNG row filter used for every row.
 */
export function png(width: number, height: number, pixel?: (x: number, y: number) => Rgba, filter = 0): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows: Buffer[] = [];
  let prev = Buffer.alloc(width * 4);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width * 4);
    if (pixel) for (let x = 0; x < width; x++) Buffer.from(pixel(x, y)).copy(row, x * 4);
    rows.push(Buffer.from([filter]), filterRow(filter, row, prev, 4));
    prev = row;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Indexed-colour (type 3, 8-bit) PNG whose pixels are palette indices. */
export function indexedPng(
  width: number,
  height: number,
  plte: string[],
  index: (x: number, y: number) => number,
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const plteBytes = Buffer.concat(plte.map((h) => Buffer.from(hexToRgba(h).slice(0, 3))));
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(Buffer.from([0]), Buffer.from(Array.from({ length: width }, (_, x) => index(x, y))));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('PLTE', plteBytes),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A reference image that uses only (and many of) the fixture palette's colours. */
export function paletteReference(): Buffer {
  return png(16, 16, (x, y) => hexToRgba(PALETTE[(x + y * 3) % PALETTE.length], x === 0 ? 0 : 255));
}

export function styleLock(): Json {
  return {
    view: 'high top-down',
    tileSize: [64, 32],
    anchor: 'foot',
    palette: 'assets/style/palette.json',
    reference: {
      file: 'assets/style/reference.png',
      pixellab: {
        tool: 'create_image_pro_flash',
        id: STYLE_ID,
        params: { description: 'frontier scene', palette: PALETTE },
      },
    },
  };
}

export function styleFiles(): Record<string, Buffer> {
  return {
    'assets/style/palette.json': Buffer.from(JSON.stringify({ name: 'fixture', colors: PALETTE })),
    'assets/style/reference.png': paletteReference(),
  };
}

export function baseManifest(assets: Record<string, Json>): Json {
  return { version: 1, style: styleLock(), seasons: ['Spring', 'Summer', 'Autumn', 'Winter'], assets };
}

const roots: string[] = [];
/** Remove every fixture root made so far; call from afterEach. */
export function cleanupFixtures(): void {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
}

/**
 * Write a fixture root: the style files, then the manifest plus files (path ->
 * bytes). Like the real registry, a manifest's `assets` are not written into
 * manifest.json but registered as the fragment assets/manifest.d/fixture.json.
 */
export function fixture(manifest: Json, files: Record<string, Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'manifest-validate-'));
  roots.push(root);
  mkdirSync(join(root, 'assets'), { recursive: true });
  const { assets, ...rootManifest } = manifest;
  const fragments: Record<string, Buffer> =
    assets === undefined ? {} : { 'assets/manifest.d/fixture.json': Buffer.from(JSON.stringify({ assets })) };
  writeFileSync(join(root, 'assets', 'manifest.json'), JSON.stringify(rootManifest, null, 2));
  for (const [rel, bytes] of Object.entries({ ...styleFiles(), ...fragments, ...files })) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), bytes);
  }
  return root;
}

/** Run the validator on `root`; `extra` are more CLI arguments (e.g. --shots). */
export function validate(root: string, extra: string[] = []): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root, ...extra], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
