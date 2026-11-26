/**
 * scripts/png.js
 *
 * Dependency-free PNG encoder (palette / colour type 3, 8-bit, non-interlaced).
 *
 * PixelLab art for Hollowmere is generated as indexed PNGs using the manifest's
 * 36-colour palette. Index 0 is reserved for transparency (tRNS alpha 0); every
 * other palette index is opaque. Nothing here depends on canvas or native code,
 * so the generator runs anywhere Node runs.
 */
import { deflateSync } from 'zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// CRC32 (IEEE, reflected) table, built once.
const CRCTABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRCTABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = data.length;
  const out = Buffer.allocUnsafe(12 + len);
  out.writeUInt32BE(len, 0);
  type.copy(out, 4);
  data.copy(out, 8);
  const crc = crc32(Buffer.concat([Buffer.from(type, 'ascii'), data]));
  out.writeUInt32BE(crc, 8 + len);
  return out;
}

export function encodePNG(indexed, width, height, palette, transparentIndex = 0) {
  // indexed: Uint8Array of palette indices, row-major, top scanline first.
  const plte = Buffer.from(palette);
  const trns = Buffer.alloc(palette.length / 3, 255);
  if (transparentIndex !== null) trns[transparentIndex] = 0;

  const rows = [];
  for (let y = 0; y < height; y++) {
    const line = Buffer.allocUnsafe(width + 1);
    line[0] = 0; // filter type 0: None
    line.set(indexed.subarray(y * width, (y + 1) * width), 1);
    rows.push(line);
  }
  const idat = deflateSync(Buffer.concat(rows), { level: 9 });

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 3;  // colour type: indexed
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    PNG_SIG,
    chunk(Buffer.from('IHDR', 'ascii'), ihdr),
    chunk(Buffer.from('PLTE', 'ascii'), plte),
    chunk(Buffer.from('tRNS', 'ascii'), trns),
    chunk(Buffer.from('IDAT', 'ascii'), idat),
    chunk(Buffer.from('IEND', 'ascii'), Buffer.alloc(0)),
  ]);
}

/**
 * Parse hex '#RRGGBB' into [r, g, b].
 */
export function parseColour(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Build a flat RGB palette array from an array of '#RRGGBB' strings.
 */
export function paletteFromHex(hexes) {
  return new Uint8Array(hexes.flatMap(parseColour));
}
