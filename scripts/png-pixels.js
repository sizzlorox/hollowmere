/**
 * png-pixels.js: decode a non-interlaced PNG into RGBA pixels, with no
 * dependencies. Enough for the art gate to read PixelLab output: colour
 * types 0 (grey), 2 (RGB), 3 (indexed, 1/2/4/8-bit), 4 (grey+alpha) and
 * 6 (RGBA), 8-bit samples, all five row filters, tRNS transparency.
 *
 * decodePng(bytes) -> { width, height, rgba: Uint8Array } or throws Error.
 */
import { inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function readChunks(bytes) {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a valid PNG');
  const chunks = [];
  let off = 8;
  while (off + 8 <= bytes.length) {
    const len = bytes.readUInt32BE(off);
    const type = bytes.toString('ascii', off + 4, off + 8);
    chunks.push({ type, data: bytes.subarray(off + 8, off + 8 + len) });
    off += 12 + len;
    if (type === 'IEND') break;
  }
  return chunks;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Undo the per-row filters in place; returns one Buffer per scanline. */
function unfilter(raw, height, stride, bpp) {
  const rows = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const type = raw[start];
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    if (row.length !== stride) throw new Error('PNG image data is truncated');
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (type === 1) row[i] = (row[i] + a) & 255;
      else if (type === 2) row[i] = (row[i] + b) & 255;
      else if (type === 3) row[i] = (row[i] + ((a + b) >> 1)) & 255;
      else if (type === 4) row[i] = (row[i] + paeth(a, b, c)) & 255;
      else if (type !== 0) throw new Error(`unknown PNG filter ${type}`);
    }
    rows.push(row);
    prev = row;
  }
  return rows;
}

export function decodePng(bytes) {
  const chunks = readChunks(bytes);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('not a valid PNG');
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const depth = ihdr.data[8];
  const colorType = ihdr.data[9];
  if (ihdr.data[12] !== 0) throw new Error('interlaced PNGs are not supported');
  const channels = CHANNELS[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);
  if (depth !== 8 && !(colorType === 3 && [1, 2, 4].includes(depth))) {
    throw new Error(`unsupported PNG bit depth ${depth} for colour type ${colorType}`);
  }

  const plte = chunks.find((c) => c.type === 'PLTE')?.data;
  const trns = chunks.find((c) => c.type === 'tRNS')?.data;
  if (colorType === 3 && !plte) throw new Error('indexed PNG has no PLTE chunk');

  const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  const stride = Math.ceil((width * channels * depth) / 8);
  const rows = unfilter(inflateSync(idat), height, stride, Math.max(1, (channels * depth) >> 3));

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = rows[y];
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r,
        g,
        b,
        a = 255;
      if (colorType === 3) {
        const perByte = 8 / depth;
        const idx = (row[Math.floor(x / perByte)] >> ((perByte - 1 - (x % perByte)) * depth)) & ((1 << depth) - 1);
        if (idx * 3 + 2 >= plte.length) throw new Error(`palette index ${idx} is outside PLTE`);
        [r, g, b] = [plte[idx * 3], plte[idx * 3 + 1], plte[idx * 3 + 2]];
        if (trns && idx < trns.length) a = trns[idx];
      } else {
        const p = x * channels;
        if (colorType === 0 || colorType === 4) r = g = b = row[p];
        else [r, g, b] = [row[p], row[p + 1], row[p + 2]];
        if (colorType === 4) a = row[p + 1];
        else if (colorType === 6) a = row[p + 3];
        else if (trns && colorType === 0 && trns.readUInt16BE(0) === r) a = 0;
        else if (
          trns &&
          colorType === 2 &&
          trns.readUInt16BE(0) === r &&
          trns.readUInt16BE(2) === g &&
          trns.readUInt16BE(4) === b
        )
          a = 0;
      }
      rgba.set([r, g, b, a], o);
    }
  }
  return { width, height, rgba };
}
